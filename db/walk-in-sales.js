const { writeActivity } = require("./activity");
const crypto = require("node:crypto");
const { readStoreSettings } = require("./store-settings");
const { roleOf } = require("./admin-access");
const { resolveSaleVariant } = require("./products");
const { deductSale } = require("./fifo");
const { JACOH_ORGANIZATION_ID } = require("../src/organization");

const MIN_QUANTITY = 1;
const MAX_QUANTITY = 100000;
const DEFAULT_QUANTITY = 1;
const DEFAULT_DISCOUNT = 0;
const MAX_NOTES_LENGTH = 4000;
const MAX_MONEY = 2147483647;
const PAYMENT_LABELS = {
  cash: "Cash",
  cash_on_delivery: "Cash on Delivery",
  gcash: "GCash",
  maya: "Maya",
  card: "Card",
  bank_transfer: "Bank Transfer"
};

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
function wholeNumber(value, label, minimum, maximum) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    fail(label + " must be a whole number from " + minimum.toLocaleString("en-US") + " to " + maximum.toLocaleString("en-US") + ".");
  }
  return number;
}
function paymentOptions(settings) {
  return settings.payments?.cash === true ? [{ value: "cash", label: PAYMENT_LABELS.cash }] : [];
}
function parseItems(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function loadWorkspaceData(pool, settings) {
  const [saleRows] = await pool.execute(
    "SELECT s.id saleId,s.customer_id customerId,s.customer_name customerName,s.recorded_by recordedBy," +
    "s.recorded_by_name recordedByName,s.subtotal,s.discount,s.total,s.payment_method paymentMethod,s.notes,s.created_at createdAt," +
    "COALESCE(json_agg(json_build_object('itemName',i.item_name,'sku',i.sku,'selectedColor',i.selected_color," +
    "'selectedSize',i.selected_size,'quantity',i.quantity,'unitPrice',i.unit_price,'costPrice',i.cost_price," +
    "'lineTotal',i.line_total) ORDER BY i.id) FILTER (WHERE i.id IS NOT NULL),'[]'::json) items " +
    "FROM walk_in_sales s LEFT JOIN walk_in_sale_items i ON i.sale_id=s.id " +
    "GROUP BY s.id ORDER BY s.created_at DESC"
  );
  const walkInSales = saleRows.map((row) => ({
    ...row,
    paymentMethod: "cash",
    customerId: Number(row.customerId),
    recordedBy: Number(row.recordedBy),
    subtotal: Number(row.subtotal),
    discount: Number(row.discount),
    total: Number(row.total),
    items: parseItems(row.items).map((item) => ({
      ...item,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      costPrice: Number(item.costPrice),
      lineTotal: Number(item.lineTotal)
    })),
    paymentLabel: PAYMENT_LABELS.cash
  }));
  const [customerRows] = await pool.execute(
    "SELECT id customerId,full_name name,email,phone FROM customers WHERE customer_type='walk_in' ORDER BY full_name,id"
  );
  const walkInCustomers = customerRows.map((row) => ({ ...row, customerId: Number(row.customerId) }));
  const enabledPayments = paymentOptions(settings);
  const filterValues = [...new Set([...enabledPayments.map((item) => item.value), ...walkInSales.map((sale) => sale.paymentMethod)])];
  return {
    walkInSales,
    walkInCustomers,
    walkInPaymentOptions: enabledPayments,
    walkInPaymentFilters: filterValues.map((value) => ({ value, label: PAYMENT_LABELS[value] || value })),
    walkInSaleDefaults: {
      minQuantity: MIN_QUANTITY,
      maxQuantity: MAX_QUANTITY,
      maxDiscount: MAX_MONEY,
      defaultQuantity: DEFAULT_QUANTITY,
      minDiscount: DEFAULT_DISCOUNT,
      defaultDiscount: DEFAULT_DISCOUNT,
      defaultSubtotal: 0,
      notesMaxLength: MAX_NOTES_LENGTH,
      step: 1
    },
    walkInReceipt: {
      header: settings.receipt.header,
      footer: settings.receipt.footer
    }
  };
}
async function createWalkInSale(pool, user, input) {
  if (!["owner", "staff"].includes(roleOf(user))) fail("Access denied.", 403);
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("Sale details are required.");
  const customerId = wholeNumber(input.customerId, "Customer", 1, Number.MAX_SAFE_INTEGER);
  const paymentMethod = String(input.paymentMethod || "").trim();
  const notes = String(input.notes || "").trim();
  if (notes.length > MAX_NOTES_LENGTH) fail("Order notes are too long.");

  if (!Array.isArray(input.items) || !input.items.length) fail("Add at least one sale item.");
  if (input.items.length > MAX_QUANTITY) fail("There are too many sale items.");
  const itemMap = new Map();
  for (const item of input.items) {
    const variantId = String(item?.variantId || "").trim();
    if (!variantId || variantId.length > 32) fail("Choose a valid product variant.");
    const quantity = wholeNumber(item?.quantity, "Quantity", MIN_QUANTITY, MAX_QUANTITY);
    const combined = (itemMap.get(variantId) || 0) + quantity;
    if (combined > MAX_QUANTITY) fail("The combined quantity is too large.");
    itemMap.set(variantId, combined);
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const settings = await readStoreSettings(connection);
    if (paymentMethod !== "cash") fail("Walk-in sales can only be paid in cash.");
    if (!paymentOptions(settings).some((option) => option.value === paymentMethod)) {
      fail("Enable cash payments in Store Settings before recording a walk-in sale.");
    }
    const [customers] = await connection.execute(
      "SELECT id,full_name name FROM customers WHERE id=? AND customer_type='walk_in' FOR KEY SHARE",
      [customerId]
    );
    if (!customers[0]) fail("Choose an existing walk-in customer.", 404);

    const variants = [];
    for (const [variantId, quantity] of itemMap) {
      const [rows] = await connection.execute(
        "SELECT id,product_id productId FROM product_variants WHERE id=? AND organization_id=?",
        [variantId, JACOH_ORGANIZATION_ID]
      );
      if (!rows[0]) fail("A selected product variant is unavailable.", 409);
      variants.push({ variantId, productId: rows[0].productId, quantity });
    }
    variants.sort((a, b) => String(a.productId).localeCompare(String(b.productId)) || a.variantId.localeCompare(b.variantId));

    const items = [];
    let subtotal = 0;
    for (const line of variants) {
      await resolveSaleVariant(connection, line.productId, { variantId: line.variantId }, -line.quantity);
      const [rows] = await connection.execute(
        "SELECT p.seller_id sellerId,p.name itemName,p.price unitPrice,p.cost_price costPrice," +
        "v.sku,v.color selectedColor,v.size selectedSize " +
        "FROM products p JOIN product_variants v ON v.product_id=p.id AND v.organization_id=p.organization_id " +
        "WHERE p.id=? AND v.id=? AND p.organization_id=?",
        [line.productId, line.variantId, JACOH_ORGANIZATION_ID]
      );
      const product = rows[0];
      if (!product) fail("A selected product variant is unavailable.", 409);
      const unitPrice = Number(product.unitPrice);
      const lineTotal = unitPrice * line.quantity;
      if (!Number.isSafeInteger(lineTotal) || lineTotal > MAX_MONEY) fail("The sale total is too large.");
      subtotal += lineTotal;
      if (!Number.isSafeInteger(subtotal) || subtotal > MAX_MONEY) fail("The sale total is too large.");
      items.push({ ...line, ...product, unitPrice, costPrice: Number(product.costPrice), lineTotal });
    }
    const discount = wholeNumber(input.discount ?? DEFAULT_DISCOUNT, "Discount", DEFAULT_DISCOUNT, MAX_MONEY);
    if (discount > subtotal) fail("Discount cannot be greater than the sale subtotal.");
    const total = subtotal - discount;
    const saleId = "WIS-" + crypto.randomBytes(8).toString("hex").toUpperCase();
    const customerName = customers[0].name;
    const recordedByName = String(user.full_name || "Staff");

    await connection.execute(
      "INSERT INTO walk_in_sales (id,customer_id,customer_name,recorded_by,recorded_by_name,subtotal,discount,total,payment_method,notes) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?)",
      [saleId, customerId, customerName, user.id, recordedByName, subtotal, discount, total, paymentMethod, notes]
    );
    for (const item of items) {
      const [savedItem] = await connection.execute(
        "INSERT INTO walk_in_sale_items (sale_id,product_id,variant_id,sku,item_name,selected_size,selected_color,unit_price,cost_price,quantity,line_total) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
        [saleId, item.productId, item.variantId, item.sku, item.itemName, item.selectedSize, item.selectedColor, item.unitPrice, item.costPrice, item.quantity, item.lineTotal]
      );
      await deductSale(connection, "walk_in", savedItem.insertId, user.id);
    }
    await writeActivity(connection, user.id, "walk_in_sale.saved", `${saleId} · ₱${Number(total).toLocaleString("en-PH")}`);
    await connection.commit();
    return {
      saleId, customerName, recordedByName, subtotal, discount, total,
      paymentMethod, paymentLabel: PAYMENT_LABELS[paymentMethod] || paymentMethod,
      items: items.map((item) => ({
        itemName: item.itemName, sku: item.sku, selectedColor: item.selectedColor,
        selectedSize: item.selectedSize, quantity: item.quantity,
        unitPrice: item.unitPrice, lineTotal: item.lineTotal
      }))
    };
  } catch (error) {
    await connection.rollback();
    if (error.code === "ER_DUP_ENTRY" || error.code === "23505") fail("A sale could not be saved because its ID already exists. Please try again.", 409);
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  MIN_QUANTITY,
  MAX_QUANTITY,
  DEFAULT_QUANTITY,
  DEFAULT_DISCOUNT,
  MAX_NOTES_LENGTH,
  PAYMENT_LABELS,
  paymentOptions,
  loadWorkspaceData,
  createWalkInSale
};
