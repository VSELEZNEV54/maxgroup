"""Build the explicit section redirects used by the domain-migration gateway."""
import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

SECTIONS = Path(__file__).resolve().parents[2] / 'data/source/legacy-redirects.json'
CATALOG = SECTIONS.parents[1] / 'seo-migration/catalog-redirects.tsv'
PATH = re.compile(r'/(?:[a-z0-9-]+(?:/[a-z0-9-]+)*/?)?\Z')


def category_rows(source):
    with source.open(encoding='utf-8', newline='') as stream:
        reader = csv.DictReader(stream, delimiter='\t')
        if reader.fieldnames != ['legacy_path', 'target_path', 'action', 'reason']:
            raise ValueError('Invalid category redirect table')
        for row in reader:
            old, new = row['legacy_path'], row['target_path']
            if (row['action'] != 'redirect' or not old.startswith(('/cars/', '/katalog/', '/catalog/browse/page/'))
                    or not new.startswith(('/avto-iz-', '/catalog/')) or new == '/catalog/'):
                raise ValueError(f'Invalid category redirect: {old} -> {new}')
            yield old, new, row['reason']


def prepare(verified_targets, output, catalog=CATALOG):
    verified = set(verified_targets.read_text(encoding='utf-8').splitlines())
    if '/' not in verified:
        raise ValueError('The homepage must be a verified destination')
    rows = {'/': ('/', 'keep', 'same_canonical_path')}
    redirects = json.loads(SECTIONS.read_text(encoding='utf-8'))
    for old, target in redirects.items():
        if not PATH.fullmatch(old) or not isinstance(target, str) or not PATH.fullmatch(target):
            raise ValueError(f'Invalid section path: {old} -> {target}')
        if old == '/' or old == target or target not in verified or target in redirects:
            raise ValueError(f'Expected a direct redirect to a verified destination: {old} -> {target}')
        rows[old] = (target, 'redirect', 'confirmed_section')
    category_counts = Counter()
    for old, new, reason in category_rows(catalog):
        if new not in verified or new in rows or old in rows or not reason:
            raise ValueError(f'Unverified, conflicting or chained category rule: {old} -> {new}')
        rows[old] = (new, 'redirect', reason)
        category_counts[reason] += 1
    summary = {
        'explicit_confirmed': len(redirects),
        'category_redirects': sum(category_counts.values()),
        'category_routes_by_reason': dict(sorted(category_counts.items())),
        'explicit_paths': len(rows),
        'target_sections': len({'/', *redirects.values()}),
        'distinct_targets': len({target for target, _, _ in rows.values()}),
        'actions': {'keep': 1, 'redirect': len(rows) - 1},
        'other_legacy_content': {'status': 301, 'target_path': '/'},
    }
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as tmp:
        stage = Path(tmp)
        with (stage / 'approved.tsv').open('w', encoding='utf-8', newline='') as stream:
            writer = csv.writer(stream, delimiter='\t', lineterminator='\n')
            writer.writerow(['legacy_path', 'target_path', 'action', 'reason'])
            writer.writerows((old, *rows[old]) for old in sorted(rows))
        (stage / 'coverage.json').write_text(json.dumps(summary, indent=2) + '\n', encoding='utf-8')
        for filename in ('approved.tsv', 'coverage.json'):
            (stage / filename).replace(output / filename)
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verified-targets', required=True, type=Path,
                        help='One HTTP-verified canonical path per line')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--catalog', type=Path, default=CATALOG)
    args = parser.parse_args()
    print(json.dumps(prepare(args.verified_targets, args.output, args.catalog)))
