import os
from time import time
from django.db import connection
from django.db.models import BooleanField, ExpressionWrapper, Q

from backend.catalog.listing import catalog_lots, lot_url
from backend.catalog.models import CarLot


def replacement(lot):
    """Only link to a newer public lot of the same model in the same branch."""
    with connection.cursor() as cursor:
        cursor.execute("""SELECT b.lot_id FROM office.stock a JOIN catalog_carlot l ON l.id=a.lot_id
            JOIN catalog_carlot n ON n.parent_id=l.parent_id AND n.brand=l.brand AND n.model=l.model AND n.country=l.country
            JOIN office.stock b ON b.lot_id=n.id WHERE a.lot_id=%s AND n.available AND n.source_present
            AND a.archived_at <= now() - (%s * interval '1 day') AND (b.first_seen,n.id)>(a.first_seen,l.id)
            AND (n.source<>'model-offers' OR (n.attributes->>'expiresAt')::numeric > extract(epoch from now())*1000)
            ORDER BY b.first_seen DESC,n.id DESC LIMIT 1""", [lot.pk, max(0,int(os.getenv("LOT_ARCHIVE_DAYS","90")))])
        match = cursor.fetchone()
    return CarLot.objects.select_related("parent").get(pk=match[0]) if match else None


def supplier_redirect(lot):
    if lot.source in {"snapshot", "manual"}:
        return None
    deadline = lot.attributes.get("expiresAt")
    if lot.source_present and (lot.source != "model-offers" or
                               isinstance(deadline, (int, float)) and deadline > time() * 1000):
        return None

    same_source = ExpressionWrapper(Q(source=lot.source), output_field=BooleanField())
    target = (catalog_lots().filter(parent=lot.parent, country=lot.country, brand=lot.brand, model=lot.model)
              .exclude(pk=lot.pk).annotate(same_source=same_source).select_related("parent")
              .order_by("-same_source", "-updated_at", "-pk").first())
    return lot_url(target) if target else lot.parent.get_url()
