BEGIN;
-- Delete only rows recorded by this seed run, in foreign-key order.
DELETE FROM public.olap_fact_sales f USING public.olap_seed_log l WHERE l.table_name='olap_fact_sales' AND f.order_item_id::text=l.row_id;
DELETE FROM public.order_items r USING public.olap_seed_log l WHERE l.table_name='order_items' AND r.id::text=l.row_id;
DELETE FROM public.order_receipt_details r USING public.olap_seed_log l WHERE l.table_name='order_receipt_details' AND r.order_id=l.row_id;
DELETE FROM public.orders r USING public.olap_seed_log l WHERE l.table_name='orders' AND r.id=l.row_id;
DELETE FROM public.walk_in_sale_items r USING public.olap_seed_log l WHERE l.table_name='walk_in_sale_items' AND r.id::text=l.row_id;
DELETE FROM public.walk_in_sales r USING public.olap_seed_log l WHERE l.table_name='walk_in_sales' AND r.id=l.row_id;
DELETE FROM public.customers r USING public.olap_seed_log l WHERE l.table_name='customers' AND r.id::text=l.row_id;
DELETE FROM public.olap_dim_date r USING public.olap_seed_log l WHERE l.table_name='olap_dim_date' AND r.date_key::text=l.row_id
  AND NOT EXISTS (SELECT 1 FROM public.olap_fact_sales f WHERE f.date_key=r.date_key);
DELETE FROM public.olap_dim_product r USING public.olap_seed_log l WHERE l.table_name='olap_dim_product' AND r.product_key::text=l.row_id
  AND NOT EXISTS (SELECT 1 FROM public.olap_fact_sales f WHERE f.product_key=r.product_key);
DELETE FROM public.olap_dim_seller r USING public.olap_seed_log l WHERE l.table_name='olap_dim_seller' AND r.seller_key::text=l.row_id
  AND NOT EXISTS (SELECT 1 FROM public.olap_fact_sales f WHERE f.seller_key=r.seller_key);
DELETE FROM public.olap_seed_log;
COMMIT;