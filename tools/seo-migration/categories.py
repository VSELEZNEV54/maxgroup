"""Generate direct category redirects from the Max Group catalog routing manifests."""
import argparse
import base64
import csv
import gzip
import io
import json
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/seo-migration'
TAXONOMY = DATA / 'catalog-taxonomy.tsv.gz'
REDIRECTS = DATA / 'catalog-redirects.tsv'
FIELDS = ('scope', 'brand', 'model', 'brand_label', 'model_label', 'markets', 'target_path', 'legacy_path', 'source_generation')
COUNTRIES = {'japan':'JP', 'korea':'KR', 'china':'CN'}
LANDINGS = {'japan':'avto-iz-yaponii', 'korea':'avto-iz-korei', 'china':'avto-iz-kitaya'}
# These exact supplier/family names are declared on the model profile in src/data/model-offers.mjs.
# Variant-restricted profiles (hybrids, generations, trims) cannot replace the whole legacy model.
MODEL_LANDING_ALIASES = {
    ('china', 'hyundai', 'baic-hyundai-ix25'): 'ix25',
    ('china', 'mazda', 'mazda3'): '3',
    ('china', 'toyota', 'corolla-levin'): 'levin',
    ('korea', 'hyundai', 'avante'): 'avante-elantra',
    ('korea', 'hyundai', 'elantra'): 'avante-elantra',
}


def encoded(parts):
    return '/' + '/'.join(quote(p, safe='-._~') for p in parts)


def first_page(options):
    # Matches catalog-browse-routing.ts in the legacy release: JSON.stringify, base64url, chunks of eight.
    raw = json.dumps(options, ensure_ascii=False, separators=(',', ':')).encode()
    token = base64.urlsafe_b64encode(raw).decode().rstrip('=')
    return '/catalog/browse/page/' + '/'.join(token[i:i+8] for i in range(0, len(token), 8))


def make_taxonomy(manifest_path, sitemap_path, existing_targets):
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    existing = set(existing_targets.read_text(encoding='utf-8').splitlines())
    for country in COUNTRIES:
        if '/'+LANDINGS[country]+'/' not in existing:
            raise ValueError('Missing canonical country page: '+country)
    legacy = set()
    for loc in ET.parse(sitemap_path).findall('./{*}url/{*}loc'):
        url = urlsplit(loc.text)
        if url.path.startswith('/cars/'):
            if url.hostname not in ('maxgroupvl.ru','www.maxgroupvl.ru') or url.query or url.fragment:
                raise ValueError('Unexpected category URL in old sitemap')
            legacy.add(unquote(url.path, errors='strict'))
    category_set = {r['href'] for r in manifest['categories']}
    if len(category_set) != len(manifest['categories']):
        raise ValueError('Duplicate category in the source manifest')
    if legacy != category_set | {'/cars/'+s for s in COUNTRIES}:
        raise ValueError('The sitemap and category manifest represent different inventories')
    rows = []
    markets = defaultdict(set)
    codes = {code:name for name,code in COUNTRIES.items()}
    for item in manifest['categories']:
        parts = item['href'].split('/')
        if parts[:2] != ['', 'cars']:
            raise ValueError('Invalid legacy category root')
        scope = codes[item['country']] if item.get('country') else 'all'
        offset = 2 if scope == 'all' else 3
        if scope != 'all' and parts[2] != scope:
            raise ValueError('Category country differs from its manifest filter')
        slugs = parts[offset:]
        make, model = item['manufacturer'], item.get('model') or ''
        if len(slugs) != (2 if model else 1) or not make:
            raise ValueError('Invalid category or manufacturer: '+item['href'])
        if any(not slug or not all(ch.isalnum() or ch in '-_' for ch in slug) for slug in slugs):
            raise ValueError('Unsafe category slug: '+item['href'])
        if any(ch in label for label in (make,model) for ch in '\r\n\t'):
            raise ValueError('Control character in catalog label')
        brand_slug = slugs[0]
        model_slug = slugs[1] if model else ''
        target = encoded(['catalog', 'brands' if scope=='all' else scope, *slugs])+'/'
        if scope != 'all':
            native = encoded([LANDINGS[scope], *slugs])+'/'
            if native in existing:
                target = native
            elif alias := MODEL_LANDING_ALIASES.get((scope, brand_slug, model_slug)):
                equivalent = encoded([LANDINGS[scope], brand_slug, alias])+'/'
                if equivalent in existing:
                    target = equivalent
            markets[(brand_slug,model_slug)].add(scope)
        rows.append(dict(scope=scope,brand=brand_slug,model=model_slug,brand_label=make,model_label=model,
                         target_path=target,legacy_path=encoded(parts[1:]),source_generation=manifest['generation']))
    for r in rows:
        scopes = markets[r['brand'],r['model']] if r['scope']=='all' else {r['scope']}
        r['markets'] = ','.join(m for m in COUNTRIES if m in scopes)
    return sorted(rows,key=lambda r:r['legacy_path'])


def write_table(path, fields, rows, compressed=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as staged:
        name = Path(staged.name)
    try:
        with name.open('wb') as disk:
            stream = gzip.GzipFile(filename='', mode='wb', fileobj=disk, mtime=0) if compressed else disk
            with io.TextIOWrapper(stream, encoding='utf-8', newline='') as out:
                writer = csv.DictWriter(out, delimiter='\t', fieldnames=fields, lineterminator='\n')
                writer.writeheader()
                writer.writerows(rows)
        name.chmod(0o644)
        name.replace(path)
    finally:
        name.unlink(missing_ok=True)


def read_taxonomy(path=TAXONOMY):
    with gzip.open(path, 'rt', encoding='utf-8', newline='') as stream:
        reader = csv.DictReader(stream, delimiter='\t')
        if tuple(reader.fieldnames or ()) != FIELDS:
            raise ValueError('Unexpected taxonomy file header')
        return list(reader)


def category_redirects(rows):
    result = {}

    def add(source, target, reason):
        if source in result:
            raise ValueError('Duplicate category or browse-state: '+source)
        result[source] = {'legacy_path':source, 'target_path':target, 'action':'redirect', 'reason':reason}

    for row in rows:
        old = row['legacy_path']
        target = row['target_path']
        options = {}
        if row['scope'] != 'all':
            options['country'] = COUNTRIES[row['scope']]
        options['manufacturer'] = row['brand_label']
        if row['model']:
            options['model'] = row['model_label']
        add(old, target, 'catalog_category')
        # The old /katalog router accepted one or two segments, including a country when present.
        if len(old.split('/')[2:]) <= 2:
            add('/katalog/'+old[len('/cars/'):], target, 'catalog_category_alias')
        add(first_page(options), target, 'catalog_category_first_page')
    # Country roots and their /katalog aliases already belong to the section map.
    for scope, code in COUNTRIES.items():
        add(first_page({'country':code}), '/'+LANDINGS[scope]+'/', 'catalog_country_first_page')
    return [result[key] for key in sorted(result)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--taxonomy', type=Path, default=TAXONOMY)
    parser.add_argument('--output', type=Path, default=REDIRECTS)
    parser.add_argument('--manifest', type=Path, help='Legacy SEO manifest JSON (categories and generation)')
    parser.add_argument('--old-pages', type=Path, help='Corresponding old pages-1.xml')
    parser.add_argument('--existing-targets', type=Path, help='Existing public canonical country, brand and model paths, one per line')
    args = parser.parse_args()
    inputs = (args.manifest, args.old_pages, args.existing_targets)
    if any(inputs) and not all(inputs):
        parser.error('Refresh requires --manifest, --old-pages and --existing-targets together')
    rows = make_taxonomy(*inputs) if all(inputs) else read_taxonomy(args.taxonomy)
    redirects = category_redirects(rows)
    if all(inputs):
        write_table(args.taxonomy, FIELDS, rows, compressed=True)
    write_table(args.output, ('legacy_path','target_path','action','reason'), redirects)
    print(json.dumps({'categories':len(rows), 'scopes':dict(Counter(r['scope'] for r in rows)),
          'native':sum(not r['target_path'].startswith('/catalog/') for r in rows),
          'redirects':len(redirects),'reasons':dict(Counter(r['reason'] for r in redirects))}, ensure_ascii=False))


if __name__ == '__main__':
    main()
