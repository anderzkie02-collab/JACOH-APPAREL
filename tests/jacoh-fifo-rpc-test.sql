-- Run only inside the migration's transaction, followed by ROLLBACK.
DO $test$
DECLARE
 org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
 pid varchar(32) := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,20);
 vid varchar(32) := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,20);
 sid varchar; courier text; customer_user bigint; customer_id0 bigint; item_id bigint; walk_id bigint;
 a varchar; b varchar; ord varchar; sale varchar; payload jsonb; today date := (now() AT TIME ZONE 'Asia/Manila')::date;
 n bigint; q bigint; cost numeric; lot_a uuid; lot_b uuid; before_qty integer; actor bigint;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
   WHERE ns.nspname='public' AND p.proname IN ('jacoh_fifo_sync','jacoh_fifo_take','jacoh_fifo_sale','jacoh_fifo_restore_order',
     'jacoh_adjust_stock','jacoh_fifo_notifications','receive_stock_order','cancel_stock_order','jacoh_create_stock_order',
     'jacoh_receive_stock_direct','jacoh_record_stock_receipt','jacoh_stock_actor_role')
   AND (NOT p.prosecdef OR NOT (r.rolbypassrls OR r.rolsuper))) THEN RAISE EXCEPTION 'Function security check failed'; END IF;
 SELECT id INTO STRICT sid FROM public.suppliers WHERE organization_id=org AND active=1 ORDER BY id LIMIT 1;
 SELECT c->>'name' INTO STRICT courier FROM public.store_settings s,jsonb_array_elements(s.settings->'couriers') c WHERE s.organization_id=org LIMIT 1;
 INSERT INTO public.users(email,full_name,password_hash,account_type) VALUES(pid||'@example.invalid','TEST FIFO customer','TEST-NO-LOGIN','customer') RETURNING id INTO customer_user;
 INSERT INTO public.customers(user_id,email,full_name) VALUES(customer_user,pid||'@example.invalid','TEST FIFO customer') RETURNING id INTO customer_id0;
 INSERT INTO public.products(id,seller_id,sku,name,description,category,color,price,cost_price,image,sizes,colors,stock,active,organization_id,supplier_id)
 VALUES(pid,7,pid,'TEST FIFO product','TEST only','Tees','Black',2000,1000,'/assets/jacoh-mark.svg','["M"]','[{"name":"Black","hex":"#111111"}]',0,1,org,sid);
 INSERT INTO public.product_variants(id,product_id,sku,color,size,stock,active,organization_id) VALUES(vid,pid,vid,'Black','M',0,1,org);
 payload := jsonb_build_object('supplierId',sid,'courier',courier,'dateOrdered',today,'expectedArrival',today+1,'status','ordered',
   'tracking','TEST-P3','notes','TEST FIFO','items',jsonb_build_array(jsonb_build_object('productId',pid,'variantId',vid,'quantity',5,'unitCost',1000)));
 a := public.jacoh_create_stock_order(7,payload); PERFORM public.receive_stock_order(a,7,NULL);
 b := public.jacoh_create_stock_order(7,jsonb_set(payload,'{items,0}',jsonb_build_object('productId',pid,'variantId',vid,'quantity',10,'unitCost',1100)));
 PERFORM public.receive_stock_order(b,7,NULL);
 SELECT l.id INTO STRICT lot_a FROM public.inventory_lots l JOIN public.stock_receipts r ON r.id=l.receipt_id AND r.organization_id=l.organization_id WHERE l.organization_id=org AND l.variant_id=vid AND r.reference_id=a;
 SELECT l.id INTO STRICT lot_b FROM public.inventory_lots l JOIN public.stock_receipts r ON r.id=l.receipt_id AND r.organization_id=l.organization_id WHERE l.organization_id=org AND l.variant_id=vid AND r.reference_id=b;
 IF (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_a)<>5 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_b)<>10 THEN RAISE EXCEPTION 'Setup failed'; END IF;
 ord := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
 INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total) VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',14000,0,14000);
 INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
 VALUES(ord,pid,7,vid,'TEST FIFO product',2000,7,'M','Black',vid) RETURNING id INTO item_id;
 cost := public.jacoh_fifo_sale('online',item_id,customer_user);
 SELECT count(*) INTO n FROM public.inventory_lot_deductions WHERE organization_id=org AND order_item_id=item_id;
 IF cost<>7200 OR n<>2 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_a)<>0 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_b)<>8
 OR (SELECT id FROM public.inventory_lots WHERE organization_id=org AND variant_id=vid AND remaining_qty>0 ORDER BY received_at,created_at,id LIMIT 1)<>lot_b THEN RAISE EXCEPTION 'F1 failed'; END IF;
 PERFORM public.jacoh_fifo_restore_order(ord,customer_user);
 IF (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_a)<>5 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_b)<>10
 OR (SELECT id FROM public.inventory_lots WHERE organization_id=org AND variant_id=vid AND remaining_qty>0 ORDER BY received_at,created_at,id LIMIT 1)<>lot_a THEN RAISE EXCEPTION 'F2 restore failed'; END IF;
 BEGIN PERFORM public.jacoh_fifo_restore_order(ord,customer_user); RAISE EXCEPTION 'F2 duplicate accepted' USING ERRCODE='P0001'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 UPDATE public.orders SET status='cancelled' WHERE id=ord;
 sale := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
 INSERT INTO public.walk_in_sales(id,customer_id,customer_name,recorded_by,recorded_by_name,subtotal,discount,total,payment_method)
 VALUES(sale,customer_id0,'TEST FIFO',8,'TEST Staff',14000,0,14000,'cash');
 INSERT INTO public.walk_in_sale_items(sale_id,product_id,variant_id,sku,item_name,selected_size,selected_color,unit_price,cost_price,quantity,line_total)
 VALUES(sale,pid,vid,vid,'TEST FIFO product','M','Black',2000,1000,7,14000) RETURNING id INTO walk_id;
 cost := public.jacoh_fifo_sale('walk_in',walk_id,8);
 IF cost<>7200 OR (SELECT count(*) FROM public.inventory_lot_deductions WHERE organization_id=org AND walk_in_item_id=walk_id)<>2
 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_a)<>0 OR (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_b)<>8 THEN RAISE EXCEPTION 'F3 failed'; END IF;
 BEGIN
   ord := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
   INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total) VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',18000,0,18000);
   INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
   VALUES(ord,pid,7,vid,'TEST FIFO product',2000,9,'M','Black',vid) RETURNING id INTO item_id;
   PERFORM public.jacoh_fifo_sale('online',item_id,customer_user);
   RAISE EXCEPTION 'F4 oversell accepted' USING ERRCODE='P0001';
 EXCEPTION WHEN SQLSTATE '22023' THEN IF SQLERRM<>'Not enough stock for this quantity.' THEN RAISE; END IF; END;
 FOREACH actor IN ARRAY ARRAY[8::bigint,7::bigint] LOOP
   ord := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
   INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total) VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',4000,0,4000);
   INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
   VALUES(ord,pid,7,vid,'TEST FIFO product',2000,2,'M','Black',vid) RETURNING id INTO item_id;
   PERFORM public.jacoh_fifo_sale('online',item_id,customer_user);
   PERFORM public.jacoh_fifo_restore_order(ord,actor);
   UPDATE public.orders SET status='cancelled' WHERE id=ord;
   IF (SELECT stock FROM public.product_variants WHERE organization_id=org AND id=vid)<>8 THEN RAISE EXCEPTION 'F5 failed'; END IF;
 END LOOP;
 BEGIN PERFORM public.jacoh_adjust_stock(7,vid,-1,NULL,''); RAISE EXCEPTION 'F7 missing reason accepted' USING ERRCODE='P0001'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 PERFORM public.jacoh_adjust_stock(7,vid,2,1200,'TEST addition');
 IF NOT EXISTS(SELECT 1 FROM public.inventory_lots WHERE organization_id=org AND variant_id=vid AND source='adjustment' AND initial_qty=2 AND remaining_qty=2 AND unit_cost=1200) THEN RAISE EXCEPTION 'F7 add failed'; END IF;
 PERFORM public.jacoh_adjust_stock(7,vid,-3,NULL,'TEST damage');
 IF (SELECT remaining_qty FROM public.inventory_lots WHERE id=lot_b)<>5 OR NOT EXISTS(SELECT 1 FROM public.inventory_lots WHERE organization_id=org AND variant_id=vid AND source='adjustment' AND initial_qty=2 AND remaining_qty=2 AND unit_cost=1200) THEN RAISE EXCEPTION 'F7 FIFO failed'; END IF;
 SELECT count(*) INTO n FROM public.product_variants v LEFT JOIN LATERAL(SELECT sum(remaining_qty) qty FROM public.inventory_lots WHERE organization_id=org AND variant_id=v.id) l ON true
 WHERE v.organization_id=org AND v.stock<>coalesce(l.qty,0);
 IF n<>0 THEN RAISE EXCEPTION 'F8 mismatches: %',n; END IF;
 IF has_table_privilege('authenticated','public.inventory_lots','INSERT') OR has_table_privilege('authenticated','public.stock_orders','UPDATE')
 OR has_table_privilege('authenticated','public.inventory_lot_deductions','INSERT') OR has_table_privilege('authenticated','public.stock_receipts','INSERT') THEN RAISE EXCEPTION 'D1 privileges too broad'; END IF;
 BEGIN
   PERFORM set_config('role','authenticated',true);
   INSERT INTO public.inventory_lots(organization_id,variant_id,batch_code,source,received_at,initial_qty,remaining_qty,unit_cost)
   VALUES(org,vid,'TEST-DIRECT','adjustment',now(),1,1,1);
   RAISE EXCEPTION 'D1 direct lot write accepted' USING ERRCODE='P0001';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM set_config('role','authenticated',true);
   UPDATE public.stock_orders SET status='received' WHERE id=a AND organization_id=org;
   RAISE EXCEPTION 'D1 direct order update accepted' USING ERRCODE='P0001';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.jacoh_fifo_notifications(7);
 -- Receive and cancel regression using the real purchase-order functions.
 ord := public.jacoh_create_stock_order(7,payload); PERFORM public.cancel_stock_order(ord,7,'TEST cancel');
 -- An inactive variant must also be rejected by the database.
 UPDATE public.product_variants SET active=0 WHERE organization_id=org AND id=vid;
 ord := 'TEST-P3-'||substr(replace(gen_random_uuid()::text,'-',''),1,12);
 INSERT INTO public.orders(id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total)
 VALUES(ord,customer_id0,'to_pack','cash_on_delivery','due_on_delivery',2000,0,2000);
 INSERT INTO public.order_items(order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id)
 VALUES(ord,pid,7,vid,'TEST FIFO product',2000,1,'M','Black',vid) RETURNING id INTO item_id;
 BEGIN PERFORM public.jacoh_fifo_sale('online',item_id,customer_user); RAISE EXCEPTION 'Inactive variant accepted' USING ERRCODE='P0001';
 EXCEPTION WHEN SQLSTATE '22023' THEN IF SQLERRM<>'Sale item unavailable.' THEN RAISE; END IF; END;
END;
$test$;
