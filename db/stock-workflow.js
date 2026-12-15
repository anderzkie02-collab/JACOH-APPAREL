const { JACOH_ORGANIZATION_ID: ORG } = require("../src/organization");
const { activity } = require("../src/security");

const messages = new Set([
  "Owner access is required.", "Stock order not found.", "Draft not found.",
  "Only ordered stock orders can be received.", "Every order item needs a unit cost.",
  "Only a draft or ordered stock order can be cancelled.", "Enter a cancellation reason.",
  "Choose a valid order status.", "Choose an active supplier.", "Choose a courier from Store Settings.",
  "Expected arrival cannot be before the order date.", "Add at least one item.",
  "Add at least one item and no more than the allowed number.", "A variant can appear only once.",
  "Enter a positive unit cost and quantity for each item.", "Choose an active product variant.",
  "Enter a positive quantity and unit cost.", "Product variant unavailable.",
  "Enter a stock change and reason.", "Enter a valid unit cost.", "Insufficient stock.", "Not enough stock for this quantity.",
  "Lot and stock totals differ. Reconcile them before adjusting."
]);

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
function requireOwner(user) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
}
async function rpc(pool, sql, args) {
  try {
    const [rows] = await pool.execute(sql, args);
    return rows[0];
  } catch (error) {
    if (error.code === "42501") fail("Owner access is required.", 403);
    if (error.code === "P0002") fail("Stock order not found.", 404);
    if (error.code === "22023" && messages.has(error.message)) fail(error.message);
    if (["22023", "22P02", "22007", "22008", "23514", "22003"].includes(error.code)) {
      fail("Check the order details, quantities and unit costs.");
    }
    console.error("Stock workflow database error", error.code || error.name);
    fail("The stock change could not be saved. Please try again.", 500);
  }
}
async function log(pool, user, event, detail) {
  try { await activity(pool, user.id, event, detail); }
  catch (error) { console.error("Stock activity could not be recorded", error.code || error.name); }
}

async function loadStockWorkflow(pool, orders, variants) {
  const [drafts] = await pool.execute(
    "SELECT d.id,d.payload,d.state,d.created_at createdAt,d.created_by_role createdByRole,s.name supplier " +
    "FROM stock_order_drafts d LEFT JOIN suppliers s ON s.id=d.payload->>'supplierId' AND s.organization_id=d.organization_id " +
    "WHERE d.organization_id=? AND d.state IN ('draft','cancelled') ORDER BY d.created_at DESC LIMIT 300", [ORG]
  );
  const [events] = await pool.execute(
    "SELECT order_id orderId,event,actor_name actorName,actor_role actorRole,reason,created_at createdAt " +
    "FROM stock_order_history WHERE organization_id=? ORDER BY created_at,id", [ORG]
  );
  const byVariant = new Map(variants.map(row => [row.variantId, row]));
  const draftOrders = drafts.map(row => {
    const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    const items = (payload.items || []).map(item => {
      const variant = byVariant.get(item.variantId);
      return { ...item, productName: variant?.productName || "Unavailable product", sku: variant?.sku || "",
        color: variant?.color || "", size: variant?.size || "" };
    });
    return { id: row.id, supplier: row.supplier || "Not recorded", courier: payload.courier,
      dateOrdered: payload.dateOrdered, expectedArrival: payload.expectedArrival, notes: payload.notes || "",
      createdAt: row.createdAt, createdByRole: row.createdByRole, rawStatus: row.state,
      status: row.state === "draft" ? "Draft" : "Cancelled", items, totalItems: items.length,
      totalQuantity: items.reduce((sum, item) => sum + Number(item.quantity), 0) };
  });
  const histories = new Map();
  for (const event of events) {
    const list = histories.get(event.orderId) || [];
    list.push(event);
    histories.set(event.orderId, list);
  }
  return [...orders, ...draftOrders].map(order => {
    const items = (order.items || []).map(item => ({
      ...item, unitCost: item.unitCost == null ? null : Number(item.unitCost),
      lineTotal: item.unitCost == null ? null : Number(item.unitCost) * Number(item.quantity)
    }));
    return { ...order, items, totalCost: items.some(item => item.lineTotal == null) ? null :
      items.reduce((sum, item) => sum + item.lineTotal, 0), history: histories.get(order.id) || [] };
  }).sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function loadLots(pool, variantId) {
  const [variants] = await pool.execute(
    "SELECT v.id,v.sku,v.color,v.size,v.stock,p.name productName FROM product_variants v " +
    "JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id " +
    "WHERE v.organization_id=? AND v.id=?", [ORG, variantId]
  );
  if (!variants[0]) fail("Product variant not found.", 404);
  const [lots] = await pool.execute(
    "SELECT id,batch_code batchCode,source,received_at receivedAt,initial_qty initialQty,remaining_qty remainingQty," +
    "unit_cost unitCost,receipt_id receiptId FROM inventory_lots WHERE organization_id=? AND variant_id=? ORDER BY received_at,created_at,id",
    [ORG, variantId]
  );
  const units = lots.reduce((sum, lot) => sum + Number(lot.remainingQty), 0);
  const value = lots.reduce((sum, lot) => sum + Number(lot.remainingQty) * Number(lot.unitCost), 0);
  return { variant: variants[0], lots, units, value, openLots: lots.filter(lot => Number(lot.remainingQty) > 0).length,
    nextLotId: lots.find(lot => Number(lot.remainingQty) > 0)?.id || null };
}

async function createStockOrder(pool, user, body) {
  requireOwner(user);
  const row = await rpc(pool, "SELECT public.jacoh_create_stock_order(?,?::jsonb) id", [user.id, JSON.stringify(body)]);
  await log(pool, user, "inventory.stock_order_created", row.id);
  return { ok: true, id: row.id };
}
async function receiveStockOrder(pool, user, orderId, tracking) {
  requireOwner(user);
  await rpc(pool, "SELECT public.receive_stock_order(?,?,?) result", [orderId, user.id, tracking || null]);
  await log(pool, user, "inventory.stock_order_received", orderId);
  return { ok: true, id: orderId };
}
async function cancelStockOrder(pool, user, orderId, reason) {
  requireOwner(user);
  await rpc(pool, "SELECT public.cancel_stock_order(?,?,?) result", [orderId, user.id, reason || ""]);
  await log(pool, user, "inventory.stock_order_cancelled", orderId);
  return { ok: true, id: orderId };
}
async function receiveStockDirect(pool, user, productId, body) {
  requireOwner(user);
  const [variants] = await pool.execute("SELECT id FROM product_variants WHERE organization_id=? AND product_id=? AND id=?",
    [ORG, productId, body.variantId]);
  if (!variants.length) fail("Choose an active product variant.");
  await rpc(pool, "SELECT public.jacoh_receive_stock_direct(?,?,?,?,?,?,?,?) result",
    [user.id, body.variantId, body.quantity, body.unitCost, body.supplierId, body.courier, body.tracking || null, body.reference || null]);
  await log(pool, user, "stock.received", body.reference || productId);
  return { ok: true };
}
async function adjustStock(pool, user, variantId, body) {
  requireOwner(user);
  await rpc(pool, "SELECT public.jacoh_adjust_stock(?,?,?,?,?) result",
    [user.id, variantId, body.delta, body.unitCost ?? null, body.reason || ""]);
  await log(pool, user, "inventory.stock_adjusted", body.reason || "Stock adjustment");
  return { ok: true };
}

async function applyProductStockAdjustment(connection, user, variantId, delta, cost) {
  requireOwner(user);
  await rpc(connection, "SELECT public.jacoh_adjust_stock(?,?,?,?,?) result",
    [user.id, variantId, delta, cost, "Product stock update"]);
}

module.exports = { loadStockWorkflow, loadLots, createStockOrder, receiveStockOrder, cancelStockOrder, receiveStockDirect, adjustStock, applyProductStockAdjustment };
