BEGIN;
SET LOCAL search_path=dui,pg_catalog;
ALTER TABLE shops ADD COLUMN qr text NOT NULL DEFAULT '', ADD COLUMN manual_rate numeric,
 ADD COLUMN plan text NOT NULL DEFAULT 'pilot' CHECK(plan IN ('pilot','retail'));
ALTER TABLE products ADD COLUMN category text NOT NULL DEFAULT 'General',
 ADD COLUMN variant text NOT NULL DEFAULT '', ADD COLUMN image text,
 ADD COLUMN reorder integer NOT NULL DEFAULT 5 CHECK(reorder BETWEEN 0 AND 1000000);
ALTER TABLE shifts ADD COLUMN closed_by text, ADD FOREIGN KEY(shop,closed_by) REFERENCES members;
ALTER TABLE events ADD COLUMN shop_name text, ADD COLUMN rate numeric, ADD COLUMN tax_bps integer;
ALTER TABLE lines ADD COLUMN variant text;
ALTER TABLE requests ALTER COLUMN event_id DROP NOT NULL, ADD COLUMN response jsonb;
ALTER TABLE audit ADD COLUMN revision bigint;
CREATE TABLE movements(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, product uuid NOT NULL,
 label text NOT NULL, quantity integer NOT NULL CHECK(quantity<>0), note text NOT NULL,
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members, FOREIGN KEY(shop,product) REFERENCES products);
CREATE TABLE cash_entries(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, shift_id uuid NOT NULL,
 direction text NOT NULL CHECK(direction IN ('In','Out')), amount bigint NOT NULL CHECK(amount>0), note text NOT NULL,
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members, FOREIGN KEY(shop,shift_id) REFERENCES shifts);
CREATE TABLE expenses(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL,
 category text NOT NULL, amount bigint NOT NULL CHECK(amount>0), note text NOT NULL,
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members);
CREATE TABLE suppliers(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, name text NOT NULL, contact text NOT NULL,
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members);
CREATE TABLE purchases(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, supplier uuid NOT NULL,
 product uuid NOT NULL, quantity integer NOT NULL CHECK(quantity>0), cost bigint NOT NULL CHECK(cost>=0),
 PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members,
 FOREIGN KEY(shop,supplier) REFERENCES suppliers, FOREIGN KEY(shop,product) REFERENCES products);
CREATE TABLE deliveries(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, purchase uuid NOT NULL,
 quantity integer NOT NULL CHECK(quantity>0), PRIMARY KEY(shop,id),
 FOREIGN KEY(shop,subject) REFERENCES members, FOREIGN KEY(shop,purchase) REFERENCES purchases);
CREATE TABLE tickets(
 shop uuid, id uuid, subject text NOT NULL, created timestamptz NOT NULL, till text NOT NULL,
 customer text NOT NULL, note text NOT NULL, unit text NOT NULL CHECK(unit IN ('%','Ks')),
 discount bigint NOT NULL CHECK(discount>=0), PRIMARY KEY(shop,id), FOREIGN KEY(shop,subject) REFERENCES members);
CREATE TABLE ticket_lines(
 shop uuid, ticket uuid, product uuid, position integer NOT NULL, quantity integer NOT NULL CHECK(quantity>0),
 PRIMARY KEY(shop,ticket,product), FOREIGN KEY(shop,ticket) REFERENCES tickets ON DELETE CASCADE,
 FOREIGN KEY(shop,product) REFERENCES products);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['movements','cash_entries','expenses','suppliers','purchases','deliveries','tickets','ticket_lines'] LOOP
  EXECUTE format('ALTER TABLE dui.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE dui.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant ON dui.%I TO dui_runtime USING (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid) WITH CHECK (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid)',t);
  EXECUTE format('GRANT SELECT,INSERT ON dui.%I TO dui_runtime',t);
 END LOOP;
END $$;
GRANT SELECT ON audit TO dui_runtime;
GRANT UPDATE(name,zone,tax_bps,qr,manual_rate) ON shops TO dui_runtime;
GRANT INSERT ON products,shifts TO dui_runtime;
GRANT UPDATE(sku,name,price,cost,active,category,variant,image,reorder) ON products TO dui_runtime;
GRANT UPDATE(closed,closed_by,counted) ON shifts TO dui_runtime;
GRANT DELETE ON tickets TO dui_runtime;
INSERT INTO migrations(version) VALUES(2);
COMMIT;
