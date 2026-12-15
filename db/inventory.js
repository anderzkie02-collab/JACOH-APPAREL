const crypto = require("node:crypto");
const { text, email, activity } = require("../src/security");
const { JACOH_ORGANIZATION_ID } = require("../src/organization");
const { normalizeSupplierPhone, supplierAddress } = require("../src/supplier-address");
const { adjustVariantStock } = require("./products");

const MAX_QUANTITY = 100000;
const STOCK_ORDER_STATUSES = ["Ordered", "Delayed", "Received", "Cancelled"];
const INVENTORY_TABS = [
  { id: "suppliers", label: "Suppliers" },
  { id: "inventory-list", label: "Inventory" },
  { id: "stock-orders", label: "Stock Orders" },
  { id: "stock-received", label: "Stock Received" },
];

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
function dateValue(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail("Enter a valid " + label + ".");
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) fail("Enter a valid " + label + ".");
  return value;
}
function positive(value, label) {
  if (!Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > MAX_QUANTITY) {
    fail(label + " must be a whole number from 1 to " + MAX_QUANTITY.toLocaleString("en-US") + ".");
  }
  return Number(value);
}
function dayValue(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || "").slice(0, 10);
}
function labelStatus(value) {
  return value ? value[0].toUpperCase() + value.slice(1) : "";
}

async function loadInventory(pool, settings) {
  const organizationId = JACOH_ORGANIZATION_ID;
  const [[clock]] = await pool.execute("SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text today");
  const today = String(clock.today).slice(0, 10);
  const threshold = Number(settings.receipt.lowStockThreshold);
  const [variantRows] = await pool.execute(
    "SELECT v.id variantId,v.product_id productId,p.name productName,p.category,p.image,v.sku,v.color,v.size,v.stock," +
    "SUM(v.stock) OVER (PARTITION BY p.id) productStock," +
    "COALESCE(s.name,(SELECT sr.supplier_name FROM stock_receipts sr WHERE sr.organization_id=? AND sr.variant_id=v.id ORDER BY sr.received_at DESC,sr.id DESC LIMIT 1)," +
    "(SELECT NULLIF(m.reference_id,'') FROM stock_movements m WHERE m.organization_id=? AND m.variant_id=v.id AND m.movement_type='restock' ORDER BY m.created_at DESC,m.id DESC LIMIT 1),'') supplier," +
    "COALESCE(s.inbound_courier,(SELECT sr.courier_name FROM stock_receipts sr WHERE sr.organization_id=? AND sr.variant_id=v.id ORDER BY sr.received_at DESC,sr.id DESC LIMIT 1),'') courier " +
    "FROM product_variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id " +
    "LEFT JOIN suppliers s ON s.id=p.supplier_id AND s.organization_id=p.organization_id " +
    "WHERE v.organization_id=? AND p.organization_id=? AND v.active=1 AND p.active=1 ORDER BY p.name,v.sku",
    [organizationId, organizationId, organizationId, organizationId, organizationId]
  );
  const inventoryVariants = variantRows.map((row) => ({
    ...row,
    stock: Number(row.stock),
    status: Number(row.stock) === 0 ? "Out of Stock" : Number(row.productStock) <= threshold ? "Low Stock" : "In Stock",
  }));

  const [supplierRows] = await pool.execute(
    "SELECT s.id,s.name,s.contact_person contactPerson,s.phone,s.email,s.address,s.province,s.province_code provinceCode," +
    "s.city,s.city_code cityCode,s.barangay,s.barangay_code barangayCode,s.street_address streetAddress,s.postal_code postalCode," +
    "s.inbound_courier inboundCourier,s.active,s.created_at createdAt,s.updated_at updatedAt," +
    "COALESCE(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.name) FILTER (WHERE p.id IS NOT NULL),'[]'::jsonb) linkedProducts " +
    "FROM suppliers s LEFT JOIN products p ON p.supplier_id=s.id AND p.organization_id=s.organization_id " +
    "WHERE s.organization_id=? GROUP BY s.id ORDER BY s.active DESC,s.name",
    [organizationId]
  );
  const [productsWithoutSupplier] = await pool.execute(
    "SELECT id,name,sku FROM products WHERE organization_id=? AND supplier_id IS NULL ORDER BY name,id",
    [organizationId]
  );
  const [orderRows] = await pool.execute(
    "SELECT o.id,o.supplier_id supplierId,s.name supplier,o.date_ordered dateOrdered,o.expected_arrival expectedArrival," +
    "o.courier_name courier,o.notes,o.status,o.created_at createdAt,COALESCE(sum(i.quantity),0) totalQuantity," +
    "count(i.id) totalItems,COALESCE(jsonb_agg(jsonb_build_object('variantId',i.variant_id,'productId',i.product_id," +
    "'productName',p.name,'sku',v.sku,'color',v.color,'size',v.size,'quantity',i.quantity) ORDER BY i.id) " +
    "FILTER (WHERE i.id IS NOT NULL),'[]'::jsonb) items " +
    "FROM stock_orders o JOIN suppliers s ON s.id=o.supplier_id AND s.organization_id=o.organization_id " +
    "LEFT JOIN stock_order_items i ON i.stock_order_id=o.id AND i.organization_id=o.organization_id " +
    "LEFT JOIN products p ON p.id=i.product_id AND p.organization_id=i.organization_id " +
    "LEFT JOIN product_variants v ON v.id=i.variant_id AND v.organization_id=i.organization_id " +
    "WHERE o.organization_id=? GROUP BY o.id,s.id ORDER BY o.created_at DESC LIMIT 300",
    [organizationId]
  );
  const stockOrders = orderRows.map((row) => {
    const rawStatus = row.status;
    const delayed = rawStatus === "ordered" && dayValue(row.expectedArrival) < today;
    return {
      ...row,
      dateOrdered: dayValue(row.dateOrdered),
      expectedArrival: dayValue(row.expectedArrival),
      totalQuantity: Number(row.totalQuantity),
      totalItems: Number(row.totalItems),
      status: delayed ? "Delayed" : labelStatus(rawStatus),
      rawStatus,
      delayed,
      items: typeof row.items === "string" ? JSON.parse(row.items) : row.items,
    };
  });
  const [receiptRows] = await pool.execute(
    "SELECT r.id,r.received_at receivedAt,r.product_id productId,p.name productName,v.color,v.size,v.sku," +
    "r.supplier_name supplier,r.courier_name courier,r.tracking_number tracking,r.quantity,r.reference_id reference " +
    "FROM stock_receipts r JOIN products p ON p.id=r.product_id AND p.organization_id=r.organization_id " +
    "JOIN product_variants v ON v.id=r.variant_id AND v.organization_id=r.organization_id " +
    "WHERE r.organization_id=? ORDER BY r.received_at DESC,r.id DESC LIMIT 1000",
    [organizationId]
  );
  const [legacyRows] = await pool.execute(
    "SELECT 'legacy-'||m.id id,m.created_at receivedAt,m.product_id productId,p.name productName," +
    "COALESCE(v.color,p.color) color,COALESCE(v.size,'Not recorded') size,COALESCE(v.sku,p.sku) sku," +
    "COALESCE(NULLIF(m.reference_id,''),'Not recorded') supplier,'Not recorded' courier,'Not recorded' tracking," +
    "m.quantity_delta quantity,m.reference_id reference FROM stock_movements m JOIN products p ON p.id=m.product_id AND p.organization_id=m.organization_id " +
    "LEFT JOIN product_variants v ON v.id=m.variant_id AND v.organization_id=m.organization_id WHERE m.organization_id=? AND m.movement_type='restock' " +
    "AND NOT EXISTS (SELECT 1 FROM stock_receipts r WHERE r.organization_id=m.organization_id AND r.reference_id=m.reference_id AND r.variant_id=m.variant_id " +
    "AND r.quantity=m.quantity_delta AND r.received_at=m.created_at) ORDER BY m.created_at DESC,m.id DESC LIMIT 1000",
    [organizationId]
  );
  const stockReceipts = [...receiptRows, ...legacyRows]
    .sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)))
    .slice(0, 1000)
    .map((row) => ({ ...row, quantity: Number(row.quantity) }));

  return {
    inventoryVariants,
    suppliers: supplierRows.map((row) => ({
      ...row,
      active: Boolean(row.active),
      linkedProducts: typeof row.linkedProducts === "string" ? JSON.parse(row.linkedProducts) : row.linkedProducts,
    })),
    productsWithoutSupplier,
    stockOrders,
    stockReceipts,
    delayedStockOrders: stockOrders.filter((row) => row.delayed).length,
    inventoryOptions: {
      tabs: INVENTORY_TABS,
      statuses: ["In Stock", "Low Stock", "Out of Stock"],
      orderStatuses: STOCK_ORDER_STATUSES,
      today,
      threshold,
      minQuantity: 1,
      maxQuantity: MAX_QUANTITY,
      couriers: settings.couriers,
    },
  };
}

async function saveSupplier(pool, user, body, supplierId, couriers) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  const name = text(body.name, 120, "Supplier name");
  const contactPerson = text(body.contactPerson, 120, "Contact person");
  const phone = normalizeSupplierPhone(body.phone);
  const supplierEmail = email(body.email);
  const address = supplierAddress(body);
  const requestedCourier = text(body.inboundCourier, 100, "Inbound courier");
  const allowedCourier = (couriers || []).find((row) => row.name.toLowerCase() === requestedCourier.toLowerCase());
  if (!allowedCourier) fail("Choose an inbound courier enabled in Store Settings.");
  const id = supplierId || crypto.randomBytes(16).toString("hex");
  const data = { id, name, contactPerson, phone, email: supplierEmail, ...address, inboundCourier: allowedCourier.name };
  try {
    const [rows] = await pool.execute("SELECT public.jacoh_save_supplier(?,?,?::jsonb) result", [user.id, supplierId || null, JSON.stringify(data)]);
    if (!rows[0]?.result) fail("Supplier could not be saved.", 500);
  } catch (error) {
    if (error.code === "23505" || error.code === "ER_DUP_ENTRY") fail("A supplier with that name already exists.", 409);
    if (error.code === "42501") fail("Owner access is required to manage suppliers.", 403);
    if (error.code === "P0002") fail("Supplier not found.", 404);
    if (error.code === "23514") fail("Choose an inbound courier enabled in Store Settings.");
    throw error;
  }
  await activity(pool, user.id, supplierId ? "inventory.supplier_updated" : "inventory.supplier_created", name);
  return { ...data, id, active: true };
}

async function createSupplier(pool, user, body, couriers) {
  return saveSupplier(pool, user, body, null, couriers);
}

async function updateSupplier(pool, user, supplierId, body, couriers) {
  return saveSupplier(pool, user, body, text(supplierId, 32, "Supplier"), couriers);
}

async function createStockOrder(pool, user, body, couriers) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  const supplierId = text(body.supplierId, 32, "Supplier");
  const dateOrdered = dateValue(body.dateOrdered, "date ordered");
  const expectedArrival = dateValue(body.expectedArrival, "expected arrival");
  const courier = text(body.courier, 100, "Inbound courier");
  if (expectedArrival < dateOrdered) fail("Expected arrival cannot be before the order date.");
  if (!couriers.some((row) => row.name === courier)) fail("Choose a courier from Store Settings.");
  const notes = text(body.notes || "", 1000, "Notes", false);
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) fail("Add at least one product variant.");
  const items = body.items.map((row) => ({
    productId: text(row.productId, 64, "Product"),
    variantId: text(row.variantId, 32, "Variant"),
    quantity: positive(row.quantity, "Quantity"),
  }));
  if (new Set(items.map((row) => row.variantId)).size !== items.length) fail("A variant can appear only once in a stock order.");

  const connection = await pool.getConnection();
  const id = "PO-" + dateOrdered.replaceAll("-", "") + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
  try {
    await connection.beginTransaction();
    const [supplier] = await connection.execute("SELECT id FROM suppliers WHERE id=? AND organization_id=? AND active=1 FOR UPDATE", [supplierId, JACOH_ORGANIZATION_ID]);
    if (!supplier.length) fail("Choose an active supplier.", 404);
    for (const item of items) {
      const [variant] = await connection.execute(
        "SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id " +
        "WHERE v.id=? AND v.product_id=? AND v.organization_id=? AND p.organization_id=? AND v.active=1 AND p.active=1 FOR UPDATE",
        [item.variantId, item.productId, JACOH_ORGANIZATION_ID, JACOH_ORGANIZATION_ID]
      );
      if (!variant.length) fail("One of the selected variants is inactive or unavailable.", 409);
    }
    await connection.execute(
      "INSERT INTO stock_orders (id,supplier_id,date_ordered,expected_arrival,courier_name,notes,status,created_by,organization_id) VALUES (?,?,?,?,?,?,'ordered',?,?)",
      [id, supplierId, dateOrdered, expectedArrival, courier, notes, user.id, JACOH_ORGANIZATION_ID]
    );
    for (const item of items) {
      await connection.execute(
        "INSERT INTO stock_order_items (id,stock_order_id,product_id,variant_id,quantity,organization_id) VALUES (?,?,?,?,?,?)",
        [crypto.randomBytes(16).toString("hex"), id, item.productId, item.variantId, item.quantity, JACOH_ORGANIZATION_ID]
      );
    }
    await activity(connection, user.id, "inventory.stock_order_created", id);
    await connection.commit();
    return { ok: true, id };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function recordReceipt(connection, user, item, metadata) {
  const [products] = await connection.execute("SELECT seller_id sellerId FROM products WHERE id=? AND organization_id=? FOR UPDATE", [item.productId, JACOH_ORGANIZATION_ID]);
  if (!products.length) fail("Product not found.", 404);
  const variant = await adjustVariantStock(connection, item.productId, { variantId: item.variantId }, Number(item.quantity));
  const reference = text(metadata.reference || "Manual receipt", 64, "Reference", false);
  await connection.execute(
    "INSERT INTO stock_movements (product_id,seller_id,actor_user_id,variant_id,movement_type,quantity_delta,reference_id,organization_id) VALUES (?,?,?,?,'restock',?,?,?)",
    [item.productId, products[0].sellerId, user.id, variant.id, Number(item.quantity), reference, JACOH_ORGANIZATION_ID]
  );
  await connection.execute(
    "INSERT INTO stock_receipts (id,product_id,variant_id,supplier_id,supplier_name,courier_name,tracking_number,quantity,reference_id,received_by,organization_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [
      crypto.randomBytes(16).toString("hex"),
      item.productId,
      variant.id,
      metadata.supplierId || null,
      metadata.supplierName || "Not recorded",
      metadata.courier || "Not recorded",
      metadata.tracking || "Not recorded",
      Number(item.quantity),
      reference,
      user.id,
      JACOH_ORGANIZATION_ID,
    ]
  );
  return variant;
}

async function receiveStockOrder(pool, user, orderId) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      "SELECT o.id,o.supplier_id supplierId,o.courier_name courier,o.status,s.name supplier " +
      "FROM stock_orders o JOIN suppliers s ON s.id=o.supplier_id AND s.organization_id=o.organization_id WHERE o.id=? AND o.organization_id=? FOR UPDATE",
      [orderId, JACOH_ORGANIZATION_ID]
    );
    const order = rows[0];
    if (!order) fail("Stock order not found.", 404);
    if (order.status !== "ordered") fail("Only an ordered stock order can be marked received.", 409);
    const [items] = await connection.execute(
      "SELECT product_id productId,variant_id variantId,quantity FROM stock_order_items WHERE stock_order_id=? AND organization_id=? ORDER BY id FOR UPDATE",
      [orderId, JACOH_ORGANIZATION_ID]
    );
    if (!items.length) fail("This stock order has no items.", 409);
    for (const item of items) {
      await recordReceipt(connection, user, item, {
        supplierId: order.supplierId,
        supplierName: order.supplier,
        courier: order.courier,
        reference: orderId,
      });
    }
    await connection.execute("UPDATE stock_orders SET status='received',received_at=now() WHERE id=? AND organization_id=?", [orderId, JACOH_ORGANIZATION_ID]);
    await activity(connection, user.id, "inventory.stock_order_received", orderId);
    await connection.commit();
    return { ok: true, id: orderId };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function changeStockOrderStatus(pool, user, orderId, status) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  if (status !== "cancelled") fail("Choose Cancelled or use Mark received.", 400);
  const [result] = await pool.execute("UPDATE stock_orders SET status='cancelled' WHERE id=? AND organization_id=? AND status='ordered'", [orderId, JACOH_ORGANIZATION_ID]);
  if (!result.affectedRows) fail("Only an ordered stock order can be cancelled.", 409);
  await activity(pool, user.id, "inventory.stock_order_cancelled", orderId);
  return { ok: true, id: orderId, status: "Cancelled" };
}

async function receiveStockDirect(pool, user, productId, body) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  const item = {
    productId: text(productId, 64, "Product"),
    variantId: text(body.variantId, 32, "Variant"),
    quantity: positive(body.quantity, "Quantity"),
  };
  const reference = text(body.reference || "Manual receipt", 64, "Reference", false);
  const courier = body.courier ? text(body.courier, 100, "Inbound courier") : "Not recorded";
  const supplierId = body.supplierId ? text(body.supplierId, 32, "Supplier") : null;
  const tracking = body.tracking ? text(body.tracking, 100, "Tracking number") : "Not recorded";
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [products] = await connection.execute("SELECT id FROM products WHERE id=? AND organization_id=? AND active=1 FOR UPDATE", [item.productId, JACOH_ORGANIZATION_ID]);
    if (!products.length) fail("Active product not found.", 404);
    const [suppliers] = supplierId
      ? await connection.execute("SELECT id,name FROM suppliers WHERE id=? AND organization_id=? AND active=1 FOR UPDATE", [supplierId, JACOH_ORGANIZATION_ID])
      : [[]];
    if (supplierId && !suppliers[0]) fail("Choose an active supplier.", 404);
    await recordReceipt(connection, user, item, {
      reference,
      supplierId,
      supplierName: suppliers[0]?.name || "Not recorded",
      courier,
      tracking,
    });
    await activity(connection, user.id, "stock.received", reference + " · " + productId);
    await connection.commit();
    return { ok: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  STOCK_ORDER_STATUSES,
  loadInventory,
  createSupplier,
  updateSupplier,
  createStockOrder,
  receiveStockOrder,
  changeStockOrderStatus,
  receiveStockDirect,
};
