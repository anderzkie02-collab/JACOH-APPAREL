const crypto = require("node:crypto");
const { text, email, activity } = require("../src/security");
const { JACOH_ORGANIZATION_ID } = require("../src/organization");
const { normalizeSupplierPhone, supplierAddress } = require("../src/supplier-address");
const stockWorkflow = require("./stock-workflow");

const MAX_QUANTITY = 100000;
const STOCK_ORDER_STATUSES = ["Draft", "Ordered", "Received", "Cancelled"];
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
    "SELECT v.id variantId,v.product_id productId,p.name productName,p.category,p.image,p.cost_price costPrice,v.sku,v.color,v.size,v.stock," +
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
    "o.courier_name courier,o.notes,o.status,o.created_at createdAt,o.tracking_number tracking,o.created_by_role createdByRole,o.received_by_role receivedByRole,COALESCE(sum(i.quantity),0) totalQuantity," +
    "count(i.id) totalItems,COALESCE(jsonb_agg(jsonb_build_object('variantId',i.variant_id,'productId',i.product_id," +
    "'productName',p.name,'sku',v.sku,'color',v.color,'size',v.size,'quantity',i.quantity,'unitCost',i.unit_cost,'receivedQuantity',i.received_quantity) ORDER BY i.id) " +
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

  const workflow = await stockWorkflow.loadStockWorkflow(pool, stockOrders, inventoryVariants);
  return {
    inventoryVariants,
    suppliers: supplierRows.map((row) => ({
      ...row,
      active: Boolean(row.active),
      linkedProducts: typeof row.linkedProducts === "string" ? JSON.parse(row.linkedProducts) : row.linkedProducts,
    })),
    productsWithoutSupplier,
    stockOrders: workflow,
    stockReceipts,
    delayedStockOrders: stockOrders.filter((row) => row.delayed).length,
    inventoryOptions: {
      tabs: INVENTORY_TABS,
      statuses: ["In Stock", "Low Stock", "Out of Stock"],
      orderStatuses: STOCK_ORDER_STATUSES,
      createStatuses: [{ value: "draft", label: "Draft" }, { value: "ordered", label: "Ordered" }, { value: "received_now", label: "Received now" }],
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


module.exports = {
  STOCK_ORDER_STATUSES,
  loadInventory,
  createSupplier,
  updateSupplier,
  ...stockWorkflow,
};
