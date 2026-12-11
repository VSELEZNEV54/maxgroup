from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("office", "0004_saved_lot")]
    operations = [migrations.RunSQL("""
        -- Manager workflow for each received lead. A lead without a row is new.
        CREATE TABLE office.lead_state (
            lead_id uuid PRIMARY KEY REFERENCES leads_lead(id) ON DELETE CASCADE,
            status text NOT NULL CHECK (status IN ('new','work','offer','contract','won','lost','spam')),
            changed_at timestamptz NOT NULL DEFAULT now(),
            changed_by text NOT NULL
        );
        CREATE INDEX lead_state_status ON office.lead_state(status);
        CREATE TABLE office.lead_note (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            lead_id uuid NOT NULL REFERENCES leads_lead(id) ON DELETE CASCADE,
            kind text NOT NULL CHECK (kind IN ('comment','status','delivery')),
            body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
            author text NOT NULL,
            at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX lead_note_timeline ON office.lead_note(lead_id, at DESC, id DESC);
        CREATE INDEX lead_recent ON leads_lead(created_at DESC, id);
    """, reverse_sql="""
        DROP INDEX IF EXISTS lead_recent;
        DROP TABLE office.lead_note;
        DROP TABLE office.lead_state;
    """)]
