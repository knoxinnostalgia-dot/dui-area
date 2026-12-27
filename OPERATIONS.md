# Dui operating guide

## Choose a mode

For a disposable PostgreSQL workspace see [PostgreSQL setup](postgres/README.md). Use its temporary accounts on port 8790. The SQLite backup replacement procedure below does not apply to PostgreSQL.

The same app serves authenticated shops on http://127.0.0.1:8787/ and the independent browser-only register on http://127.0.0.1:8765/. A change in one never automatically updates the other. Never use both for the same live stock. Use test records only. Keep the existing browser profile and origin to retain access to earlier records.

### Browser register

From the checkout, run `python -m http.server 8765 --bind 127.0.0.1` only if the preview is stopped. This development server exposes the directory on loopback. Never publish the checkout, backups, personal data, development server or database. The loaded register computes locally. Reload needs its static files. Exchange rates require a connection. Local data is editable and has no authorization boundary.

1. Select Demo store. Open Operations and start a shift with the counted opening cash. Opening is optional here for compatibility. Earlier transactions are never retroactively assigned. Keep one register tab and one active shift. Use separate close/open events for cashier changes.
2. Register accepts / to search, SKU plus Enter and F2 for payment when outside a field. Verify the product, quantity and total. Hold does not reserve inventory. Complete only after payment. Use the receipt to print.
3. Open Orders and select Receipt then Refund. Quantities default to the entire remaining balance. Set non-returned lines to zero. Check the live refund, issue payment separately using the original method and record the return once. Returned units go back to stock. Use a separate stock adjustment for unsellable goods. Receipts show refund events. Discounts and tax use cumulative allocations in hundredths of a kyat. Full historical refunds retain their original dates.
4. In Operations, record drawer deposits and withdrawals with a reason. Enter an expense once in the expense book. If paid from the drawer also record cash out. Moving cash alone does not reduce profit. Close with a blind physical count and review the printable difference, counted less expected. Expected cash is opening plus cash sales and deposits less cash refunds and withdrawals. Card and wallet payments stay outside this figure.
5. Inventory → Purchasing creates suppliers and single-product orders. Receive in parts up to the outstanding units. Receipt sets the current unit cost to that order's price. This is a latest-receipt costing convention. It does not reprice prior sales or implement FIFO. Stock history records sales, receipts, adjustments and returns. Reorder suggestions target one above the configured threshold less on-hand and pending units.
6. Inventory → Catalog tools exports reporting CSV or a JSON template. JSON appends new products only, up to 1,000 rows and 1 MiB. IDs are generated locally. It omits photos, archive history and sales. Use Settings → Back up for a complete local snapshot.

```json
[{"name":"Linen shirt","sku":"L-01","category":"Tops","price":24000,"stock":12,"unitCost":12000,"reorder":3}]
```

Overview shows today and the last seven device-local days. Stock trends cover recorded movements only. Older records may omit movements. Reports exclude tax from revenue, subtract discounts and recognize returns on their own dates. Refund payouts include tax. Units and rankings are before returns. Cost of goods sold reverses the original cost on returns. Estimates depend on expense completeness and exclude unrecorded liabilities. Ask Dui supports curated English questions and translated shortcuts. Try “COGS this month”, “Sales trend”, “Shift summary today” and “Compare expenses this week vs last week”. A shift is grouped by opening date. Some new text remains English.

## Authenticated pilot on Windows

Requirements are Node 24 with built-in SQLite, PowerShell 7 and a private OS account. The pilot uses a single database under `%USERPROFILE%\.dui-local\dui.sqlite`. Protect this directory with private ACLs and device encryption. Never bind this HTTP prototype to a LAN. No accounts exist initially. Use unique credentials of 12–128 characters, IDs of 1–48 ASCII letters, digits, dot, underscore or hyphen. The following commands are examples for a new test store. Secrets are prompted privately, held temporarily in this shell's environment and inherited by child processes. Close unrelated tools first.

```powershell
Set-Location -LiteralPath (Join-Path $HOME 'Downloads\dui-area')
$env:DUI_PLATFORM_PASSWORD = Read-Host 'Platform password' -MaskInput
try {
  node server.cjs platform-init operator
  $env:DUI_INITIAL_PASSWORD = Read-Host 'Unique initial shop password' -MaskInput
  node server.cjs provision operator sample-shop shopowner
  node server.cjs list operator
} finally {
  Remove-Item Env:DUI_INITIAL_PASSWORD,Env:DUI_PLATFORM_PASSWORD -ErrorAction SilentlyContinue
}
node server.cjs
```

Initialize the platform once. On subsequent stores omit platform-init and change the store and owner IDs. Stop with Ctrl+C. Run `node server.cjs` again without environment secrets to reopen. Sign in at http://127.0.0.1:8787/ with store ID, shop login and password. Have the owner change their initial password privately before entering any records. Password changes and employee removals sign out the entire store. Create separate manager and cashier logins. No shared default password exists.

The operator can run these commands after setting DUI_PLATFORM_PASSWORD again, then clear it. List returns only tenant ID, entitlement and status. Management events are recorded separately. No operator command reads business records. An OS administrator with the SQLite file has broader powers. Provisioning still relies on trusted handoff of initial passwords. Use a managed invitation service before launch.

```powershell
node server.cjs plan operator sample-shop retail
node server.cjs suspend operator sample-shop
node server.cjs resume operator sample-shop
```

Pilot allows five users and retail allows fifty including the owner. These are local seat limits without billing. Entitlement changes invalidate earlier sessions. Accounts are store-scoped. There is no public registration or join-by-store-ID.

- Sign in with a consistent till ID per drawer (default Main). Each till has one open shift. Close and count it before changing cashiers. Managers can reconcile or issue refunds at the selected open till. Cashiers can access their own shift, current selling prices, available items and their own held orders on this till. Enter customer details, notes and discounts before holding or taking payment. Drafts exist only in memory until saved. Card and wallet entries record payments taken separately.
- Managers and owners have full order history, returns, product editing, stock, purchasing, expenses, overview, reports and Ask Dui. Reports use the shop time zone, initially Asia/Yangon for new stores. Owners configure the time zone, manage accounts and control backups in Settings. Reports and offline question matching calculate from the authorized workspace as last fetched. Refresh for other tills' activity.
- A revision conflict requires reviewing the updated prices, stock and order before resubmission. After a lost response use **Retry same request** in the same tab. It reuses the original transaction ID. Never take payment twice. After closing the tab or session expiry, have a manager check orders and audit first. No offline sales queue exists. Sessions expire after 15 minutes idle or 8 hours total. Restarting preserves unexpired sessions. Sign out explicitly before leaving the till. After database recovery invalidate all web_sessions before reopening.
- Before upgrading, stop the service and preserve an encrypted copy of the private database directory. Schema 3 separates business entities and line records by tenant, reads each migrated store back for comparison, then retires the original snapshot in one transaction. Invalid data rolls the conversion back. To reverse a completed upgrade restore the pre-upgrade directory with the matching code version in isolation. Reconcile any later activity before switching.

## Explicit migration and rollback

1. Test with disposable data. Close shifts and settle carts first. Download the original browser Settings backup from My store. Preserve the original file and origin. Demo backups are refused. There is no automatic transfer.
2. As the target owner download the current server backup and verify the file is saved. Select the incoming backup for preview. Review the shop name, counts, revision and digest. The server validates amounts, IDs, stock and refund replay. Tenant-tagged exports from other stores are rejected. Local backups lack authenticated provenance. Accept only files you control.
3. Type the exact destination store ID and confirm only after approval. The request must match the preview fingerprint, current revision and prior export checksum. A transaction saves the previous snapshot and audit entry, then replaces business records. Users, roles and entitlements remain separate. Check totals, recent orders, physical stock and cash before trading.
4. To roll back, download the recovery copy using the revision before the restore (the audit restore revision minus one). Download the current backup, preview the recovery file and repeat the confirmation workflow. Reconcile any intervening transactions manually. Recovery copies share the same database and do not replace off-device backups.

## Release checklist

Run `node --test tests/*.cjs` with loopback allowed. Run `node browser-smoke.cjs` with desktop Chrome installed. The test starts private loopback fixtures on temporary ports. CHROME_PATH overrides the executable. The smoke test uses a fresh temporary profile, a separate in-memory pilot, and writes PNG previews under Downloads. No real account is required.

- No failing tests, JavaScript syntax errors or Git whitespace errors. Check fresh schema creation, migration, backup validation, stale revision rejection and logout.
- Two simultaneous sales of the last unit must yield one success, one conflict, zero stock and one order. Suspended sessions and unauthorized tenant and role requests must fail.
- Reconcile 100,000 opening + 90,180 cash sale − 27,000 refund − 3,000 withdrawal = 160,180 Ks. Revenue is 58,500 Ks, COGS 29,200 Ks, gross profit 29,300 Ks and estimated operating profit 26,300 Ks with one 3,000 Ks expense.
- Inspect 1366 × 800 and 390 × 844 layouts. Check navigation, keyboard focus, large values, long Burmese names, product scan, checkout, purchases, returns and printed receipts with the actual shop hardware before launch.
- Block public release until the deployment controls in SECURITY.md are verified, full terminal parity and multi-register policies are agreed, and restore, monitoring, accessibility and load acceptance tests pass.
