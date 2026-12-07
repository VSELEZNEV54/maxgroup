"""Run the native Node API/worker tests on a unique migrated PostgreSQL database."""
from subprocess import run
from uuid import uuid4

db = "test_office_" + uuid4().hex[:12]
compose = ["docker", "compose", "exec", "-T"]
def call(*args):
    run([*compose,*args],check=True)

call("db","createdb","-U","maxgroup",db)
try:
    app = ("-e","POSTGRES_DB="+db,"web","python","manage.py")
    call(*app,"migrate","--noinput","--verbosity=0")
    call(*app,"sync_site")
    web = db.replace("_","-")+"-web"
    run(["docker","compose","run","--detach","--no-deps","--name",web,"-e","POSTGRES_DB="+db,"web"],check=True)
    try:
        run(["docker","compose","run","--rm","--no-deps","-e","PGDATABASE="+db,"-e","CMS_ORIGIN=http://"+web+":8000",
             "-e","CRM_ENABLED=0","-e","CATALOG_FEED_URL=","office-worker","node","--test","server/office.test.ts"],check=True)
    finally:
        run(["docker","rm","-f",web],check=True)
finally:
    call("db","dropdb","-U","maxgroup","--force",db)
