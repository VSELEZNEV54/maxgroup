from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("office", "0001_backoffice")]
    operations = [migrations.RunSQL("""
        CREATE TABLE office.release_log (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, build text NOT NULL, git_ref text NOT NULL,
          title text NOT NULL, author text NOT NULL, at timestamptz NOT NULL DEFAULT now()
        );
    """)]
