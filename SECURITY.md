# Dui security boundaries

## Local use

Dui stores editable records in this browser. Anyone with access to the profile can read, change or erase them. Demo and store use separate keys. Cashier names are labels. There is no authentication, authoritative ledger, SQL database or server-side protection. This MVP is unsuitable as the sole record for a production business. No control guarantees immunity.

Use a dedicated device profile with screen lock and disk encryption. Keep backups private and encrypted outside the browser. CSV exports and JSON backups contain readable business and customer data. Test restoration with a separate profile. Import only trusted backups. The 16 MiB limit and consistency checks cannot establish authenticity. Preserve original files before migrating older data.

QR labels expose the SKU and linked labels also include a product ID. Use a plain public HTTPS path without credentials, query parameters or fragments. Never put secrets in URLs, notes or SKUs. Scanning looks up the local catalog. Review the cart before payment. Exchange-rate refresh contacts open.er-api.com and exposes normal network metadata. Ask Dui runs locally.

## Required before production rollout

- Authenticate each employee. Separate cashier and manager permissions for refunds, adjustments, exports, restores and cost visibility. Enforce store membership and record access on the server for every request. Default to denial.
- Serve only over HTTPS. Use expiring, rotating server sessions with Secure, HttpOnly and SameSite cookies, CSRF protections and revocation. Set CSP via HTTP including frame-ancestors 'none', plus HSTS after HTTPS verification, nosniff, no-referrer and a camera permission limited to the app origin. The current HTML CSP permits inline styles for positioning and print layouts.
- Validate input on the server. Derive prices, stock, discounts, tax and costs from trusted records. Use parameterized queries, least-privileged database access, idempotent writes and atomic inventory and sales ledger transactions. Record reversals and keep access-controlled audit logs of actor, store, timestamp and change.
- Encrypt stored records and backups with managed keys. Define retention, monitor failures and rehearse recovery. Use a payment provider and retain only essential references and amounts. Never collect card numbers, PINs or security codes here.
- Configure managed edge DDoS protection and a WAF, restrict origin access, cap request sizes and apply account, store and IP rate limits. Monitor errors, traffic and cost with an incident response plan.
- Keep secrets outside the client and repository. Any optional AI service needs an authenticated server proxy, store authorization, redaction, validated output, quotas and hard budget limits.

See [OWASP REST security](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html), [OWASP database query guidance](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html) and [an example managed DDoS service](https://aws.amazon.com/shield/).

## Single-service SaaS rollout

The earlier local-storage warning applies to the static register. The Node 24 server for the shared UI is loopback only. See [operating guide](OPERATIONS.md) for setup, account boundaries and recovery. Pilot controls include password hashing with scrypt and independent salts, session rotation and expiry, strict same-origin JSON writes, HttpOnly SameSite cookies, tenant membership and entitlement checks, bound SQL parameters, serialized writes, revision conflicts and transaction-bound audit records. SQLite persists session digests and fixed-minute budgets across restarts. Limits are 180 requests per account, 12 login attempts per store and login, 60 login attempts per source and 600 API calls per source. These local safeguards do not replace edge protection. The local database contains plaintext business records. The offline browser register does not inherit server permissions.

### Release blockers and deployment sequence

The optional [hosted boundary](RELEASE.md) implements a tested access-token exchange and invitation lifecycle. Public launch remains disabled.

1. Deploy one app and API for all businesses behind managed HTTPS, with private origin access, CDN/WAF DDoS mitigation, request limits by route, identity, tenant and IP, and centralized session storage. Use an isolated authenticated control plane for tenant creation, plan changes and suspension. Replace local password handoff with short-lived single-use owner invitations, MFA, verified recovery, secret rotation and employee lifecycle controls. Require Secure cookies, CSRF checks, idle and absolute timeouts, logout revocation, strict allowed origins and explicit trusted proxy configuration.
2. Provision a private managed relational database and managed encryption keys. Complete the remaining PostgreSQL workflows described in [the database release gate](postgres/README.md). SQLite v3 splits tenant entities and child rows but retains JSON record bodies. Convert money to typed minor units, instants to timestamptz and inventory to guarded integer columns. Lock affected rows in deterministic order. Commit receipt, stock, audit and unique request outcome together. Preserve actor and till scope on retries. Use paginated authorized reads and SQL aggregates in place of loading a whole shop. Require tenant-qualified unique and foreign keys, row-level policies, least-privilege application credentials, a separate migration role and a platform role limited to entitlements. No admin impersonation by default. Authorize each operation using verified memberships. Do not trust a client store selector.
3. Use versioned migrations in staging with snapshot rollback and reconciled counts, sales, cost and inventory before cutover. Use database transactions, idempotency keys, guarded stock updates and retry-safe payment references. The pilot limits serialized store size, serializes writers and stores expiring session digests in SQLite. Its request ledger deduplicates local transactions only. A real payment processor requires separate reconciliation and verified callbacks. Define retention for stored responses and audit records. Never put the SQLite file on ephemeral function storage. A static host alone is insufficient.
4. Prepare encrypted automated backups, point-in-time recovery and off-account copies. For the pilot, stop the server and copy the private database directory on an encrypted device before schema upgrades. Restore to an isolated account first and verify sign-in, tenant counts, sample receipts and reconciliation. Define retention and deletion including recovery copies. Verify backups independently of export checksums. Those checksums prevent accidental mismatches and cannot prove the origin of an editable file.
5. Monitor successful and rejected writes, cross-store authorization failures, auth throttling, order conflicts, missing stock, server errors, latency and backup freshness. Exclude credentials, session values, customer notes and raw backup bodies from logs. Send redacted alerts to an on-call responder. Rehearse suspension, incident containment and database restoration. Test concurrent tills under expected shop load and establish recovery and availability targets before enabling customers.
6. Confirm the hosting provider, region, domain, data-processing terms, database, identity provider, monitoring and backup retention. Define plan limits, trial expiry and signed billing events before enabling payments. Obtain separate approval for provisioning infrastructure, migration, rollout or real customer onboarding. No provider account, billing or public hosting is configured by this project.

## Local defensive review

Severity estimates describe potential impact. No incident or exploitation was established.

- **Medium — session binding.** SQLite accepted a missing session tag alongside a valid cookie. Require the current tag and matching shop for authenticated commands to prevent stale tabs acting under a different login. See tests/server.test.cjs.
- **Medium — staff attribution.** Reassigning a removed SQLite login could associate past drawer and ticket records with another person. Reserve removed logins within the shop, including removals recorded in the audit log. Review any earlier reuse manually. Existing records are unchanged.
- **Low — request validation and identity configuration.** Both HTTP paths reject malformed command objects, nonfinite numbers and excessive payloads. The gateway rejects duplicate key IDs and private or encryption keys. See tests/boundary.test.cjs and postgres/release.test.cjs for input, configuration and fixture token expiry checks.
- **Low — shared screens.** Clear authenticated views and printable receipt content on page exit. Use device locking and sign out between employees.

Run the application, PostgreSQL and release suites with synthetic shops. These are regression checks. Require a fresh dependency advisory scan, independent staging penetration test, provider identity and revocation checks, edge rate limits and DDoS protection, and payment reconciliation before public use.
