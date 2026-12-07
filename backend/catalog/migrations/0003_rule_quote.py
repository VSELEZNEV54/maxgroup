from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("catalog", "0002_initial")]
    operations = [
        migrations.AddField("carlot", "rule_price", models.PositiveBigIntegerField(null=True, editable=False)),
        migrations.AddField("carlot", "rule_breakdown", models.JSONField(null=True, editable=False)),
    ]
