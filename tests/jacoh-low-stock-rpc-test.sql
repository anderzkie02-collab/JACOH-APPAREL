-- Run inside BEGIN ... ROLLBACK. All writes are TEST records.
DO $test$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  pid varchar(32) := 'TEST-LS-'||substr(replace(gen_random_uuid()::text,'-',''),1,20);
  vid varchar(32) := 'TEST-LS-'||substr(replace(gen_random_uuid()::text,'-',''),1,20);
  sid varchar; courier text; supplier_name0 text; supplier_phone0 text;
  customer_user bigint; customer_id0 bigint; item_id bigint; ord varchar; po varchar;
  payload jsonb; threshold0 integer; alert_id0 uuid; alert_count bigint; initial_alerts bigint; global_count bigint; t date := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  SELECT id,name,phone INTO STRICT sid,supplier_name0,supplier_phone0 FROM public.suppliers
    WHERE organization_id=org AND active=1 ORDER BY id LIMIT 1;
  SELECT c->>'name',coalesce((settings->'receipt'->>'lowStockThreshold')::integer,5)
    INTO STRICT courier,threshold0 FROM public.store_settings s,jsonb_array_elements(s.settings->'couriers') c
    WHERE s.organization_id=org LIMIT 1;
  IF threshold0<1 OR threshold0>10000 THEN RAISE EXCEPTION 'Test requires a usable positive threshold'; END IF;
  INSERT INTO public.users(email,full_name,password_hash,account_type)
    VALUES(pid||'@example.invalid','TEST low stock customer','TEST-NO-LOGIN','customer') RETURNING id INTO customer_user;
  INSERT INTO public.customers(user_id,email,full_name)
    VALUES(customer_user,pid||'@example.invalid','TEST low stock customer') RETURNING id INTO customer_id0;
  INSERT INTO public.products(id,seller_id,sku,name,description,category,color,price,cost_price,image,sizes,colors,stock,active,organization_id,supplier_id)
    VALUES(pid,7,pid,'TEST low stock product','TEST only','Tees','Black',2000,1000,'/assets/jacoh-mark.svg','["M"]','[{"name":"Black","hex":"#111111"}]',0,1,org,sid);
  INSERT INTO public.product_variants(id,product_id,sku,color,size,stock,active,organization_id)
    VALUES(vid,pid,vid,'Black','M',0,1,org);
  payload := jsonb_build_object('supplierId',sid,'courier',courier,'dateOrdered',t,'expectedArrival',t+1,
    'status','ordered','tracking','TEST-LS','notes','TEST low stock',
    'items',jsonb_build_array(jsonb_build_object('productId',pid,'variantId',vid,'quantity',2*threshold0,'unitCost',1000)));
  po := public.jacoh_create_stock_order(7,payload); PERFORM public.receive_stock_order(po,7,NULL);
  IF (SELECT on_hand FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid)<>2*threshold0 THEN RAISE EXCEPTION 'Setup failed'; END IF;
  SELECT count(*) INTO initial_alerts FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid;

  -- L1: sell down to the threshold.
  ord := 'TEST-LS-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
  INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total)
    VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',2000*threshold0,0,2000*threshold0);
  INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
    VALUES(ord,pid,7,vid,'TEST low stock product',2000,threshold0,'M','Black',vid) RETURNING id INTO item_id;
  PERFORM public.jacoh_fifo_sale('online',item_id,customer_user);
  SELECT id INTO STRICT alert_id0 FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid AND cleared_at IS NULL AND state='Low Stock';
  IF NOT EXISTS(SELECT 1 FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid
    AND on_hand=threshold0 AND state='Low Stock' AND supplier_name=supplier_name0 AND supplier_phone=supplier_phone0
    AND suggested_qty=greatest(1,threshold0,2*threshold0)) THEN RAISE EXCEPTION 'L1 health failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.jacoh_fifo_notifications(8)) a
    WHERE a->>'variantId'=vid AND a->>'status'='Low Stock' AND a->>'phone'=supplier_phone0) THEN RAISE EXCEPTION 'L1 bell failed'; END IF;

  -- L2: sell the remainder. The same alert becomes out of stock.
  ord := 'TEST-LS-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
  INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total)
    VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',2000*threshold0,0,2000*threshold0);
  INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
    VALUES(ord,pid,7,vid,'TEST low stock product',2000,threshold0,'M','Black',vid) RETURNING id INTO item_id;
  PERFORM public.jacoh_fifo_sale('online',item_id,customer_user);
  IF NOT EXISTS(SELECT 1 FROM public.jacoh_stock_alerts WHERE organization_id=org AND id=alert_id0 AND state='Out of Stock' AND cleared_at IS NULL)
    OR (SELECT on_hand FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid)<>0 THEN RAISE EXCEPTION 'L2 failed'; END IF;

  -- L3: repeated reads do not create another notification.
  PERFORM public.jacoh_fifo_notifications(8); PERFORM public.jacoh_fifo_notifications(8);
  SELECT count(*) INTO alert_count FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid;
  IF alert_count<>initial_alerts+1 THEN RAISE EXCEPTION 'L3 duplicate'; END IF;

  -- L4: create and receive a real TEST stock order.
  po := public.jacoh_create_stock_order(7,jsonb_set(payload,'{items,0}',jsonb_build_object(
    'productId',pid,'variantId',vid,'quantity',3*threshold0,'unitCost',1100)));
  IF (SELECT on_hand FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid)<>0 THEN RAISE EXCEPTION 'L4 stock rose before receipt'; END IF;
  PERFORM public.receive_stock_order(po,7,NULL);
  IF NOT EXISTS(SELECT 1 FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid AND on_hand=3*threshold0 AND state='In Stock')
    OR EXISTS(SELECT 1 FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid AND cleared_at IS NULL)
    OR NOT EXISTS(SELECT 1 FROM public.inventory_lots WHERE organization_id=org AND variant_id=vid AND unit_cost=1100 AND initial_qty=3*threshold0)
    THEN RAISE EXCEPTION 'L4 receive failed'; END IF;

  -- L5: global count stays unchanged when a product filter is used.
  SELECT count(*) INTO global_count FROM public.jacoh_inventory_health WHERE organization_id=org AND state<>'In Stock';
  PERFORM 1 FROM public.jacoh_inventory_health WHERE organization_id=org AND product_id=pid;
  IF global_count<>(SELECT count(*) FROM public.jacoh_stock_alerts WHERE organization_id=org AND cleared_at IS NULL) THEN RAISE EXCEPTION 'L5 count mismatch'; END IF;
  IF jsonb_typeof(public.jacoh_fifo_notifications(7))<>'array' OR jsonb_typeof(public.jacoh_fifo_notifications(8))<>'array' THEN RAISE EXCEPTION 'L6 role access failed'; END IF;

  -- L7: a new episode clears when an order is cancelled.
  ord := 'TEST-LS-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
  INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total)
    VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',4000*threshold0,0,4000*threshold0);
  INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
    VALUES(ord,pid,7,vid,'TEST low stock product',2000,2*threshold0,'M','Black',vid) RETURNING id INTO item_id;
  PERFORM public.jacoh_fifo_sale('online',item_id,customer_user);
  IF (SELECT count(*) FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid)<>initial_alerts+2 THEN RAISE EXCEPTION 'L7 new episode missing'; END IF;
  PERFORM public.jacoh_fifo_restore_order(ord,7);
  UPDATE public.orders SET status='cancelled' WHERE id=ord;
  IF NOT EXISTS(SELECT 1 FROM public.jacoh_inventory_health WHERE organization_id=org AND variant_id=vid AND on_hand=3*threshold0 AND state='In Stock')
    OR EXISTS(SELECT 1 FROM public.jacoh_stock_alerts WHERE organization_id=org AND variant_id=vid AND cleared_at IS NULL) THEN RAISE EXCEPTION 'L7 clear failed'; END IF;
END;
$test$;
