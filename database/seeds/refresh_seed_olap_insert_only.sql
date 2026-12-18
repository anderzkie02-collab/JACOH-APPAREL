-- Populate the existing OLAP dimensions and fact table for SEED- rows.
-- Insert-only: this script never updates existing dimension or fact rows.
WITH added AS (
 INSERT INTO public.olap_dim_product(source_product_id,product_name,category,current_price,active)
 SELECT p.id,p.name,p.category,p.price,p.active FROM public.products p
 WHERE NOT EXISTS(SELECT 1 FROM public.olap_dim_product d WHERE d.source_product_id=p.id)
 RETURNING product_key
)
INSERT INTO public.olap_seed_log(table_name,row_id) SELECT 'olap_dim_product',product_key::text FROM added;
WITH added AS (
 INSERT INTO public.olap_dim_seller(source_seller_id,seller_name,account_type,active)
 SELECT u.id,u.full_name,u.account_type,u.active FROM public.users u
 WHERE u.account_type IN ('owner','seller')
 AND NOT EXISTS(SELECT 1 FROM public.olap_dim_seller d WHERE d.source_seller_id=u.id)
 RETURNING seller_key
)
INSERT INTO public.olap_seed_log(table_name,row_id) SELECT 'olap_dim_seller',seller_key::text FROM added;
WITH needed AS (
 SELECT DISTINCT to_char(o.created_at,'YYYYMMDD')::int date_key,date(o.created_at) calendar_date
 FROM public.orders o WHERE o.id LIKE 'SEED-%'
), added AS (
 INSERT INTO public.olap_dim_date(date_key,calendar_date,calendar_year,calendar_quarter,month_number,month_name,day_number,weekday_number,weekday_name)
 SELECT n.date_key,n.calendar_date,extract(year from n.calendar_date)::int,extract(quarter from n.calendar_date)::int,
 extract(month from n.calendar_date)::int,trim(to_char(n.calendar_date,'FMMonth')),extract(day from n.calendar_date)::int,
 extract(dow from n.calendar_date)::int+1,trim(to_char(n.calendar_date,'FMDay'))
 FROM needed n WHERE NOT EXISTS(SELECT 1 FROM public.olap_dim_date d WHERE d.date_key=n.date_key)
 RETURNING date_key
)
INSERT INTO public.olap_seed_log(table_name,row_id) SELECT 'olap_dim_date',date_key::text FROM added;
WITH added AS (
 INSERT INTO public.olap_fact_sales(order_item_id,order_id,date_key,product_key,seller_key,order_status,payment_method,ordered_at,quantity,unit_price,line_value,source_updated_at)
 SELECT oi.id,o.id,d.date_key,p.product_key,s.seller_key,o.status,o.payment_method,o.created_at,oi.quantity,oi.unit_price,oi.unit_price*oi.quantity,o.updated_at
 FROM public.orders o JOIN public.order_items oi ON oi.order_id=o.id
 JOIN public.olap_dim_date d ON d.calendar_date=date(o.created_at)
 JOIN public.olap_dim_product p ON p.source_product_id=oi.product_id
 JOIN public.olap_dim_seller s ON s.source_seller_id=oi.seller_id
 WHERE o.id LIKE 'SEED-%' AND o.payment_status IN ('paid','due_on_delivery')
 AND NOT EXISTS(SELECT 1 FROM public.olap_fact_sales f WHERE f.order_item_id=oi.id)
 RETURNING order_item_id
)
INSERT INTO public.olap_seed_log(table_name,row_id) SELECT 'olap_fact_sales',order_item_id::text FROM added;