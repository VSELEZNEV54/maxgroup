#!/usr/bin/env python3
"""Produce an isolated Nginx migration bundle. No network or deployment operations."""

import argparse
import csv
import gzip
import hashlib
import ipaddress
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import quote, unquote

# This bundle is mounted at the same path in the staging HTTP test.
INSTALL_DIR = '/etc/nginx/seo-stage'
PROTECTED = ('api', 'telegram', 'miniapp', 'mini-app', '_next', 'admin', '_util', 'health',
             'login', 'auth', 'wp-admin', 'static', 'assets', 'media', 'auction-media', 'model-media', '_documents', 'documents')
TRACKING = re.compile(r'(?:utm_[a-z0-9_]+|gclid|yclid|fbclid|gbraid|wbraid|msclkid)\Z', re.I)
BAD_ESCAPE = re.compile(r'%(?![0-9a-fA-F]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)', re.I)


def hostname(value):
    try:
        value = value.encode('ascii').decode().lower()
    except UnicodeError:
        raise ValueError('use ASCII/Punycode for hostnames')
    if len(value) > 253 or not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*', value):
        raise ValueError(f'invalid hostname: {value!r}')
    if value.replace('.', '').isdigit():
        try:
            ipaddress.IPv4Address(value)
        except ValueError as error:
            raise ValueError(f'invalid IPv4 hostname: {value!r}') from error
    return value


def uri(raw):
    if len(raw) <= 8192 and re.fullmatch(r'/(?:[a-zA-Z0-9_~-]+/)*[a-zA-Z0-9_~-]*', raw):
        return raw
    if not raw.startswith('/') or raw.startswith('//') or len(raw) > 8192:
        raise ValueError(f'expected a relative origin path: {raw!r}')
    if any(ord(c) < 33 or ord(c) == 127 or c in '#\\"' for c in raw) or BAD_ESCAPE.search(raw):
        raise ValueError(f'invalid URL characters: {raw!r}')
    path, separator, query = raw.partition('?')
    decoded = unquote(path)
    if '//' in decoded or any(x in ('.', '..') for x in decoded.split('/')) or re.search('%2f', path, re.I):
        raise ValueError(f'ambiguous URL path: {path!r}')
    if separator and (not query or ';' in query or any(not part.split('=')[0] for part in query.split('&'))):
        raise ValueError(f'ambiguous URL query: {query!r}')
    if any(TRACKING.fullmatch(part.partition('=')[0]) for part in query.split('&')):
        raise ValueError(f'tracking parameters belong to the visit, not the mapping: {raw!r}')
    encoded = quote(raw, safe="/%?&=,;:!@'()*+-._~")
    def normalize_escape(match):
        char = chr(int(match[0][1:], 16))
        return char if char.isascii() and (char.isalnum() or char in '-._~') else match[0].upper()
    return re.sub('%[a-fA-F0-9]{2}', normalize_escape, encoded)


def protected(path):
    return unquote(path.split('?')[0]).split('/')[1].lower() in PROTECTED


def read_text(path):
    return (gzip.open if path.suffix == '.gz' else open)(path, 'rt', encoding='utf-8-sig', newline='')


def category_alias(path):
    return re.match(r'^/(?:cars|katalog)(?:/|$)', path) or re.fullmatch(
        r'/catalog/browse/page/(?:[A-Za-z0-9_-]{8}/)*[A-Za-z0-9_-]{1,8}/?', path)


def retired_detail(path):
    prefix, *parts = path.strip('/').split('/')
    if prefix == 'articles':
        return bool(parts)
    if prefix == 'catalog':
        return bool(parts and parts not in (['all'], ['browse']) and not category_alias(path))
    return False


def read_routes(approved, verification, target):
    with read_text(verification) as stream:
        verified = {uri(line.rstrip('\r\n')) for line in stream if line.rstrip('\r\n')}
    if '/' not in verified or any('?' in path or protected(path) for path in verified):
        raise ValueError('verification must include / and contain only final content paths')
    rules = {}
    with read_text(approved) as stream:
        reader = csv.reader(stream, delimiter='\t')
        if next(reader, None) != ['legacy_path', 'target_path', 'action', 'reason']:
            raise ValueError('expected TSV columns legacy_path, target_path, action, reason')
        for row in reader:
            try:
                source, dest, action, _reason = row
                source, dest = uri(source), uri(dest)
                if '?' in source or '?' in dest or protected(source) or protected(dest):
                    raise ValueError('expected public section paths without query')
                if action == 'redirect' and retired_detail(source):
                    raise ValueError('retired detail pages use the common homepage redirect')
                if dest not in verified:
                    raise ValueError(f'no positive target verification for {dest}')
                if action == 'keep' and source != dest:
                    raise ValueError('keep requires an identical path')
                if action == 'redirect' and (source == dest or source in verified):
                    raise ValueError('cannot redirect away from a verified final address')
                if action not in ('keep', 'redirect'):
                    raise ValueError(f'unexpected action in the selected sections: {action!r}')
                if rules.setdefault(source, (action, dest)) != (action, dest):
                    raise ValueError(f'conflicting selected sections: {source}')
            except ValueError as error:
                raise ValueError(f'{approved.name}:{reader.line_num}: {error}') from error
    if rules.get('/') != ('keep', '/'):
        raise ValueError('approved sections must explicitly keep /')
    routes = {path: 'Nhttps://' + target + path for path in verified}
    for source, (action, dest) in rules.items():
        if action == 'keep':
            continue
        kind = 'C' if category_alias(source) else 'R'
        redirect = kind + 'https://' + target + dest
        # Both spellings of an old section reach the final page in one hop. A slash
        # variant already owned by the current site, e.g. /catalog/, keeps priority.
        alternate = source.rstrip('/') if source.endswith('/') else source + '/'
        for path in (source, alternate):
            if path in verified:
                continue
            if routes.setdefault(path, redirect) != redirect:
                raise ValueError(f'conflicting slash variants: {source}')
    return routes


def generate(args):
    legacy, target = hostname(args.legacy_host), hostname(args.target_host)
    aliases = {hostname(alias) for alias in args.legacy_alias}
    if target != legacy:
        raise ValueError('this migration retains the existing canonical hostname')
    proxies = [ipaddress.ip_network(item, strict=True) for item in args.trusted_proxy]
    if any(net.prefixlen == 0 for net in proxies):
        raise ValueError('a trusted proxy range must identify the actual TLS proxy')
    routes = read_routes(args.approved, args.verified_targets, target)
    if args.output.exists():
        raise ValueError('output already exists; select a new staging directory')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        bundle = Path(temp) / 'bundle'
        bundle.mkdir()
        shutil.copyfile(Path(__file__).with_name('nginx_runtime.js'), bundle / 'runtime.js')
        (bundle / 'main.conf').write_text('load_module modules/ngx_http_js_module.so;\n', encoding='utf8')
        with (bundle / 'map.conf').open('w', encoding='utf8') as out:
            out.write(f'js_import mgmove from {INSTALL_DIR}/runtime.js;\n'
                      'js_set $mg_move_key mgmove.key;\njs_set $mg_move_location mgmove.location;\n'
                      'js_set $mg_move_cursor_key mgmove.cursorKey;\njs_set $mg_move_route mgmove.route;\n'
                      'map_hash_bucket_size 512;\n'
                      f'map_hash_max_size {max(4096,len(routes)*2)};\n'
                      'geo $mg_move_trusted_proxy {\n  default 0;\n')
            for network in proxies:
                out.write(f'  {network} 1;\n')
            out.write(f'}}\nmap $host $mg_move_home {{ default "https://{target}/"; }}\n'
                      'map "$mg_move_trusted_proxy:$http_x_forwarded_proto" $mg_move_scheme {\n'
                      '  default $scheme;\n  "1:http" http;\n  "1:https" https;\n}\n'
                      f'map $host $mg_move_canonical {{\n  default 0;\n  "{target}" 1;\n}}\n'
                      'map "$host:$request_method" $mg_move_enabled {\n  default 0;\n')
            for host in sorted({legacy} | aliases):
                out.write(f'  "{host}:GET" 1;\n  "{host}:HEAD" 1;\n')
            out.write('}\n'
                      'map $uri $mg_move_protected {\n  default 0;\n  ~*^/(?:' + '|'.join(PROTECTED) + ')(?:/|$) 1;\n'
                      '  ~*\\.(?:xml|gz|txt|json|webmanifest|ico|jpe?g|png|gif|svg|webp|avif|mp4|webm|mp3|css|m?js|map|woff2?|ttf|pdf|zip|csv)$ 1;\n'
                      '  ~*^/(?:sitemaps|\\.well-known)(?:/|$) 1;\n}\n'
                      'map $mg_move_cursor_key $mg_move_cursor_match {\n  default "";\n')
            for path, value in sorted(routes.items()):
                if path.startswith('/catalog/browse/page/') and not path.endswith('/') and value.startswith('C'):
                    digest = hashlib.sha256(path.encode('ascii')).hexdigest()[:40]
                    out.write(f'  {digest} "{value}";\n')
            out.write('}\nmap $mg_move_key $mg_move_match {\n  default $mg_move_cursor_match;\n')
            for key, value in sorted(routes.items()):
                # Lowercase hex prevents the native map's ASCII case folding from merging distinct URLs.
                digest = hashlib.sha256(key.encode('ascii')).hexdigest()[:40]
                out.write(f'  {digest} "{value}";\n')
            out.write('}\n')
        (bundle / 'server.conf').write_text('if ($mg_move_location != "") { return 301 $mg_move_location; }\n', encoding='utf8')
        os.rename(bundle, args.output)
    print(f'{len(routes)} routing entries in {args.output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--approved', required=True, type=Path, help='selected main sections in approved.tsv')
    parser.add_argument('--verified-targets', required=True, type=Path, help='one positively verified final 200 path per line, .txt or .gz')
    parser.add_argument('--legacy-host', required=True)
    parser.add_argument('--target-host', required=True)
    parser.add_argument('--legacy-alias', action='append', default=[], help='additional old hostname, repeatable')
    parser.add_argument('--trusted-proxy', action='append', default=[], help='peer IP/CIDR which overwrites X-Forwarded-Proto; default trusts none')
    parser.add_argument('--output', required=True, type=Path, help='new directory; no existing files are replaced')
    try:
        generate(parser.parse_args())
    except (ValueError, OSError, csv.Error) as error:
        parser.exit(2, f'{error}\n')
