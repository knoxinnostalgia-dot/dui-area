# PostgreSQL release gate

See [the hosted boundary](../RELEASE.md) for the optional third migration, operator roles and isolated identity tests. The regular local pilot continues to use migrations 001 and 002.

The same browser UI runs against exactly one backend. The SQLite pilot on 8787 remains independent. The disposable PostgreSQL workspace on 8790 uses the same HTTP shell and command handler. It never opens the SQLite file and does not fall back to browser storage. Use synthetic records only. No public deployment or external identity provider is configured.

## Try the authenticated workspace

After npm ci, run `npm.cmd run pilot:pg` for an in-memory PGlite shop. Open http://127.0.0.1:8790/ and sign in to Workshop or Harbor as lead using that shop's freshly generated password printed only in your local terminal. Keep the terminal private. In Settings create a cashier and manager. Add a product, open Main in Operations and complete a sale. Use another browser profile and a different till for simultaneous users. Use the same till for a manager refund from that drawer. Stop with Ctrl+C. Restart creates new shops.

On Windows x64 install the optional binary below and use `node postgres/windows.cjs --pilot` for the native PostgreSQL equivalent instead. The runner generates a unique cluster and database password on every launch. Keep port 55439 free. Verify the runner reports shutdown. If interrupted, use pg_ctl status and stop with the specific temporary data directory printed by the runner. Never use an existing database. The fixture bootstrap and local role grants in local.cjs are intentionally restricted to disposable databases. Never grant the public app these administrative capabilities.

## Repeatable tests

Use Node 24. From the repository root run the following in a clean test workspace.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run test:pg
# Optional native PostgreSQL 17 test on Windows x64. Keep port 55439 free.
npm.cmd install --no-save --ignore-scripts --no-fund --no-audit @embedded-postgres/windows-x64@17.12.0-beta.19
node postgres/windows.cjs
# Chrome installed. The browser tests start isolated previews automatically.
npm.cmd run smoke:pg
node postgres/windows.cjs --browser
```

The first database suite uses disposable PGlite. The Windows runner initializes a private loopback cluster using a random temporary password. It stops the server, copies the offline cluster and verifies a separate restored instance. The printed temporary directories contain synthetic data and can be discarded after shutdown. The GitHub workflow runs equivalent native transaction checks and a logical dump/restore drill with PostgreSQL 17 in an isolated container. Its native test flag is reserved for these fixtures. Never point tests at a shared database.

## What is implemented

- Apply 001.sql and then 002.sql once in an empty isolated database and cluster with administrative permission to create the non-login runtime role. The migration is transactional. Record subsequent changes as separate versioned migrations. Roll back through a verified pre-migration copy. Never run the initial DDL against existing shops.
- Use service(postgres(pool), verify) from service.cjs in trusted server code only. The pg pool login needs membership in dui_runtime with SET ROLE, no ownership, no superuser, no BYPASSRLS and no extra schema privileges. The test admin seeds disposable records separately. Each business transaction switches to the runtime role, sets the transaction-local shop scope, checks shop enablement and serializes on that shop. RLS protects against accidental missing filters. Anyone with SQL control of the application connection can set tenant context. Never expose the role or arbitrary SQL to clients.
- verify must authenticate a provider proof, enforce issuer, signature, audience, expiry and replay policy, and return a stable issuer-qualified subject. Tests use a private fixture verifier. signIn(shop, proof, till) requires enabled membership and returns an opaque secret. Keep it in an HttpOnly Secure SameSite cookie under HTTPS. execute(shop, secret, command) rechecks expiry, access and generation. Increment membership generation on deactivation or credential changes and revoke sessions on shop suspension. Logout deletes the session. Schedule removal of expired sessions and stale limit buckets. Limit attempts upstream before proof verification.
- commands.cjs applies the same authenticated operations in both modes. records.cjs reconstructs the authorized shop from typed rows and persists changes under the shop lock. Supported actions include owner settings, catalog import, editing and archiving, stock movements, holds and notes, shift opening, cash entries and close, purchases and receiving, expenses, checkout and refunds. Reports and Ask Dui use authorized shop records. Local credential changes, employee removal and suspension invalidate sessions. The local control plane exposes initialize and suspend only to the fixture harness. Each retail mutation needs the current numeric revision and a fresh UUID requestId. Retry the same payload unchanged. Sales and refunds return an event ID, revision and result. Tenders record external payment only. Quantities are integers. Money uses hundredths of a kyat and tax uses basis points. Daily reporting dates use the configured shop zone. Lines preserve historical price and nullable cost. One transaction commits stock, receipt, lines, request record and audit. Concurrent changes require a fresh review. One writer per shop is a deliberate throughput limit.
- The browser supports owner review exports only. postgres/rehearse.cjs previews the built-in synthetic catalog and verifies a transactional rollback after import. It cannot import customer backups. The native restore drill uses an offline cluster copy. A supported production importer, durable onboarding and admin workflows, provider verification, identity provisioning, entitlements and payment integration remain open.
- The pilot hydrates all shop records in the trusted process before role projection. Replace this with scoped pagination and aggregates before scaling. Sessions are checked against live memberships. Limit login attempts at the edge before verification. The local login verifier, fixture role grants and bootstrap account are unsuitable for production.

## Recovery and launch criteria

1. Isolate the destination. Take encrypted backups with point-in-time recovery. Record checksums and a protected independent manifest per shop with row counts, stock by SKU, monetary totals, outstanding shifts, roles and last audit ID. Define recovery time and loss targets with the operator.
2. Restore a dump with pg_restore --exit-on-error into a clean private target with roles recreated separately. Revoke all restored sessions before allowing traffic. Run postgres/verify.sql as an isolated recovery administrator with all-tenant visibility. Compare every tenant to the manifest and sample receipts, partial returns, drawer balances and cost history. Re-run role and isolation checks on a disposable staging fixture. Never replace live records during a drill.
3. Require verified TLS to managed PostgreSQL, separate migration credentials, secret management and rotation, identity and recovery integration, full workflow parity, approved data mapping and explicit customer opt-in. Require HTTPS and origin checks, managed edge throttling and DDoS controls, monitoring and alerts, restore drills, load tests, retention and payment reconciliation. See SECURITY.md. Public deployment stays disabled until independently reviewed.
