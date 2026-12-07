from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("office", "0002_release_log")]
    operations = [migrations.RunSQL("""
        CREATE TABLE office.photo_cache (
            url_hash text PRIMARY KEY, path text NOT NULL, etag text NOT NULL, modified text NOT NULL,
            checked_at timestamptz NOT NULL DEFAULT now()
        );
    """)]
