CREATE SCHEMA office;

CREATE TABLE office.customer (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL,
    last_at timestamptz NOT NULL,
    name text NOT NULL DEFAULT '',
    merged_into uuid REFERENCES office.customer
);
CREATE INDEX customer_recent ON office.customer(last_at DESC, id) WHERE merged_into IS NULL;
CREATE TABLE office.identity (
    kind text NOT NULL CHECK (kind IN ('phone','email')),
    value text NOT NULL,
    customer_id uuid NOT NULL REFERENCES office.customer,
    PRIMARY KEY(kind,value)
);
CREATE INDEX identity_customer ON office.identity(customer_id);
CREATE TABLE office.inquiry (
    lead_id uuid PRIMARY KEY REFERENCES leads_lead(id) ON DELETE CASCADE,
    customer_id uuid NOT NULL REFERENCES office.customer,
    tag text NOT NULL,
    form_id text NOT NULL,
    received_at timestamptz NOT NULL
);
CREATE INDEX inquiry_timeline ON office.inquiry(customer_id, received_at DESC);
CREATE INDEX inquiry_by_tag ON office.inquiry(tag,received_at DESC);
CREATE TABLE office.crm_card (
    customer_id uuid NOT NULL REFERENCES office.customer,
    crm text NOT NULL, external_id text NOT NULL, PRIMARY KEY(customer_id,crm)
);
CREATE FUNCTION office.link_lead(l leads_lead) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    p text := regexp_replace(l.phone,'[^0-9]','','g');
    e text := lower(trim(coalesce(l.details->>'email','')));
    ids uuid[]; person uuid; other uuid;
BEGIN
    IF EXISTS(SELECT FROM office.inquiry WHERE lead_id=l.id) THEN RETURN; END IF;
    IF p ~ '^[78][0-9]{10}$' THEN p := '+7'||substr(p,2);
    ELSIF p ~ '^[0-9]{10}$' THEN p := '+7'||p; ELSE p := ''; END IF;
    IF e !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN e := ''; END IF;
    -- A short lock covers identity links only. Imports, reads and network deliveries are independent.
    PERFORM pg_advisory_xact_lock(811732104);
    SELECT array_agg(c.id ORDER BY c.created_at,c.id) INTO ids FROM office.customer c WHERE c.id IN
      (SELECT customer_id FROM office.identity WHERE (kind='phone' AND value=p) OR (kind='email' AND value=e));
    person := ids[1];
    IF person IS NULL THEN
      INSERT INTO office.customer(created_at,last_at,name) VALUES(l.created_at,l.created_at,l.name) RETURNING id INTO person;
    ELSE
      FOREACH other IN ARRAY ids LOOP
        IF other=person THEN CONTINUE; END IF;
        UPDATE office.identity SET customer_id=person WHERE customer_id=other;
        UPDATE office.inquiry SET customer_id=person WHERE customer_id=other;
        INSERT INTO office.crm_card SELECT person,crm,external_id FROM office.crm_card WHERE customer_id=other ON CONFLICT DO NOTHING;
        UPDATE office.customer SET merged_into=person WHERE id=other OR merged_into=other;
      END LOOP;
      UPDATE office.customer SET last_at=greatest(last_at,l.created_at),
          name=CASE WHEN l.name<>'' AND (l.created_at>=last_at OR name='') THEN l.name ELSE name END WHERE id=person;
    END IF;
    IF p<>'' THEN INSERT INTO office.identity VALUES('phone',p,person) ON CONFLICT DO NOTHING; END IF;
    IF e<>'' THEN INSERT INTO office.identity VALUES('email',e,person) ON CONFLICT DO NOTHING; END IF;
    INSERT INTO office.inquiry VALUES(l.id,person,coalesce(nullif(l.details->>'form_tag',''),'legacy'),
      coalesce(nullif(l.details->>'form_id',''),'legacy'),l.created_at);
END $$;
CREATE FUNCTION office.on_lead() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM office.link_lead(NEW); RETURN NEW; END $$;
CREATE TRIGGER office_capture AFTER INSERT ON leads_lead FOR EACH ROW EXECUTE FUNCTION office.on_lead();
SELECT office.link_lead(l) FROM leads_lead l ORDER BY created_at,id;

CREATE TABLE office.stock (
    lot_id bigint PRIMARY KEY REFERENCES catalog_carlot(id) ON DELETE RESTRICT,
    first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE INDEX stock_archived ON office.stock(archived_at) WHERE archived_at IS NOT NULL;
CREATE FUNCTION office.track_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO office.stock(lot_id,archived_at) VALUES(NEW.id,CASE WHEN NOT NEW.source_present THEN now() END)
  ON CONFLICT(lot_id) DO UPDATE SET
    last_seen=CASE WHEN NEW.source_present THEN now() ELSE office.stock.last_seen END,
    archived_at=CASE WHEN NOT NEW.source_present THEN coalesce(office.stock.archived_at,now()) END;
  RETURN NEW;
END $$;
CREATE TRIGGER office_stock AFTER INSERT OR UPDATE OF source_present ON catalog_carlot FOR EACH ROW EXECUTE FUNCTION office.track_stock();
INSERT INTO office.stock SELECT id,updated_at,updated_at,CASE WHEN NOT source_present THEN updated_at END FROM catalog_carlot;
CREATE TABLE office.import_batch (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, source text NOT NULL, mode text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
    added integer NOT NULL DEFAULT 0, updated integer NOT NULL DEFAULT 0, unchanged integer NOT NULL DEFAULT 0,
    withdrawn integer NOT NULL DEFAULT 0, restored integer NOT NULL DEFAULT 0, error text
);
CREATE INDEX import_recent ON office.import_batch(source,started_at DESC);
CREATE TABLE office.asset (hash text PRIMARY KEY, mime text NOT NULL, body bytea NOT NULL);
CREATE TABLE office.bundle (hash text PRIMARY KEY, files jsonb NOT NULL);
CREATE TABLE office.layout (
    hash text PRIMARY KEY, html bytea, fields jsonb NOT NULL, bundle text REFERENCES office.bundle(hash)
);
CREATE TABLE office.resource (
    path text PRIMARY KEY, title text NOT NULL, current_id bigint, latest_source text REFERENCES office.layout(hash)
);
CREATE TABLE office.revision (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, path text NOT NULL REFERENCES office.resource(path),
    layout text NOT NULL REFERENCES office.layout(hash), changes jsonb NOT NULL DEFAULT '{}',
    at timestamptz NOT NULL DEFAULT now(), origin text NOT NULL CHECK(origin IN ('code','editor','restore')),
    title text NOT NULL CHECK(length(trim(title))>0), author text NOT NULL CHECK(length(trim(author))>0),
    account text NOT NULL, restored_from bigint
);
CREATE INDEX resource_history ON office.revision(path,id DESC);
ALTER TABLE office.resource ADD FOREIGN KEY(current_id) REFERENCES office.revision(id);
