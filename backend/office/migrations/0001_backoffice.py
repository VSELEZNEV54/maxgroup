from pathlib import Path
from django.db import migrations


class Migration(migrations.Migration):
    initial = True
    dependencies = [("leads", "0001_initial"), ("catalog", "0002_initial"), ("website", "0003_sitepage_source_section_keys")]
    operations = [migrations.RunSQL((Path(__file__).with_name("schema.sql")).read_text())]
