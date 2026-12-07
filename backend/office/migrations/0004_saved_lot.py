from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("office", "0003_photo_cache")]
    operations = [migrations.RunSQL("""
        CREATE TABLE office.lot_document (
            lot_id bigint PRIMARY KEY REFERENCES office.stock(lot_id), digest text NOT NULL, html bytea NOT NULL
        );
    """)]
