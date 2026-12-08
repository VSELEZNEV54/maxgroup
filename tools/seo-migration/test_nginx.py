#!/usr/bin/env python3
"""Run the generated include files on a loopback-only Nginx, never on the site."""
import base64
import csv
import gzip
import http.client
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import contextmanager
from pathlib import Path

def browse(state):
    raw = json.dumps(state, ensure_ascii=False, separators=(',', ':')).encode()
    token = base64.urlsafe_b64encode(raw).decode().rstrip('=')
    return '/catalog/browse/page/' + '/'.join(token[i:i+8] for i in range(0,len(token),8))


HERE = Path(__file__).resolve().parent
ROOT = ('/', '/', 'keep')
ROWS = [ROOT, ('/catalog', '/catalog/', 'redirect'), ('/articles', '/blog/', 'redirect'),
        ('/cars/japan', '/avto-iz-yaponii/', 'redirect'), ('/privacy', '/privacy-policy/', 'redirect'),
        ('/cars/japan/toyota/camry', '/catalog/japan/toyota/camry/', 'redirect'),
        ('/katalog/toyota/camry', '/catalog/brands/toyota/camry/', 'redirect'),
        ('/katalog/china/porsche/cayenne-coupé', '/catalog/china/porsche/cayenne-coup%C3%A9/', 'redirect'),
        (browse({'country':'JP','manufacturer':'Toyota','model':'Camry'}), '/catalog/japan/toyota/camry/', 'redirect'),
        (browse({'manufacturer':'Porsche','model':'Cayenne Coupé'}), '/catalog/china/porsche/cayenne-coup%C3%A9/', 'redirect'),
        ('/catalog/browse/page/eYJMaRKE/VCI6IktS/In0', '/catalog/korea/kia/k5/', 'redirect'),
        ('/catalog/browse/page/eyJMaRKE/VCI6IktS/In0', '/catalog/korea/kia/k7/', 'redirect')]
VERIFIED = list(dict.fromkeys(row[1] for row in ROWS))


def generate(root, rows, verified=VERIFIED, legacy='old.test', target='old.test'):
    mapping, checked = root/'mapping.tsv.gz', root/'verified.txt.gz'
    with gzip.open(mapping, 'wt', encoding='utf8', newline='') as dest:
        tsv = csv.writer(dest, delimiter='\t'); tsv.writerow(('legacy_path','target_path','action','reason'))
        tsv.writerows((*item, 'test') for item in rows)
    with gzip.open(checked,'wt',encoding='utf8') as dest: dest.write('\n'.join(verified)+'\n')
    return subprocess.run([sys.executable, str(HERE/'nginx.py'), '--approved', str(mapping), '--verified-targets',str(checked),
                           '--legacy-host',legacy,'--legacy-alias','alias.test','--trusted-proxy','127.0.0.1/32','--target-host',target,'--output',str(root/'bundle')], capture_output=True,text=True)


@contextmanager
def running(root):
    config=root/'nginx.conf'
    config.write_text('''include /etc/nginx/seo-stage/main.conf;
worker_processes 1;
events { worker_connections 64; }
http {
 include /etc/nginx/seo-stage/map.conf;
 map $mg_move_route $origin {
   new 127.0.0.1:8082;
   default 127.0.0.1:8083;
 }
 # Private test edge overrides forwarded headers to emulate both browser transports.
 server { listen 8080; location / {
   proxy_set_header Host $http_host;
   proxy_set_header X-Forwarded-Proto $http_x_stage_transport;
   proxy_pass http://127.0.0.1:8084;
 } }
 server { listen 127.0.0.1:8084; server_name _; include /etc/nginx/seo-stage/server.conf;
          location / { proxy_pass http://$origin$request_uri; } }
 server {
   listen 127.0.0.1:8082;
   location = /missing/ { return 404; }
   location ~ ^/catalog/(?:brands|japan|china|korea)/not-found(?:/|$) { return 404; }
   location / { return 200 new; }
 }
 server { listen 127.0.0.1:8083; return 200 unmanaged; }
}
''',encoding='utf8')
    image=os.environ.get('NGINX_TEST_IMAGE','nginx:stable-alpine')
    cid=subprocess.check_output(['docker','run','-d','-p','127.0.0.1::8080',
        '-v',f'{config}:/etc/nginx/nginx.conf:ro','-v',f'{root}/bundle:/etc/nginx/seo-stage:ro',image],text=True).strip()
    try:
        port=int(subprocess.check_output(['docker','port',cid,'8080/tcp'],text=True).strip().rsplit(':',1)[1]);
        def request(url, method='GET', host='old.test', scheme='https'):
            conn=http.client.HTTPConnection('127.0.0.1',port,timeout=3)
            try:
                conn.request(method,url,headers={'Host':host, 'X-Stage-Transport':scheme, 'X-Forwarded-Proto':'spoofed'});res=conn.getresponse()
                return res.status,res.getheader('Location'),res.read().decode()
            finally: conn.close()
        for i in range(40):
            try: request('/ready'); break
            except OSError:
                if i==39: raise
                time.sleep(.1)
        yield request
    except Exception:
        subprocess.run(['docker','logs','--tail','15',cid],check=False)
        raise
    finally: subprocess.run(['docker','rm','-f',cid],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)


class MigrationTest(unittest.TestCase):
    def test_invalid(self):
        cases = [([ROOT, ('/a', '/b', 'redirect'), ('/b', '/a', 'redirect')], ['/', '/a', '/b']),
                 ([ROOT, ('/a', '/missing', 'redirect')], ['/']),
                 ([ROOT, ('/a', '/a', 'redirect')], ['/', '/a']),
                 ([ROOT, ('/a//', '/blog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/a', '//elsewhere.test', 'redirect')], VERIFIED),
                 ([ROOT, ('/api/lead', '/blog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/catalog/1234', '/blog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/articles/one', '/blog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/catalog/browse/page/bad/token', '/blog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/cars/%54oyota', '/blog/', 'redirect'), ('/cars/Toyota', '/catalog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/cars/toyota', '/blog/', 'redirect'), ('/cars/toyota/', '/catalog/', 'redirect')], VERIFIED),
                 ([ROOT, ('/a', '/blog/', 'redirect'), ('/a', '/catalog/', 'redirect')], VERIFIED),
                 ([('/articles', '/blog/', 'redirect')], VERIFIED)]
        for rows,verify in cases:
            with self.subTest(rows=rows), tempfile.TemporaryDirectory() as tmp:
                self.assertNotEqual(generate(Path(tmp), rows, verify).returncode, 0)
        for host in ('bad:8000', 'old.test/new', 'bad.host#header', 'https://old.test', 'unconfirmed.test'):
            with self.subTest(host=host), tempfile.TemporaryDirectory() as tmp:
                self.assertNotEqual(generate(Path(tmp),ROWS,target=host).returncode,0)

    def test_live_http(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            result = generate(root, ROWS)
            self.assertEqual(result.returncode, 0, result.stderr)
            with running(root) as get:
                cases = [('/articles', '/blog/'), ('/articles/', '/blog/'), ('/cars/japan', '/avto-iz-yaponii/'),
                         ('/articles?utm_source=one', '/blog/?utm_source=one'), ('/articles/one', '/'),
                         ('/catalog', '/catalog/'), ('/catalog?brand=Toyota&old=1&utm_source=a', '/catalog/?brand=Toyota&utm_source=a'),
                         ('/catalog?modelId=25&gclid=a', '/?gclid=a'), ('/cars/japan?model=foo', '/avto-iz-yaponii/'),
                         ('/cars/japan/toyota/camry/?page=3&utm_source=ref','/catalog/japan/toyota/camry/?utm_source=ref'),
                         ('/katalog/toyota/%63amry?model=foo&yclid=7','/catalog/brands/toyota/camry/?yclid=7'),
                         ('/katalog/china/porsche/cayenne-coup%c3%a9?old=1','/catalog/china/porsche/cayenne-coup%C3%A9/'),
                         ('/catalog/browse/page/eYJMaRKE/VCI6IktS/In0?cursor=123&utm_source=a','/catalog/korea/kia/k5/?utm_source=a'),
                         ('/catalog/browse/page/eyJMaRKE/VCI6IktS/In0','/catalog/korea/kia/k7/'),
                         ('/catalog/browse/page/eyjmarke/VCI6IktS/In0','/'),
                         (browse({'country':'JP','manufacturer':'Toyota','model':'Camry','cursor':'next-43'})+'?page=2&utm_source=old','/catalog/japan/toyota/camry/?utm_source=old'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':'next-17'}),'/catalog/china/porsche/cayenne-coup%C3%A9/'),
                         (browse({'country':'JP','manufacturer':'Toyota','model':'Prius','cursor':'next-17'}),'/'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':'next-17','extra':'1'}),'/'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':{}}),'/'),
                         (browse({'cursor':'next-17'}),'/'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':'A=+/-_'*340}),'/catalog/china/porsche/cayenne-coup%C3%A9/'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':'bad.cursor'}),'/'),
                         (browse({'manufacturer':'Porsche','model':'Cayenne Coupé','cursor':'a'*2049}),'/'),
                         ('/catalog/1234', '/'), ('/catalog/aU19-x', '/'), ('/catalog/all/18', '/'),
                         ('/catalog/browse/page', '/'), ('/catalog/browse/page/2/7', '/'),
                         ('/catalog/AX9?sort=a&sort=b&utm_source=ref&gclid=2', '/?utm_source=ref&gclid=2'),
                         ('/katalog/brand/model', '/'), ('/katalog/china/model/article.html', '/'),
                         ('/cars/auction-archive?some=value', '/'), ('/auction-sheet-guide', '/'),
                         ('/privacy', '/privacy-policy/'), ('/privacy?old=value', '/')]
                for path,expected in cases:
                    for host,scheme,method in [('old.test','https','GET'), ('alias.test','http','HEAD')]:
                        with self.subTest(path=path, host=host):
                            self.assertEqual(get(path,method,host,scheme)[:2],(301,'https://old.test'+expected))
                for path in ['/', '/catalog/', '/catalog/?brand=Toyota', '/catalog/page/', '/catalog/page/2/',
                             '/catalog/page/2/?country=japan', '/blog/article/', '/avto-iz-yaponii/toyota/camry/lot-8/',
                             '/catalog/brands/', '/catalog/korea/', '/catalog/china', '/catalog/japan/',
                             '/catalog/brands/toyota/camry/?price-max=1500000','/catalog/brands/new/next-model/',
                             '/catalog/nowhere/unknown', '/new-app/page', '/Articles/case', '/cars-for-sale/test']:
                    self.assertEqual(get(path), (200,None,'new'),path)
                for path in ['/api/lead','/miniapp','/telegram/page','/_next/data.json','/%61pi/test','/admin/',
                             '/sitemap.xml','/articles/sitemap.xml','/sitemaps/cars.xml.gz','/robots.txt','/cars/img/a.jpg','/catalog/a.zip']:
                    self.assertEqual(get(path), (200,None,'unmanaged'), path)
                for method in ['POST','PUT','DELETE','OPTIONS']:
                    self.assertEqual(get('/catalog/123',method),(200,None,'unmanaged'))
                self.assertEqual(get('/catalog/123','GET','unrelated.test'),(200,None,'unmanaged'))
                self.assertEqual(get('/missing/')[:2],(404,None))
                self.assertEqual(get('/catalog/brands/not-found/empty-model/')[:2],(404,None))
                self.assertEqual(get('/catalog/japan/not-found/')[:2],(404,None))
                for host,scheme in [('alias.test','https'),('alias.test','http'),('old.test','http')]:
                    self.assertEqual(get('/catalog/?brand=X','GET',host,scheme)[:2],(301,'https://old.test/catalog/?brand=X'))


if __name__=='__main__': unittest.main()
