# Ulat: OLAP Cube Explorer ng JACOH Apparel

## 1. Stack at saklaw

- **Systema:** JACOH Apparel online retail.
- **Backend:** Node.js 22, sariling HTTP server, at PostgreSQL client na `pg`.
- **Frontend:** plain JavaScript at CSS.
- **Database:** Supabase PostgreSQL.
- **Hosting:** Vercel. Ang code ay para lamang sa branch na `olap-integration`; hindi ito pinagsama sa `main` at hindi inilabas sa production.

Ang Explorer ay para sa Owner lang. Binabasa nito ang kasalukuyang Orders at Order Items; hindi ito nagsusulat o nagbabago ng transaction data.

## 2. Data range at taunang bilang

Sinuri ang database gamit ang oras sa Pilipinas. Nagsimula ang eligible order data noong **2023-01-01** at ang pinakahuling petsa ay **2026-12-12**. May data sa lahat ng apat na taon; walang nawawalang taon.

| Taon | Orders | Unang petsa | Huling petsa | Order value |
|---|---:|---|---|---:|
| 2023 | 120 | 2023-01-01 | 2023-12-31 | ₱10,361,511.00 |
| 2024 | 143 | 2024-01-05 | 2024-12-31 | ₱10,248,132.00 |
| 2025 | 157 | 2025-01-11 | 2025-12-31 | ₱15,067,104.00 |
| 2026 | 198 | 2026-01-02 | 2026-12-12 | ₱15,073,932.00 |
| **Kabuuan** | **618** | **2023-01-01** | **2026-12-12** | **₱50,750,679.00** |

May 16 quarter, 48 buwan, at 421 araw na may order. May 1,215 order line at 1,823 item na naibenta. Walang eligible order na kulang sa delivery city o customer name sa order receipt.

## 3. Mga file

**Idinagdag:**

- `src/olap-cube.js` — read-only ROLAP query service.
- `olap/olap.config.json` — mapping ng fact, measures, dimensions, limits, at fields na walang historical data.
- `database/olap/olap_setup.sql` — ligtas na SELECT para ikumpara ang cube value at Reports kada taon; may rollback note.
- `tests/olap-cube.test.js` — checks para sa whitelist, parameters, role access, date hierarchy, dice limit, at swap ng axes.
- `olap/FINAL_REPORT_TL.md` — ulat na ito.

**Binago:**

- `src/api.js` — Owner-only `GET /api/olap/cube` endpoint na may cache header.
- `public/portal.js` — idinagdag ang OLAP Cube Explorer sa kasalukuyang OLAP Analytics page; nanatili ang dating report.
- `public/portal.css` — estilo at responsive layout na sumusunod sa kasalukuyang portal.
- `tests/admin-access.test.js` at `tests/workspace-navigation.test.js` — in-update ang test doubles para kilalanin ang bagong module at state.

## 4. Fact, measures, dimensions, at hierarchy

**Fact:** isang eligible online order line. Mula ito sa `orders` at `order_items`; dagdag na detalye ang kinukuha sa `products`, `users`, `customers`, at `order_receipt_details`.

**Eligibility:** kapareho ng Owner Reports: `orders.status <> 'cancelled'` at `payment_status` ay `paid` o `due_on_delivery`.

**Measures:**

- Order value (PHP), transaksyon, item sold, at natatanging customer.
- Hinahati ang `orders.total` sa mga linya ayon sa halaga ng bawat item para manatiling tugma ang kabuuan sa Reports. Kung zero ang lahat ng line value, pantay ang hati. Kung walang line item, nananatili ang order sa isang placeholder fact row.

**Dimensions:**

- Oras: **Year → Quarter → Month → Day** gamit ang `orders.created_at`.
- Produkto: **Category → Product** gamit ang `products.category` at order item.
- Staff: user ng order item.
- Customer at City: customer/order receipt.
- Payment method, payment status, courier, order status, size, at color.

Ang date at lahat ng grouping ay kinukuwenta sa PostgreSQL. Hindi hardcoded ang mga taon o produkto.

## 5. Kasalukuyang OLAP at mga idinagdag

May OLAP summary na ang page: date filter, group-by, Live/Demo scope, totals, at CSV export. Pinalawak ito sa Explorer na may Pivot, swap rows/columns, Slice, multi-select Dice na may count at Select all, Drill-down, Roll-up na may breadcrumbs, KPI cards, pivot matrix na may grand totals/share/shading/pagination, time trend, breakdown, heatmap, refresh, reset, CSV export, loading at empty state.

## 6. Mga field na wala sa historical data

- **Channel:** walang channel column ang Orders fact; hindi ako nag-imbento ng `Online` value.
- **Brand:** walang hiwalay na brand column sa Products.
- **Province:** walang province snapshot sa order receipt; hindi ginamit ang kasalukuyang customer address para hulaan ang dating lokasyon.
- **Discount:** walang hiwalay na discount measure sa umiiral na Reports source.
- **Gross profit:** walang cost price na naitala sa oras ng order item; hindi maaasahan ang kasalukuyang product cost bilang historical cost.
- **Organization/tenant:** walang organization key ang core order at customer tables. Iisa ang store na kinakatawan ng kasalukuyang system, at Owner-only ang endpoint.

Ang mga ito ay nakatala bilang unavailable sa Explorer at config.

## 7. Mga desisyon at palagay

- Ginamit ang kaparehong eligible orders at kabuuan ng Owner Reports, kaya order total ang measure at hindi gross merchandise value.
- Ang order line amount ay prorated batay sa `unit_price × quantity` para ang product pivot ay mag-total sa `orders.total`.
- Ginamit ang `Asia/Manila` para sa Year/Quarter/Month/Day.
- Ang demo scope ay order ID na nagsisimula sa `JH-TEST-`; ang live scope ay lahat ng eligible order na hindi nagsisimula rito.
- Walang sample data, table, view, o index na ginawa sa database. Wala ring umiiral na process na binago.

## 8. Deployment at rollback

Nasa `olap-integration` branch ang pagbabago. Kung naka-enable ang Vercel Git integration, piliin ang JACOH project sa Vercel at buksan ang Preview deployment na tumutukoy sa branch/commit na ito. Subukan muna roon.

Para ilabas sa production, buksan ang GitHub PR mula `olap-integration` papuntang `main`, suriin ang preview at checks, saka i-merge kapag aprubado. Hindi ako nag-merge o nag-deploy sa production.

Kung ibabalik ang feature, i-revert ang OLAP commit sa feature branch o PR. Walang database object na kailangang tanggalin; no-op ang SQL rollback dahil SELECT lang ang ginawa. Kung na-release na ang deployment, gamitin ang Vercel rollback sa dating production deployment.

## 9. Pag-aayos ng config para sa ibang store

Sa `olap/olap.config.json`, i-update ang source query, timezone/date expression, test-order identifier, measures, dimension columns/hierarchies, at unavailable fields. Panatilihing parameterized ang mga value filter at whitelist lamang ang dimension/measure na pinapayagan. I-verify ang totals laban sa Reports bago i-deploy.

## 10. Paano patakbuhin at subukan

Mula sa root ng project:

```sh
node --check src/api.js
node --check src/olap-cube.js
node --check public/portal.js
node --test tests/*.test.js
```

Lahat ng **7 OLAP-focused tests** ay pumasa. Ang package.json ay walang `build` o `lint` script; kaya walang project build command na mapatakbo. Sa Preview, mag-login bilang Owner, buksan ang **OLAP Analytics**, at subukan ang Rows/Columns, swap, Slice, Dice/Select all, pag-click sa matrix/chart para mag-drill, Roll-up, reset, CSV, at date range hanggang Day.

Isinagawa ang read-only reconciliation sa live database. Pareho ang direktang `SUM(orders.total)` at cube order value sa bawat taon: `totals_match = true`. Walang database write, migration, o production data modification.

## 11. Mga puntong puwedeng ipaliwanag sa presentasyon

- **ROLAP:** PostgreSQL ang nag-aaggregate ng live rows gamit ang GROUP BY; hindi kinukuha ng browser ang raw orders para magkuwenta.
- **Star-schema style:** nasa gitna ang order-line fact; nakapaligid ang oras, produkto, staff, customer/city, payment, courier, status, size, at color dimensions.
- **Pivot:** pumili ng Rows, Columns, at Measure; gamitin ang “Swap Rows / Columns”.
- **Slice:** pumili ng isang value sa Slice controls.
- **Dice:** pumili ng maraming value sa Dice; badge ang bilang ng pinili.
- **Drill-down / Roll-up:** pindutin ang row, column, cell, o chart value; gamitin ang breadcrumb at “ROLL-UP” para bumalik sa mas mataas na level.

## Karagdagang security note

Sa naunang Supabase audit, may 46 public-schema table na nakalista bilang RLS-disabled/exposed. Hindi binago ng OLAP task ang mga policy na iyon. I-review ang listahan nang hiwalay at tiyaking may angkop na Row Level Security para sa mga table na inilalantad sa API. [Supabase RLS guide](https://supabase.com/docs/guides/database/postgres/row-level-security).
