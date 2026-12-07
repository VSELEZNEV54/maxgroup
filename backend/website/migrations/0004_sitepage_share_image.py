import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("website", "0003_sitepage_source_section_keys"),
        ("wagtailimages", "0027_image_description"),
    ]

    operations = [
        migrations.AddField(
            model_name="sitepage",
            name="share_image",
            field=models.ForeignKey(
                blank=True, help_text="Если поле пустое, используется обложка страницы из шаблона.",
                null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+",
                to="wagtailimages.image", verbose_name="Обложка ссылки",
            ),
        ),
    ]
