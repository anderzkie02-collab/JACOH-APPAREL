# JACOH Apparel sample data

Run in order against the JACOH Apparel database only:
1. Apply the additive migration in database/migrations/20261212060000_jacoh_apparel_olap_seed_log.sql.
2. Run database/seeds/seed_jacoh_apparel_2023_2025.sql.
3. Run database/seeds/refresh_seed_olap_insert_only.sql.

The seed script checks the Apparel store setting, existing seed log, sample customer email and SEED order IDs, then inserts in a single transaction. It inserts 400, 475 and 525 transactions for 2023–2025. Existing 2026 records are retained. No inventory changes are made.

Every inserted row is logged in olap_seed_log. To remove sample data only, run database/seeds/rollback_jacoh_apparel_seed.sql. The rollback removes OLAP facts first, then dependent order/sale records and logged dimensions/customers. Do not manually delete rows from this log before rollback.
