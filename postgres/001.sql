BEGIN;
CREATE ROLE dui_runtime NOLOGIN NOBYPASSRLS;
CREATE SCHEMA dui;
REVOKE ALL ON SCHEMA dui FROM PUBLIC;
GRANT USAGE ON SCHEMA dui TO dui_runtime;
SET LOCAL search_path=dui,pg_catalog;
CREATE TABLE migrations(version integer PRIMARY KEY, applied_at timestamptz DEFAULT now());
INSERT INTO migrations(version) VALUES(1);
CREATE TABLE shops(
 shop uuid PRIMARY KEY, name text NOT NULL, zone text NOT NULL DEFAULT 'Asia/Yangon',
 enabled boolean NOT NULL DEFAULT false, revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 tax_bps integer NOT NULL DEFAULT 0 CHECK(tax_bps BETWEEN 0 AND 10000)
);
CREATE TABLE members(
 shop uuid REFERENCES shops NOT NULL, subject text NOT NULL, access text NOT NULL CHECK(access IN ('owner','manager','cashier')),
 enabled boolean NOT NULL DEFAULT false, generation bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(shop,subject)
);
CREATE TABLE sessions(
 shop uuid, digest text, subject text NOT NULL, generation bigint NOT NULL, till text NOT NULL,
 idle_until timestamptz NOT NULL, expires timestamptz NOT NULL,
 PRIMARY KEY(shop,digest), FOREIGN KEY(shop,subject) REFERENCES members
);
CREATE TABLE limits(
 shop uuid REFERENCES shops, bucket text, starts timestamptz NOT NULL, hits integer NOT NULL,
 PRIMARY KEY(shop,bucket)
);
CREATE TABLE products(
 shop uuid REFERENCES shops, id uuid, sku text NOT NULL, name text NOT NULL,
 price bigint NOT NULL CHECK(price BETWEEN 0 AND 100000000000),
 cost bigint CHECK(cost BETWEEN 0 AND 100000000000), stock integer NOT NULL CHECK(stock BETWEEN 0 AND 1000000),
 active boolean NOT NULL DEFAULT true, PRIMARY KEY(shop,id)
);
CREATE UNIQUE INDEX product_code ON products(shop,lower(sku));
CREATE TABLE shifts(
 shop uuid, id uuid, till text NOT NULL, subject text NOT NULL, opened timestamptz NOT NULL DEFAULT now(),
 opening bigint NOT NULL CHECK(opening>=0), closed timestamptz, counted bigint CHECK(counted>=0),
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members, CHECK((closed IS NULL)=(counted IS NULL))
);
CREATE UNIQUE INDEX open_drawer ON shifts(shop,till) WHERE closed IS NULL;
CREATE TABLE events(
 shop uuid, id uuid, subject text NOT NULL, shift_id uuid NOT NULL, original uuid,
 kind text NOT NULL CHECK(kind IN ('sale','refund')), method text NOT NULL CHECK(method IN ('Cash','Card','Mobile wallet','Other')),
 created timestamptz NOT NULL, business_day date NOT NULL,
 subtotal bigint NOT NULL CHECK(subtotal>=0), discount bigint NOT NULL CHECK(discount BETWEEN 0 AND subtotal),
 tax bigint NOT NULL CHECK(tax>=0), total bigint NOT NULL CHECK(total=subtotal-discount+tax),
 tender bigint NOT NULL CHECK(tender>=total), customer text NOT NULL, note text NOT NULL,
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members,
 FOREIGN KEY(shop,shift_id) REFERENCES shifts, FOREIGN KEY(shop,original) REFERENCES events,
 CHECK((kind='sale')=(original IS NULL))
);
CREATE INDEX shop_date ON events(shop,business_day);
CREATE INDEX shop_returns ON events(shop,original);
CREATE TABLE lines(
 shop uuid, event_id uuid, position integer CHECK(position>=0), product uuid NOT NULL,
 sku text NOT NULL, name text NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
 price bigint NOT NULL CHECK(price>=0), cost bigint CHECK(cost>=0),
 PRIMARY KEY(shop,event_id,position), UNIQUE(shop,event_id,product),
 FOREIGN KEY(shop,event_id) REFERENCES events, FOREIGN KEY(shop,product) REFERENCES products
);
CREATE TABLE requests(
 shop uuid, subject text, till text, request_id uuid, signature text NOT NULL, event_id uuid NOT NULL,
 revision bigint NOT NULL, PRIMARY KEY(shop,subject,till,request_id),
 FOREIGN KEY(shop,subject) REFERENCES members, FOREIGN KEY(shop,event_id) REFERENCES events
);
CREATE TABLE audit(
 shop uuid, id uuid, subject text NOT NULL, action text NOT NULL, at_time timestamptz NOT NULL DEFAULT now(),
 event_id uuid, PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members, FOREIGN KEY(shop,event_id) REFERENCES events
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['shops','members','sessions','limits','products','shifts','events','lines','requests','audit'] LOOP
  EXECUTE format('ALTER TABLE dui.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE dui.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant ON dui.%I TO dui_runtime USING (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid) WITH CHECK (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT ON shops,members,products,shifts,events,lines,requests TO dui_runtime;
GRANT UPDATE(revision) ON shops TO dui_runtime;
GRANT UPDATE(stock) ON products TO dui_runtime;
GRANT INSERT ON events,lines,requests,audit TO dui_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON sessions,limits TO dui_runtime;
COMMIT;
