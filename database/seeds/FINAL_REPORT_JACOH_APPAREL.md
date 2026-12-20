# Final Report - JACOH Apparel Seed Data
Petsa: 12 Disyembre 2026

## Saklaw at sistema
- Stack: Node.js application na gumagamit ng Supabase PostgreSQL.
- Store setting: JACOH Apparel (store_settings id 1). Iisang Apparel store ang nasa database; walang tenant/organization_id column.
- Walang Supabase development branch na nakita, kaya ang project database ang ginamit. Hindi ginalaw ang JACOH STEP o JACOH HAIR.
- Ang aktuwal na 23 orders noong 2026 ay iniwan. Walang sample order na idinagdag sa 2026.

## Naipasok
- 2023: 400 (220 walk-in, 180 online)
- 2024: 475 (261 walk-in, 214 online)
- 2025: 525 (289 walk-in, 236 online)
- Kabuuan: 1,400 bagong sale/order (770 walk-in, 630 online), 60 customer na may SEED tag, tig-isang existing catalog item bawat transaction, quantity 1–2.
- Ang sample data ay gumagamit lamang ng umiiral na dalawang produkto at active na variant. Walang bagong produkto o category, at walang stock adjustment.
- Saklaw ng petsa: 2 Enero 2023 hanggang 31 Disyembre 2025. May order sa bawat quarter ng bawat seeded year. Ang OLAP fact view ay may 2023–2026; 2026 ay may umiiral na Q4 data lamang.
- Naitala ang 1,400 transaksyon sa umiiral na report view. Completed revenue ayon sa report definitions: 2023 ₱448,086; 2024 ₱515,166; 2025 ₱580,372; 2026 ₱5,154 (umiiral na datos).
- Hindi tinawag ang app API, payment gateway, email, SMS o activity logging; hindi nagbago ang inventory. Stock bago at pagkatapos: 85 units sa product totals at 85 sa variant totals.

## Buwanang bilang kada taon
Bawat hanay ay Jan–Dec; magkahiwalay ang online at walk-in.

| Taon / channel | Jan | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct | Nov | Dec |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2023 Online | 14 | 11 | 20 | 9 | 16 | 8 | 13 | 15 | 20 | 12 | 27 | 15 |
| 2023 Walk-in | 16 | 13 | 16 | 27 | 22 | 15 | 20 | 21 | 14 | 15 | 21 | 20 |
| 2024 Online | 15 | 13 | 13 | 20 | 16 | 19 | 24 | 23 | 16 | 22 | 12 | 21 |
| 2024 Walk-in | 16 | 19 | 24 | 14 | 25 | 29 | 15 | 14 | 27 | 24 | 32 | 22 |
| 2025 Online | 9 | 13 | 27 | 17 | 25 | 21 | 23 | 29 | 12 | 17 | 22 | 21 |
| 2025 Walk-in | 18 | 10 | 29 | 24 | 31 | 25 | 28 | 22 | 20 | 21 | 32 | 29 |

## Status at payment
- Walk-in sales: 770 completed.
- Online: 420 completed; 112 cancelled with PayMongo payment expired (walang nakolektang bayad); 98 cancelled na COD.
- Walang refund table o refund process sa schema. Kaya walang pekeng refund records na ginawa. Ang 112 expired payments ay cancelled, hindi refund.
- Existing order status at payment constraints ay nasunod.

## OLAP at validation
- Naipasok ang bagong date dimension rows at 518 online fact rows; 402 date rows at 1 product dimension row ang naidagdag. May existing seller dimensions na kaya hindi dinagdagan.
- Na-verify ang eksaktong yearly totals, monthly/channel counts, quarterly coverage, report revenue, real 2026 order count at hindi nabagong inventory.
- Pre-seed baseline: 23 orders, 23 order items, 6 customers, 2 products, 6 variants, product stock total 85, variant stock total 85.
- Hindi nagbago ang existing rows. Lahat ng bagong row ay may entry sa olap_seed_log.

## Mga palagay at hindi naisama
- Dahil may 23 totoong 2026 Apparel orders na, sinunod ang PDF note na alisin ang 2026 seed at nag-seed lamang ng 2023–2025.
- Ang refund feature ay wala sa database; iniwan ang mga online cancellation na expired o COD ayon sa tunay na payment/status constraints.
- Dalawang produkto lamang ang kasalukuyang catalog, kaya limitado ang product mix. Ang Straight Raised Hoodie ay may cost price ₱0 sa kasalukuyang catalog; hindi ito binago kaya ang gross-profit report para sa hoodie ay nakabatay sa umiiral na zero cost.
- Walang full pg_dump/backup export tool sa nakakonektang Supabase tools. Bilang proteksyon, may baseline counts at rollback SQL na nagtatanggal lamang ng mga row na naka-log. Huwag patakbuhin ang rollback maliban kung talagang aalisin ang sample data.

## Files at paggamit
1. I-migrate ang `database/migrations/20261212060000_jacoh_apparel_olap_seed_log.sql`.
2. Ang seed ay nasa `database/seeds/seed_jacoh_apparel_2023_2025.sql`.
3. Ipasok ang OLAP rows gamit ang `database/seeds/refresh_seed_olap_insert_only.sql`.
4. Para mag-rollback: patakbuhin ang `database/seeds/rollback_jacoh_apparel_seed.sql` sa iisang transaction.
