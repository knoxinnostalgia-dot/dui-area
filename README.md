# Dui POS

A bilingual, single-register MVP for small shops. Serve this directory over HTTPS or on localhost. There is no build step. For local development, run `python3 -m http.server 8000` and open `http://localhost:8000`.

## Getting started

A fresh browser opens **Demo store** with a sample cart and catalog. Use the store menu to open **My store**, enter the store name and cashier, and check the tax rate. A new real store starts at zero tax. Set the rate that applies to your sales. Add products in **Inventory**. Each variant should have its own unique SKU.

Existing data under `field-form-pos-v1` is read on the same browser profile and origin. Switching sites, ports or devices does not transfer records. The demo uses a separate storage key.

## Operating the register

- Press `/` to search, then enter a SKU and press Enter. Camera scanning needs a supported browser and a secure context. Use typed SKUs or a keyboard scanner as a fallback.
- Holding a cart does not reserve stock. Resuming uses current catalog prices. Discounts apply before tax. Amounts are rounded to hundredths of a kyat.
- Collect payments separately. Card, mobile wallet and other methods only record the transaction. Full refunds update the order and restock known products. Return money separately.
- Reports count gross orders, units and payments by sale date. Refunds are booked on their refund date. The sales less refunds figure includes tax. Dates follow the register device.
- QR labels encode the configured address and product identifiers. A scanned SKU must already exist in the local catalog. Conversion to CNY is indicative and optional.

## Data and limits

Use a single register tab. Local storage has a browser-specific quota and no central database, user permissions or cross-device synchronization. Clear browser data only after saving a backup. Protect both browser access and backup files because they contain sales and customer information. Use **Settings → Back up** and restore only your own trusted JSON files. Restoring replaces that store's local data. CSV exports are for reporting.

## Verification

Run `node --test tests/*.cjs` using Node 22 or later. The tests use no third-party dependencies. The catalog illustration is a generated set of sample products. Font, icon and QR code credits are in `assets/credits.txt`.
