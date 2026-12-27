-- Run with the isolated restore administrator after invalidating restored sessions.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM dui.sessions) THEN RAISE EXCEPTION 'Restored sessions still active'; END IF;
 IF (SELECT count(*) FROM pg_class WHERE relnamespace='dui'::regnamespace AND relrowsecurity AND relforcerowsecurity)<>
   (CASE WHEN EXISTS(SELECT 1 FROM dui.migrations WHERE version=3) THEN 20 ELSE 18 END)
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('dui_runtime','dui_identity','dui_operator') AND (rolsuper OR rolbypassrls OR rolcanlogin))
 THEN RAISE EXCEPTION 'Check restored row security'; END IF;
 IF EXISTS(
   SELECT 1 FROM dui.events e LEFT JOIN dui.lines l ON (l.shop,l.event_id)=(e.shop,e.id)
   GROUP BY e.shop,e.id HAVING count(l.event_id)=0 OR sum(l.price*l.quantity)<>e.subtotal
 ) THEN RAISE EXCEPTION 'Receipt line mismatch'; END IF;
 IF EXISTS(
   SELECT 1 FROM dui.events r JOIN dui.lines l ON (r.shop,r.id)=(l.shop,l.event_id)
   LEFT JOIN dui.lines orig ON (orig.shop,orig.event_id,orig.product)=(r.shop,r.original,l.product)
   WHERE r.kind='refund' GROUP BY r.shop,r.original,l.product,orig.quantity
   HAVING orig.quantity IS NULL OR sum(l.quantity)>orig.quantity
 ) THEN RAISE EXCEPTION 'Refund mismatch'; END IF;
 IF EXISTS(
   SELECT 1 FROM dui.events e LEFT JOIN dui.requests r ON (e.shop,e.id)=(r.shop,r.event_id)
   LEFT JOIN dui.audit a ON (e.shop,e.id)=(a.shop,a.event_id)
   WHERE r.request_id IS NULL OR a.id IS NULL
 ) THEN RAISE EXCEPTION 'Missing transaction evidence'; END IF;
END $$;
