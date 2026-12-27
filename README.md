# Dui POS

[Hosted release gate and local identity tests](RELEASE.md)

**Practice without touching a store** — In the checkout, run `node demo.cjs` with Node 24 and open http://127.0.0.1:8791/. No package installation or account is needed. The sample shop uses two weeks of synthetic sales. Reload to reset the practice session. Stop with Ctrl+C.

Press / to search and Enter to add a SKU. Switch between the photo grid and compact list with the list button next to the categories. F2 opens payment outside a text field. In Overview, choose Revenue or Stock change and select a day to compare it with the same weekday one week earlier.

Dui uses one retail interface. Start the authenticated Windows pilot with Node 24 using [the operating guide](OPERATIONS.md) and open http://127.0.0.1:8787/. Its store records live in SQLite. The static preview at port 8765 keeps earlier browser records and an isolated demo. No data is transferred automatically. Read [security boundaries](SECURITY.md) before testing. Keep both servers on loopback. There is no build step. For the same UI with disposable PostgreSQL shops, use Node 24, `npm.cmd ci --ignore-scripts` and `npm.cmd run pilot:pg`. Open http://127.0.0.1:8790/ using the temporary credentials printed in the terminal. The [PostgreSQL release gate](postgres/README.md) explains the separately tested database service, recovery drills and remaining integration work. For local development, run `python3 -m http.server 8765 --bind 127.0.0.1` and open `http://127.0.0.1:8765`.

## Getting started

A fresh browser opens **Demo store** with a sample cart and catalog. Use the store menu to open **My store**, enter the store name and cashier, and check the tax rate. A new real store starts at zero tax. Set the rate that applies to your sales. Add products in **Inventory**. Each variant should have its own unique SKU.

Existing data under `field-form-pos-v1` is read on the same browser profile and origin. Switching sites, ports or devices does not transfer records. The demo uses a separate storage key.

## Operating the register

- Press `/` to search, then enter a SKU and press Enter. Camera scanning needs a supported browser and a secure context. Use typed SKUs or a keyboard scanner as a fallback.
- Holding a cart does not reserve stock. Resuming uses current catalog prices. Discounts apply before tax. Amounts are rounded to hundredths of a kyat.
- Collect payments separately. Card, mobile wallet and other methods only record the transaction. Full refunds update the order and restock known products. Return money separately.
- Reports count gross orders, units and payments by sale date. Refunds are booked on their refund date. Revenue excludes tax, applies discounts and subtracts tax-exclusive refunds. The refunds figure includes tax. Dates follow the register device.
- QR labels encode the product SKU by default, with no ChatGPT account or login required. Optionally set a real public POS address under Settings to encode an independent website link and SKU. Localhost and ChatGPT preview addresses fall back to portable SKUs. A scanned SKU must already exist in the local catalog. Conversion to CNY is indicative and optional.

## Data and limits

Use a single register tab. Local storage has a browser-specific quota and no central database, user permissions or cross-device synchronization. Clear browser data only after saving a backup. Protect both browser access and backup files because they contain sales and customer information. Use **Settings → Back up** and restore only your own trusted JSON files. Restoring replaces that store's local data. CSV exports are for reporting.

## Verification

Run `node --test tests/*.cjs` using Node 24 or later. The tests use no third-party dependencies. The catalog illustration is a generated set of sample products. Font, icon and QR code credits are in `assets/credits.txt`.

## Reports and Ask Dui

Set optional unit cost in Inventory before checkout. Blank means unknown. An explicit zero is valid. Each new sale stores its own unit costs, independent of future catalog changes. A sale or refund with missing historical cost makes gross profit incomplete for that window. Gross profit is revenue less cost of goods sold, with both reversed on a full refund. Estimated operating profit subtracts recorded expenses only. It is withheld when the period has no expense entries or costs are incomplete. It is not audited net income.

Ask Dui uses local rules and the active store only. Enter an English question or choose a translated example. Try “How many units did we sell last month?”, “Compare gross profit this week vs last week” or “What is out of stock?”. The default reorder threshold is five units per product, excluding archived products. Best sellers rank units sold before returns. Periods use the device clock. Weeks start Monday. One week and one month mean the last 7 and 30 local days including today. This week and this month run through today. Previous calendar periods are complete. Check the dates on each comparison before comparing a partial period to a complete one.

No model, credentials or network requests are used for answers. A future optional model could interpret questions through an authenticated, rate-limited server with a secret manager and store-level access controls. Obtain opt-in and send only redacted questions, validate responses against allowed metrics and periods, and compute results locally. Keep customer details and transaction records off that service.

For cross-device QR links, configure your own independently hosted public HTTPS URL. Plain SKU labels work with a scanner and a matching local catalog. A link does not synchronize devices or create a shared database.
