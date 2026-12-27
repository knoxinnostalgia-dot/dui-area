BEGIN;
SET LOCAL search_path=dui,pg_catalog;
CREATE ROLE dui_operator NOLOGIN NOBYPASSRLS;
CREATE ROLE dui_identity NOLOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA dui TO dui_operator,dui_identity;
CREATE TABLE invitations(
 shop uuid NOT NULL REFERENCES shops, subject text NOT NULL, digest text NOT NULL,
 access text NOT NULL CHECK(access IN ('owner','manager','cashier')),
 expires timestamptz NOT NULL, PRIMARY KEY(shop,subject), UNIQUE(shop,digest)
);
CREATE TABLE lifecycle(
 shop uuid NOT NULL REFERENCES shops, id uuid NOT NULL, actor text NOT NULL DEFAULT session_user,
 action text NOT NULL, subject text, created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(shop,id)
);
-- Issuer-wide, single-use receipts. Only a digest and expiration are retained.
CREATE TABLE assertion_uses(digest text PRIMARY KEY,expires timestamptz NOT NULL);
CREATE INDEX prune_assertions ON assertion_uses(expires);
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE lifecycle FORCE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['shops','members','invitations','lifecycle','sessions'] LOOP
   EXECUTE format('CREATE POLICY management ON dui.%I TO dui_operator,dui_identity
     USING (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid)
     WITH CHECK (shop=nullif(current_setting(''dui.shop'',true),'''')::uuid)',t);
 END LOOP;
END $$;
GRANT SELECT(shop,enabled,plan),UPDATE(enabled) ON shops TO dui_operator;
GRANT INSERT(shop,name,enabled,plan,zone) ON shops TO dui_operator;
GRANT SELECT(shop,enabled,plan) ON shops TO dui_identity;
GRANT INSERT,SELECT,DELETE ON invitations TO dui_operator;
GRANT SELECT,DELETE ON invitations TO dui_identity;
GRANT INSERT ON assertion_uses TO dui_identity;
GRANT SELECT ON members TO dui_operator,dui_identity;
GRANT INSERT(shop,subject,access,enabled),UPDATE(enabled,generation) ON members TO dui_identity;
GRANT UPDATE(enabled,generation) ON members TO dui_operator;
GRANT SELECT(shop),DELETE ON sessions TO dui_operator;
GRANT INSERT(shop,id,action,subject) ON lifecycle TO dui_operator,dui_identity;
INSERT INTO migrations(version) VALUES(3);
COMMIT;
