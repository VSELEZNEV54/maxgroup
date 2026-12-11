from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("office", "0005_lead_work")]
    operations = [migrations.RunSQL("""
        -- Page cover for the list of pages in the panel, taken from og:image of the release.
        ALTER TABLE office.resource ADD COLUMN image text NOT NULL DEFAULT '';
        -- Unpublished editor changes. Keys follow office.revision.changes; null resets a key to the release value.
        CREATE TABLE office.draft (
            path text PRIMARY KEY REFERENCES office.resource(path) ON DELETE CASCADE,
            changes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(changes) = 'object'),
            account text NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
        );
    """, reverse_sql="""
        DROP TABLE office.draft;
        ALTER TABLE office.resource DROP COLUMN image;
    """)]
