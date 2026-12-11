# Saree Shop POS & Inventory

## Money and pricing

- Store and calculate every monetary value as an integer number of paise (100 paise = ₹1). Never use floating-point amounts.
- A wholesale purchase has a base rate and 5% wholesaler GST. Calculate GST in integer paise, rounding to the nearest paise with half-paise values rounded up.
- Add the per-piece overhead to each saree; its default is `2000` paise (₹20) for transport, covers, and Hyderabad travel.
- Calculate `minFloorPaise = baseRatePaise + gstPaise + overheadPaise` and `profitPaise = soldPaise - minFloorPaise`.
- Classify checkout margin using integer comparisons: RED when `soldPaise <= minFloorPaise`; YELLOW when profit is positive and `profitPaise * 100 <= minFloorPaise * 20`; otherwise GREEN.
- On the mobile checkout screen, never display wholesale cost, minimum floor, or exact margin percentages. Show only clean RED / YELLOW / GREEN status pills (with accessible text labels).
- The approved offline mobile cache may contain `minFloorPaise` solely for margin classification. Treat it as sensitive, never render it, and never send `baseRatePaise` to the phone.
- Use integer paise for invoice totals, payment splits, ledger amounts, purchase bills, and supplier balances. Validate positive ledger transaction amounts in application logic.

## Data model

- Use PostgreSQL and Prisma. Keep money columns as integer paise and maintain the schema's relations, uniqueness, defaults, and indexes.
- Wholesaler QR codes are not unique; wholesalers may reuse codes such as `A7456`. Identify items with the unique internal code as the fallback.
- Use invoice idempotency keys to prevent duplicate checkout submissions. A sticker-less quick sale may have no saree item relation and should have a manual label.
- Keep sale-item references unique per invoice rather than globally: a returned saree may be sold again on a later invoice, while a sticker-less item remains untracked.
- Customer Khata is an append-only ledger: DEBIT increases the customer's due and CREDIT records a payment that reduces it. Never rewrite historical entries.
- Record a new customer's opening due as a positive DEBIT ledger entry; editing customer details must not alter ledger history.
- Purchase returns apply base rate plus GST (never shop overhead) as `PURCHASE_RETURN` ledger credit, allocated oldest open supplier bills first. Do not change cash `paidPaise` for a return; subtract allocated returns when calculating bill balances and future FIFO payments.
- A returned sale item is restored to stock and refunded at its original sold price. Persist the return mode; a Khata refund also appends a CREDIT ledger entry. A void restores stock and reverses only Khata credit, must be blocked if any item was already returned, and does not automatically reverse original cash/UPI/bank tenders.
- Queue mobile checkouts locally only when the checkout request fails at the network layer. Retry with the same idempotency key, preserve queued payloads on server errors, and reserve queued sarees from local offline lookup.
- Use the Asia/Kolkata calendar day for daily sales and collection summaries.
- Stock purchase valuation is base rate plus GST; landed floor valuation includes per-piece overhead. Old stock is strictly older than 120 calendar days and is valued at the landed floor.
- Manual sticker-less invoice lines have no recorded cost or profit; exclude them from recorded net profit rather than estimating a cost.
- Seed the suppliers `Sandhya Silks` and `Sri Divya Sarees` with Hyderabad as their default city and a 90-day credit window.

## UI design system

- Use a minimal, high-craft startup aesthetic: Slate-50 page backgrounds, crisp white cards with subtle `border-slate-200`, and Inter or Geist typography.
- Render all rupee currency figures with tabular numbers (`tabular-nums`) for stable alignment.
- Keep separate `(mobile)` and `(admin)` route groups. The mobile experience is optimized for parents using Android phones: large touch targets, a bottom tab bar, and bilingual English + Telugu labels. The admin experience is optimized for laptop management.
- Preserve clear contrast, readable type, accessible labels, and responsive layouts. Keep checkout status colors consistent: RED for stop/below-cost, YELLOW for low margin, GREEN for good profit.
- Keep the mobile POS installable from Android Chrome with the root web app manifest and a scalable app icon.

## Implementation practices

- Follow the existing project structure and conventions. Prefer focused changes and reuse existing components and helpers.
- Do not expose secrets or database URLs. Keep wholesale pricing out of the visible mobile checkout UI.
- After schema changes, validate the Prisma schema and generate the client. Add migrations for schema changes and keep generated migration SQL consistent with the schema.
- Apply new migrations deliberately; do not run them against a live database without authorization. Offline queue entries are browser-local and must be cleared only after a successful idempotent server response.
- Run the smallest relevant lint, type-check, or test command after code changes.
