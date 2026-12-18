DO $seed$
DECLARE
  y int; annual_count int; walk_count int; idx int; walk_idx int := 0; online_idx int := 0;
  online_orders int := 0; total_orders int := 0;
  month_weights int[] := ARRAY[7,7,8,8,8,8,8,8,8,8,11,11];
  roll int; mon int; day_num int; order_day date; stamp timestamptz;
  cust_id bigint; owner_id bigint; product record; qty int; subtotal int; disc int; fee int;
  oid text; item_id bigint; order_status text; pay_method text; pay_status text; paid_stamp timestamptz;
  courier text; phone text := ''; address_text text; line_cost numeric; expire_limit int; cancel_limit int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.olap_seed_log) THEN
    RAISE EXCEPTION 'Seed log already contains rows; refusing to duplicate seed data.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.store_settings WHERE settings->'profile'->>'businessName'='JACOH Apparel') THEN
    RAISE EXCEPTION 'This database is not configured for JACOH Apparel.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.product_variants v JOIN public.products p ON p.id=v.product_id WHERE p.active=1 AND v.active=1 AND v.stock>0) THEN
    RAISE EXCEPTION 'No active stocked product variants found.';
  END IF;
  SELECT id INTO owner_id FROM public.users WHERE account_type='owner' AND active=1 ORDER BY id LIMIT 1;
  IF owner_id IS NULL THEN RAISE EXCEPTION 'No active Owner account found.'; END IF;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id LIKE 'SEED-%' UNION ALL SELECT 1 FROM public.walk_in_sales WHERE id LIKE 'SEED-%') THEN RAISE EXCEPTION 'Seed sale ids already exist; refusing to duplicate data.'; END IF;
  IF EXISTS (SELECT 1 FROM public.customers WHERE email LIKE 'seed-jacoh-apparel-%@example.invalid') THEN
    RAISE EXCEPTION 'Seed customer emails already exist; refusing to duplicate data.';
  END IF;
  PERFORM setseed(0.261212);
  FOR idx IN 1..60 LOOP
    INSERT INTO public.customers(user_id,email,full_name,phone,address,city,postal_code,created_at,updated_at,address_details,customer_type)
    VALUES(NULL,'seed-jacoh-apparel-'||lpad(idx::text,3,'0')||'@example.invalid','SEED Customer '||lpad(idx::text,3,'0'),'',
           'SEED Sample Address '||lpad(idx::text,3,'0'),'Talisay City','6045',
           '2023-01-01 09:00:00+08'::timestamptz,'2023-01-01 09:00:00+08'::timestamptz,'{}'::jsonb,'walk_in')
    RETURNING id INTO cust_id;
    INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('customers',cust_id::text);
  END LOOP;
  FOR y,annual_count,walk_count IN SELECT * FROM (VALUES(2023,400,220),(2024,475,261),(2025,525,289)) AS years(y,n,w) LOOP
    online_idx:=0;
    expire_limit:=CASE y WHEN 2023 THEN 32 WHEN 2024 THEN 38 ELSE 42 END;
    cancel_limit:=CASE y WHEN 2023 THEN 28 WHEN 2024 THEN 33 ELSE 37 END;
    FOR idx IN 1..annual_count LOOP
      total_orders := total_orders+1;
      roll := 1+floor(random()*100)::int; mon:=1;
      WHILE roll>month_weights[mon] LOOP roll:=roll-month_weights[mon]; mon:=mon+1; END LOOP;
      day_num:=1+floor(random()*extract(day from (make_date(y,mon,1)+interval '1 month - 1 day')))::int;
      order_day:=make_date(y,mon,day_num);
      IF random()<0.28 THEN
        order_day:=make_date(y,mon,CASE WHEN random()<0.5 THEN 15 ELSE extract(day from (make_date(y,mon,1)+interval '1 month - 1 day')::date)::int END);
      ELSIF random()<0.22 THEN
        day_num:=1+((6-extract(dow from make_date(y,mon,1))::int+7)%7)+7*floor(random()*4)::int;
        IF day_num>extract(day from (make_date(y,mon,1)+interval '1 month - 1 day'))::int THEN day_num:=day_num-7; END IF;
        order_day:=make_date(y,mon,day_num);
      END IF;
      stamp:=((order_day+time '10:00')+random()*interval '12 hours') AT TIME ZONE 'Asia/Manila';
      SELECT id INTO cust_id FROM public.customers WHERE email LIKE 'seed-jacoh-apparel-%@example.invalid' ORDER BY id OFFSET floor(random()*60)::int LIMIT 1;
      SELECT p.id product_id,p.seller_id,p.sku,p.name,p.price,p.cost_price,v.id variant_id,v.sku variant_sku,v.color,v.size
        INTO product FROM public.products p JOIN public.product_variants v ON v.product_id=p.id
        WHERE p.active=1 AND v.active=1 AND v.stock>0 ORDER BY random() LIMIT 1;
      qty:=1+floor(random()*2)::int; subtotal:=product.price*qty; disc:=0;
      oid:='SEED-'||y::text||'-'||lpad(idx::text,4,'0');
      address_text:='SEED Sample Address '||lpad((1+floor(random()*60)::int)::text,3,'0');
      IF idx<=walk_count THEN
        walk_idx:=walk_idx+1;
        INSERT INTO public.walk_in_sales(id,customer_id,customer_name,recorded_by,recorded_by_name,subtotal,discount,total,payment_method,notes,created_at)
        VALUES(oid,cust_id,'SEED Customer',owner_id,'SEED-Generated sale',subtotal,disc,subtotal-disc,
          (ARRAY['cash','gcash','maya'])[1+floor(random()*3)::int],'SEED-Historical sample walk-in sale',stamp);
        INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('walk_in_sales',oid);
        INSERT INTO public.walk_in_sale_items(sale_id,product_id,variant_id,sku,item_name,selected_size,selected_color,unit_price,cost_price,quantity,line_total,created_at)
        VALUES(oid,product.product_id,product.variant_id,product.variant_sku,product.name,product.size,product.color,product.price,product.cost_price,qty,product.price*qty,stamp)
        RETURNING id INTO item_id;
        INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('walk_in_sale_items',item_id::text);
      ELSE
        paid_stamp:=NULL;
        online_idx:=online_idx+1; online_orders:=online_orders+1;
        IF online_idx<=expire_limit THEN order_status:='cancelled';pay_method:='paymongo';pay_status:='expired';
        ELSIF online_idx<=expire_limit+cancel_limit THEN order_status:='cancelled';pay_method:='cash_on_delivery';pay_status:='due_on_delivery';
        ELSE
          order_status:='completed';
          IF random()<0.5 THEN pay_method:='paymongo';pay_status:='paid';paid_stamp:=stamp+interval '2 hours';
          ELSE pay_method:='cash_on_delivery';pay_status:='due_on_delivery';paid_stamp:=NULL; END IF;
        END IF;
        fee:=CASE WHEN subtotal>=3500 THEN 0 ELSE 120 END;
        courier:=(ARRAY['flash','jnt','lbc','ninjavan'])[1+floor(random()*4)::int];
        INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,paid_at,subtotal,delivery_fee,total,client_reference,delivery_notes,created_at,updated_at,logistics_provider,tracking_number,courier_name)
        VALUES(oid,cust_id,order_status,pay_method,pay_status,paid_stamp,subtotal,fee,subtotal+fee,'SEED-REF-'||y||'-'||lpad(idx::text,4,'0'),
          'SEED-Historical sample order',stamp,stamp,courier,CASE WHEN order_status='completed' THEN 'SEED-TRK-'||y||'-'||lpad(idx::text,4,'0') ELSE '' END,
          initcap(replace(courier,'_',' ')));
        INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('orders',oid);
        INSERT INTO public.order_receipt_details(order_id,customer_name,customer_email,customer_phone,delivery_address,delivery_city,delivery_postal_code,created_at)
        VALUES(oid,'SEED Customer', (SELECT email FROM public.customers WHERE id=cust_id),phone,address_text,'Talisay City','6045',stamp);
        INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('order_receipt_details',oid);
        INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
        VALUES(oid,product.product_id,product.seller_id,product.variant_sku,product.name,product.price,qty,product.size,product.color,product.variant_id)
        RETURNING id INTO item_id;
        INSERT INTO public.olap_seed_log(table_name,row_id) VALUES('order_items',item_id::text);
      END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'Inserted 1400 orders (770 walk-in, % online); real 2026 orders unchanged.',online_orders;
END $seed$;