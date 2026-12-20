const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const {
  json, fail, issueCsrf, validateCsrf, readJson, readBuffer, text, email, password, safeUser,
  currentUser, startSession, endSession, activity, requireUser, randomToken, digest, clearCookie, SESSION_COOKIE, expiryDate
} = require("./security");
const paymongo = require("./paymongo");
const refunds = require("../db/refunds");
const { imageKind } = require("./image-kind");
const { readRefundEvidence } = require("./refund-upload");
const productData = require("../db/products");
const fifo = require("../db/fifo");
const customerDirectoryData = require("../db/customer-directory");
const walkInSalesData = require("../db/walk-in-sales");
const salesHistoryData = require("../db/sales-history");
let inventoryData;
function inventoryDataLayer() {
  if (!inventoryData) inventoryData = require("../db/inventory");
  return inventoryData;
}
const { readStoreSettings, saveStoreSettings } = require("../db/store-settings");
const dailySalesSummaryData = require("../db/daily-sales-summary");
const activityData = require("../db/activity");
const { roleOf, workspaceAccess, canCallAdminApi, ADMIN_PASSWORD_POLICY } = require("../db/admin-access");
const { phoneNumber, deliveryAddress } = require("./customer-address");
const { JACOH_ORGANIZATION_ID } = require("./organization");
const olapCube = require("./olap-cube");

const MAX_ADMIN_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024;
const validStatuses = new Set(["awaiting_payment", "to_pack", "processing", "ready_to_ship", "out_for_delivery", "completed", "cancelled"]);
const transitions = {
  to_pack: ["processing", "cancelled"], processing: ["ready_to_ship", "out_for_delivery", "cancelled"],
  ready_to_ship: ["out_for_delivery", "cancelled"], out_for_delivery: ["completed"],
  completed: [], cancelled: []
};
const statusLabels = { awaiting_payment: "Awaiting payment", to_pack: "To pack", processing: "Processing", ready_to_ship: "Ready to ship", out_for_delivery: "Out for delivery", completed: "Completed", cancelled: "Cancelled" };
const adminOrderStatusGroups = [
  { value: "placed", label: "Placed", statuses: ["awaiting_payment", "to_pack"] },
  { value: "packed", label: "Packed", statuses: ["processing"] },
  { value: "ready_to_ship", label: "Ready to Ship", statuses: ["ready_to_ship"] },
  { value: "out_for_delivery", label: "Out for Delivery", statuses: ["out_for_delivery"] },
  { value: "delivered", label: "Delivered", statuses: ["completed"] },
  { value: "cancelled", label: "Cancelled", statuses: ["cancelled"] }
];
const adminOrderStatusByRaw = Object.fromEntries(adminOrderStatusGroups.flatMap(group => group.statuses.map(status => [status, group.value])));
const adminOrderStatusLabelByRaw = Object.fromEntries(adminOrderStatusGroups.flatMap(group => group.statuses.map(status => [status, group.label])));
function adminOrderActions(status) {
  const actions = [];
  if (status === "to_pack") actions.push({ action: "advance-order", nextStatus: "processing", label: "MARK PACKED ↗" });
  if (["processing", "ready_to_ship"].includes(status)) actions.push({ action: "advance-order", nextStatus: "out_for_delivery", requiresTracking: true, label: "MARK SHIPPED ↗" });
  if (status === "out_for_delivery") actions.push({ action: "advance-order", nextStatus: "completed", label: "MARK DELIVERED ↗" });
  if (["to_pack", "processing", "ready_to_ship"].includes(status)) actions.push({ action: "cancel-order", label: "CANCEL ORDER" });
  if (!["out_for_delivery", "completed", "cancelled"].includes(status)) actions.push({ action: "edit-order-delivery", label: "CHANGE COURIER" });
  return actions;
}
// Keep legacy IDs for displaying existing orders. New customer choices come from Owner Store Settings.
const legacyLogisticsProviders = [
  { id: "jnt", name: "J&T Express" }, { id: "lbc", name: "LBC Express" }, { id: "flash", name: "Flash Express" },
  { id: "ninjavan", name: "Ninja Van" }, { id: "lalamove", name: "Lalamove" }
];
const logisticsName = (value) => {
  const provider = String(value || "").trim();
  if (!provider) return "";
  return legacyLogisticsProviders.find((item) => item.id.toLowerCase() === provider.toLowerCase())?.name || provider;
};
function courierOptionId(name) {
  const value = String(name || "").trim();
  const legacy = legacyLogisticsProviders.find((item) => item.name.toLowerCase() === value.toLowerCase());
  if (legacy) return legacy.id;
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "courier";
  const suffix = crypto.createHash("sha256").update(value.toLowerCase()).digest("hex").slice(0, 8);
  return slug + "-" + suffix;
}
function checkoutCourierOptions(settings) {
  return (Array.isArray(settings?.couriers) ? settings.couriers : []).map((courier) => ({
    id: courierOptionId(courier.name), name: String(courier.name),
    shippingFee: Number(courier.shippingFee) || 0, estimatedDays: Number(courier.estimatedDays) || 0
  }));
}
function findCheckoutCourier(settings, value) {
  const requested = String(value || "").trim().toLowerCase();
  return checkoutCourierOptions(settings).find((courier) =>
    courier.name.toLowerCase() === requested || courier.id.toLowerCase() === requested
  ) || null;
}
const paymentChannelSettings = { gcash: "gcash", paymaya: "maya", card: "card" };
const checkoutPaymentLabels = { gcash: "GCash", paymaya: "Maya", card: "Card" };
function checkoutPaymentMethods(settings, configuration) {
  return (configuration.methods || []).filter((method) => {
    if (method === "qrph") return settings.payments?.qrph === true || settings.payments?.bank_transfer === true;
    const setting = paymentChannelSettings[method];
    return Boolean(setting && settings.payments?.[setting] === true);
  });
}
// Automatic penalty: a cash-on-delivery order cancelled while out for delivery suspends the customer's account.
const AUTO_SUSPENSION_MONTHS = 3;
const CUSTOMER_CANCELLABLE = ["to_pack", "processing", "ready_to_ship", "out_for_delivery"];
const timingHash = bcrypt.hashSync(crypto.randomBytes(24).toString("hex"), 12);

const passwordResetRequestMessage = "If a customer account exists for that email, password reset instructions are on the way.";
const passwordResetUnavailableMessage = "Password reset is temporarily unavailable. Please try again later.";

function customerCartItems(value) {
  if (!Array.isArray(value) || value.length > 30) throw Object.assign(new Error("Your bag is empty or invalid."), { statusCode: 400 });
  const items = new Map();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw Object.assign(new Error("Your bag is empty or invalid."), { statusCode: 400 });
    const id = text(item.id, 64, "Product");
    const size = text(item.size, 24, "Size");
    const color = text(item.color, 64, "Color");
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw Object.assign(new Error("Each quantity must be between one and ten."), { statusCode: 400 });
    const key = JSON.stringify([id, size, color]);
    const existing = items.get(key);
    if (existing) {
      if (existing.quantity + quantity > 10) throw Object.assign(new Error("Each quantity must be between one and ten."), { statusCode: 400 });
      existing.quantity += quantity;
    } else {
      items.set(key, { id, size, color, quantity });
    }
  }
  return Array.from(items.values());
}

function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

async function sendCustomerPasswordResetEmail(address, customerName, token) {
  const gmailUser = String(process.env.GMAIL_USER || "").trim();
  const appPassword = String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  if (!gmailUser || !appPassword) throw new Error("Gmail SMTP is not configured.");
  const appUrl = new URL(process.env.APP_URL || "https://jacoh.vercel.app");
  if (appUrl.protocol !== "https:" && appUrl.hostname !== "localhost") throw new Error("APP_URL must use HTTPS.");
  const resetUrl = appUrl.origin + "/reset-password#token=" + encodeURIComponent(token);
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: gmailUser, pass: appPassword },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000
  });
  try {
    await transporter.sendMail({
      from: `"JACOH" <${gmailUser}>`,
      to: address,
      subject: "Reset your JACOH customer password",
      html: "<p>Hi " + htmlEscape(customerName || "there") + ",</p><p>Use the secure link below to choose a new password for your JACOH customer account. The link expires in one hour and can only be used once.</p><p><a href=\"" + resetUrl + "\">RESET PASSWORD</a></p><p>If you did not request this, you can ignore this email.</p>",
      text: "Use this secure link to reset your JACOH customer account password. It expires in one hour and can only be used once: " + resetUrl + "\n\nIf you did not request this, you can ignore this email."
    });
  } finally {
    transporter.close();
  }
}


function parsed(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try { return JSON.parse(value); } catch { return []; }
}

async function assignInquiryStaff(pool, productId, signedIn) {
  if (productId) {
    const [productRows] = await pool.execute(
      `SELECT u.id,u.full_name name FROM products p JOIN users u ON u.id=p.seller_id
       WHERE p.id=? AND p.active=1 AND u.active=1 LIMIT 1`, [productId]
    );
    if (productRows[0]) return productRows[0];
  }
  if (!productId && signedIn?.account_type === "seller") return { id: signedIn.id, name: signedIn.full_name };
  const [sellerRows] = await pool.execute(
    `SELECT u.id,u.full_name name FROM users u WHERE u.account_type='seller' AND u.active=1
     ORDER BY (SELECT COUNT(*) FROM inquiries i WHERE i.seller_id=u.id AND i.status<>'resolved'),u.id LIMIT 1`
  );
  if (sellerRows[0]) return sellerRows[0];
  const [ownerRows] = await pool.execute("SELECT id,full_name name FROM users WHERE account_type='owner' AND active=1 ORDER BY id LIMIT 1");
  return ownerRows[0] || null;
}

async function activeCustomerSuspension(pool, address) {
  const [rows] = await pool.execute(
    `SELECT ca.suspended_until suspensionUntil,ca.permanent
     FROM users u JOIN customer_account_suspensions ca ON ca.user_id=u.id
     WHERE u.email=? AND u.account_type='customer'
       AND (ca.permanent=1 OR ca.suspended_until IS NULL OR ca.suspended_until>now()) LIMIT 1`,
    [address]
  );
  return rows[0] || null;
}

function publicName(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Customer";
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}


function productInput(body, stockDefault) {
  const name = text(body.name, 160, "Product name");
  const sku = text(body.sku, 64, "SKU").toUpperCase();
  const category = text(body.category, 48, "Category");
  const color = text(body.color, 64, "Color");
  const description = text(body.description || "", 4000, "Description", false);
  const image = text(body.image || "/assets/jacoh-mark.svg", 500, "Image", false);
  const price = Number(body.price);
  const stock = body.stock === undefined ? stockDefault : Number(body.stock);
  const sizes = Array.isArray(body.sizes) ? body.sizes.map((item) => text(item, 24, "Size")) : [];
  if (Array.isArray(body.colors) && body.colors.some((item) => !item || typeof item !== "object" || Array.isArray(item))) throw Object.assign(new Error("Each color option must be a valid color entry."), { statusCode: 400 });
  const colors = Array.isArray(body.colors) ? body.colors.map((item) => ({ name: text(item.name, 64, "Color"), hex: /^#[0-9a-f]{6}$/i.test(item.hex) ? item.hex : "#d9ff3f" })) : [];
  if (!Number.isInteger(price) || price < 1 || price > 10000000) throw Object.assign(new Error("Enter a valid price in pesos."), { statusCode: 400 });
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw Object.assign(new Error("Enter a valid stock count."), { statusCode: 400 });
  if (!sizes.length || sizes.length > 12 || !colors.length || colors.length > 12) throw Object.assign(new Error("Add at least one size and one color."), { statusCode: 400 });
  const safeLocalImage = (/^\/(?:assets|manus-storage)\/[a-z0-9._/-]+$/i.test(image) && !image.split("/").includes("..")) || /^\/api\/uploads\/[a-f0-9]{32}$/.test(image);
  if ((!safeLocalImage && !/^https:\/\//i.test(image)) || image.startsWith("//") || /^(javascript|data):/i.test(image)) throw Object.assign(new Error("Use a managed image path or an HTTPS image URL."), { statusCode: 400 });
  return { name, sku, category, color, description, image, price, stock, sizes, colors };
}

// Owner and all staff (seller) accounts work as one team and see the same store data.
const sharesStoreData = (user) => Boolean(roleOf(user));

function addMonthsUTC(date, months) {
  const result = new Date(date.getTime()); const day = result.getUTCDate();
  result.setUTCDate(1); result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

// Suspends the customer who owns `orderId` for AUTO_SUSPENSION_MONTHS. Runs on a transaction connection.
// Never shortens an existing longer or permanent suspension. Guest checkouts (no account) cannot be suspended.
async function applyAutoSuspension(db, orderId, actorId) {
  const [orderRows] = await db.execute("SELECT c.user_id,c.email FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=? LIMIT 1", [orderId]);
  const row = orderRows[0];
  if (!row) return { applied: false, reason: "customer_not_found" };
  let userId = row.user_id ? Number(row.user_id) : null;
  if (!userId) {
    const [accounts] = await db.execute("SELECT id FROM users WHERE email=? AND account_type='customer' LIMIT 1", [row.email]);
    userId = accounts[0] ? Number(accounts[0].id) : null;
  }
  if (!userId) return { applied: false, reason: "guest_checkout" };
  const untilDate = addMonthsUTC(new Date(), AUTO_SUSPENSION_MONTHS);
  const until = untilDate.toISOString().slice(0, 19).replace("T", " ");
  const [existing] = await db.execute("SELECT permanent,suspended_until FROM customer_account_suspensions WHERE user_id=? LIMIT 1", [userId]);
  if (existing[0] && (Number(existing[0].permanent) === 1 || (existing[0].suspended_until && new Date(existing[0].suspended_until) > untilDate))) {
    return { applied: false, reason: "already_suspended", email: row.email };
  }
  const [owners] = await db.execute("SELECT id FROM users WHERE account_type='owner' AND active=1 ORDER BY id LIMIT 1");
  const suspendedBy = owners[0] ? Number(owners[0].id) : Number(actorId);
  const reason = `Automatic: cash-on-delivery order ${orderId} was cancelled while out for delivery. ${AUTO_SUSPENSION_MONTHS}-month suspension.`;
  await db.execute(
    `INSERT INTO customer_account_suspensions (user_id,suspended_by,reason,permanent,suspended_until)
     VALUES (?,?,?,0,?) ON CONFLICT (user_id) DO UPDATE SET suspended_by=EXCLUDED.suspended_by,reason=EXCLUDED.reason,permanent=EXCLUDED.permanent,suspended_until=EXCLUDED.suspended_until,created_at=now()`,
    [userId, suspendedBy, reason, until]
  );
  await db.execute("DELETE FROM sessions WHERE user_id=?", [userId]);
  await activity(db, actorId, "customer.account_auto_suspended", `${row.email} · until ${until} · ${reason}`);
  return { applied: true, until, email: row.email };
}

function transactionScopeFromUrl(url) {
  const requested = url?.searchParams.get("transactions");
  if (requested && !["live", "demo"].includes(requested)) {
    throw Object.assign(new Error("Choose live or demo transactions."), { statusCode: 400 });
  }
  return requested || (paymongo.paymentConfiguration().enabled && paymongo.paymentConfiguration().testMode ? "demo" : "live");
}

function transactionCondition(scope, alias = "o") {
  if (!["live", "demo", "all"].includes(scope)) throw Object.assign(new Error("Invalid transaction scope."), { statusCode: 400 });
  if (!["o", "so"].includes(alias)) throw new Error("Invalid order alias.");
  if (scope === "all") return "1=1";
  return alias + ".id " + (scope === "demo" ? "LIKE" : "NOT LIKE") + " 'JH-TEST-%'";
}

async function scopedOrderRows(pool, user, limit = 5000, transactionScope = null) {
  const teamWide = sharesStoreData(user);
  const params = teamWide ? [] : [user.id];
  const scope = (teamWide ? "" : " AND oi.seller_id=?") + (transactionScope ? " AND " + transactionCondition(transactionScope) : "");
  const amount = teamWide ? "o.total" : "SUM(oi.unit_price*oi.quantity)";
  const [rows] = await pool.execute(
    `SELECT o.id,o.status,o.payment_method paymentMethod,o.payment_status paymentStatus,o.logistics_provider logisticsProvider,o.courier_name courierName,o.tracking_number trackingNumber,${amount} total,o.created_at,c.full_name customer_name,c.email,c.phone,c.address,c.city,c.postal_code,
       string_agg(DISTINCT oi.item_name, ', ' ORDER BY oi.item_name) items,
       SUM(oi.quantity) item_quantity
     FROM orders o JOIN customers c ON c.id=o.customer_id JOIN order_items oi ON oi.order_id=o.id
     WHERE 1=1${scope} GROUP BY o.id,o.status,o.payment_method,o.payment_status,o.logistics_provider,o.courier_name,o.tracking_number,o.subtotal,o.delivery_fee,o.total,o.created_at,c.full_name,c.email,c.phone,c.address,c.city,c.postal_code
     ORDER BY o.created_at DESC LIMIT ${Math.min(5000, Math.max(1, Number(limit) || 5000))}`,
    params
  );
  return rows.map((row) => {
    const displayCourier = row.courierName || logisticsName(row.logisticsProvider);
    return {
      ...row, statusLabel: statusLabels[row.status], adminStatusKey: adminOrderStatusByRaw[row.status] || "placed",
      adminStatusLabel: adminOrderStatusLabelByRaw[row.status] || statusLabels[row.status],
      logisticsName: displayCourier, courierName: displayCourier,
      trackingNumber: row.trackingNumber || "", total: Number(row.total), itemQuantity: Number(row.item_quantity),
      paymentLabel: row.paymentMethod === "cash_on_delivery" ? "COD · DUE ON DELIVERY" : row.paymentStatus === "paid" ? "PAID ONLINE" : "PAYMENT PENDING",
      paymentMethodLabel: row.paymentMethod === "cash_on_delivery" ? "Cash on delivery" : row.paymentMethod === "paymongo" ? "Online payment" : String(row.paymentMethod || "Online payment"),
      actions: adminOrderActions(row.status)
    };
  });
}


const REPORT_PERIOD_OPTIONS = [
  { value: "all", label: "All time" }, { value: "month", label: "Month" },
  { value: "year", label: "Year" }, { value: "custom", label: "Custom dates" }
];
const REPORT_BREAKDOWNS = [
  { value: "date", label: "Date" }, { value: "product", label: "Product" },
  { value: "category", label: "Category" }, { value: "payment_method", label: "Payment method" },
  { value: "channel", label: "Channel (Online/Walk-in)" }, { value: "courier", label: "Courier" },
  { value: "size", label: "Size" }, { value: "color", label: "Color" }
];
const REPORT_GROUP_EXPRESSIONS = {
  date: { key: "(created_at AT TIME ZONE 'Asia/Manila')::date::text", label: "to_char((created_at AT TIME ZONE 'Asia/Manila')::date,'YYYY-MM-DD')", group: "(created_at AT TIME ZONE 'Asia/Manila')::date" },
  product: { key: "product_id", label: "product_name", group: "product_id,product_name" },
  category: { key: "category", label: "category", group: "category" },
  payment_method: { key: "payment_method", label: "payment_method", group: "payment_method" },
  channel: { key: "channel", label: "channel", group: "channel" },
  courier: { key: "courier", label: "courier", group: "courier" },
  size: { key: "size", label: "size", group: "size" },
  color: { key: "color", label: "color", group: "color" }
};
function completedSalesCteSql() {
  return "WITH completed_sale_lines AS (SELECT l.transaction_id,l.created_at,l.channel,CASE WHEN l.channel='Walk-in' THEN 'cash' ELSE l.payment_method END payment_method,l.courier,l.product_id,l.product_name,l.category,l.size,l.color,CASE WHEN r.id IS NULL THEN l.units_sold ELSE 0::bigint END units_sold,CASE WHEN r.id IS NULL THEN l.revenue ELSE 0::numeric END revenue,l.revenue gross_revenue,CASE WHEN r.id IS NULL THEN l.gross_profit ELSE 0 END gross_profit,COALESCE(r.amount,0) refund_amount,l.uses_estimated_cost FROM public.jacoh_reporting_sale_lines l JOIN public.products p ON p.id::text=l.product_id LEFT JOIN public.jacoh_refund_requests r ON l.transaction_id='online:'||r.order_id AND r.organization_id='" + JACOH_ORGANIZATION_ID + "'::uuid AND r.status='approved' WHERE p.organization_id='" + JACOH_ORGANIZATION_ID + "'::uuid), completed_sales AS (" +
    " SELECT transaction_id,created_at,channel,payment_method,courier,COALESCE(SUM(revenue),0)::numeric revenue,COALESCE(SUM(gross_revenue),0)::numeric gross_revenue," +
    " COALESCE(SUM(gross_profit),0)::numeric gross_profit,COALESCE(MAX(refund_amount),0)::numeric refund_amount,COALESCE(SUM(units_sold),0)::bigint units_sold,bool_or(uses_estimated_cost) uses_estimated_cost" +
    " FROM completed_sale_lines GROUP BY transaction_id,created_at,channel,payment_method,courier)";
}
function isValidReportDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const parts = String(value).split("-").map(Number);
  if (parts[0] < 1) return false;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}
function reportDateInput(value, fallback, label) {
  if (!value) return fallback;
  const result = String(value).trim();
  if (!isValidReportDate(result)) throw Object.assign(new Error("Enter a valid " + label + " date."), { statusCode: 400 });
  return result;
}
async function resolveOwnerReportPeriod(pool, rawPeriod, rawValue, rawFrom, rawTo) {
  const period = String(rawPeriod || "all");
  if (!["all", "month", "year", "custom"].includes(period)) throw Object.assign(new Error("Choose a valid report period."), { statusCode: 400 });
  const [dateRows] = await pool.execute(
    "SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text today," +
    "COALESCE((SELECT MIN((l.created_at AT TIME ZONE 'Asia/Manila')::date)::text FROM public.jacoh_completed_sale_lines l JOIN public.products p ON p.id::text=l.product_id WHERE p.organization_id='" + JACOH_ORGANIZATION_ID + "'::uuid)," +
    "(now() AT TIME ZONE 'Asia/Manila')::date::text) earliest_date"
  );
  const today = String(dateRows[0]?.today || "");
  const earliest = String(dateRows[0]?.earliest_date || today).slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const currentYear = Number(today.slice(0, 4));
  const firstYear = Math.min(currentYear, Number(earliest.slice(0, 4)) || currentYear);
  const yearOptions = Array.from({ length: currentYear - firstYear + 1 }, (_, index) => String(firstYear + index));
  const value = String(rawValue || (period === "month" ? currentMonth : period === "year" ? currentYear : ""));
  let from;
  let to;
  if (period === "all") {
    from = null;
    to = null;
  } else if (period === "custom") {
    if (!rawFrom || !rawTo) throw Object.assign(new Error("Choose both report dates."), { statusCode: 400 });
    from = reportDateInput(rawFrom, null, "from");
    to = reportDateInput(rawTo, null, "to");
    if (from > to) throw Object.assign(new Error("The From date must be on or before the To date."), { statusCode: 400 });
  } else if (period === "month") {
    if (!/^\d{4}-\d{2}$/.test(value)) throw Object.assign(new Error("Choose a valid report month."), { statusCode: 400 });
    const [year, month] = value.split("-").map(Number);
    if (month < 1 || month > 12 || value > currentMonth) throw Object.assign(new Error("Choose a month through the current month."), { statusCode: 400 });
    from = value + "-01";
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    to = value === currentMonth ? today : value + "-" + String(lastDay).padStart(2, "0");
  } else {
    if (!/^\d{4}$/.test(value)) throw Object.assign(new Error("Choose a valid report year."), { statusCode: 400 });
    const year = Number(value);
    if (year < firstYear || year > currentYear) throw Object.assign(new Error("Choose a year with available data through the current year."), { statusCode: 400 });
    from = value + "-01-01";
    to = year === currentYear ? today : value + "-12-31";
  }
  return { period, value, from, to, yearOptions, currentMonth, currentYear };
}
async function loadOwnerReportsData(pool, rawFrom, rawTo, rawBreakdown, period = "month") {
  const [dateRows] = await pool.execute("SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text today,date_trunc('month',now() AT TIME ZONE 'Asia/Manila')::date::text month_start");
  const from = period === "all" ? null : reportDateInput(rawFrom, String(dateRows[0].month_start).slice(0, 10), "from");
  const to = period === "all" ? null : reportDateInput(rawTo, String(dateRows[0].today).slice(0, 10), "to");
  if (from && to && from > to) throw Object.assign(new Error("The From date must be on or before the To date."), { statusCode: 400 });
  const breakdown = REPORT_BREAKDOWNS.find(item => item.value === rawBreakdown) || (rawBreakdown ? null : REPORT_BREAKDOWNS[0]);
  if (!breakdown) throw Object.assign(new Error("Choose a valid report breakdown."), { statusCode: 400 });
  const salesCte = completedSalesCteSql();
  const dateWhere = " WHERE (?::date IS NULL OR created_at>=(?::date::timestamp AT TIME ZONE 'Asia/Manila')) AND (?::date IS NULL OR created_at<((?::date+INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Manila'))";
  const dateParams = [from, from, to, to];
  const [summaryRows] = await pool.execute(
    salesCte + " SELECT COUNT(transaction_id) FILTER (WHERE units_sold>0)::int completed_sales,COALESCE(SUM(revenue),0)::numeric revenue,COALESCE(SUM(gross_revenue),0)::numeric gross_revenue," +
    "COALESCE(SUM(gross_profit),0)::numeric gross_profit,COALESCE(SUM(refund_amount),0)::numeric refund_amount,COALESCE(SUM(units_sold),0)::bigint units_sold,COUNT(*) FILTER(WHERE uses_estimated_cost)::int estimated_sales " +
    "FROM completed_sales" + dateWhere,
    dateParams
  );
  const dateSpan = from && to ? (Date.parse(to) - Date.parse(from)) / 86400000 : Infinity;
  const dateGroup = period === "all" || dateSpan > 730 ? "year" : period === "year" || dateSpan > 31 ? "month" : "day";
  const group = breakdown.value === "date" && dateGroup === "year"
    ? {
      key: "to_char(date_trunc('year',created_at AT TIME ZONE 'Asia/Manila'),'YYYY')",
      label: "to_char(date_trunc('year',created_at AT TIME ZONE 'Asia/Manila'),'YYYY')",
      group: "date_trunc('year',created_at AT TIME ZONE 'Asia/Manila')"
    }
    : breakdown.value === "date" && dateGroup === "month"
    ? {
      key: "to_char(date_trunc('month',created_at AT TIME ZONE 'Asia/Manila'),'YYYY-MM')",
      label: "to_char(date_trunc('month',created_at AT TIME ZONE 'Asia/Manila'),'Mon YYYY')",
      group: "date_trunc('month',created_at AT TIME ZONE 'Asia/Manila')"
    }
    : REPORT_GROUP_EXPRESSIONS[breakdown.value];
  const [rawBreakdownRows] = await pool.execute(
    salesCte + " SELECT " + group.key + " AS group_key," + group.label + " AS group_label," +
    "COALESCE(SUM(units_sold),0)::bigint units_sold,COALESCE(SUM(revenue),0)::numeric revenue,COALESCE(SUM(gross_revenue),0)::numeric gross_revenue," +
    "COALESCE(SUM(gross_profit),0)::numeric gross_profit FROM completed_sale_lines" + dateWhere +
    " GROUP BY " + group.group + (breakdown.value === "date" ? " ORDER BY group_key ASC" : " ORDER BY revenue DESC,group_label"),
    dateParams
  );
  const breakdownRows = rawBreakdownRows.map(row => {
    let label = String(row.group_label ?? "Not recorded");
    if (breakdown.value === "payment_method") label = walkInSalesData.PAYMENT_LABELS[label] || label;
    if (breakdown.value === "courier") label = logisticsName(label) || label;
    return {
      key: String(row.group_key ?? ""), label, unitsSold: Number(row.units_sold),
      revenue: Number(row.revenue), netRevenue: Number(row.revenue), grossRevenue: Number(row.gross_revenue), grossProfit: Number(row.gross_profit)
    };
  });
  const [topRows] = await pool.execute(
    salesCte + " SELECT product_id,product_name,COALESCE(SUM(units_sold),0)::bigint units_sold," +
    "COALESCE(SUM(revenue),0)::numeric revenue FROM completed_sale_lines" + dateWhere +
    " GROUP BY product_id,product_name ORDER BY revenue DESC,units_sold DESC,product_name LIMIT 5",
    dateParams
  );
  const [staffRows] = await pool.execute(
    "SELECT u.id,u.full_name staff,COUNT(s.id)::int sale_count,COALESCE(SUM(s.total),0)::numeric revenue " +
    "FROM users u LEFT JOIN walk_in_sales s ON s.recorded_by=u.id AND (?::date IS NULL OR s.created_at>=(?::date::timestamp AT TIME ZONE 'Asia/Manila')) AND (?::date IS NULL OR s.created_at<((?::date+INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Manila')) " +
    "AND EXISTS(SELECT 1 FROM walk_in_sale_items i JOIN products p ON p.id=i.product_id WHERE i.sale_id=s.id AND p.organization_id=?::uuid) " +
    "WHERE EXISTS(SELECT 1 FROM organization_memberships m WHERE m.user_id=u.id AND m.organization_id=?::uuid AND m.role IN ('owner','staff','seller')) GROUP BY u.id ORDER BY sale_count DESC,revenue DESC,u.full_name",
    [...dateParams, JACOH_ORGANIZATION_ID, JACOH_ORGANIZATION_ID]
  );
  const settings = await readStoreSettings(pool);
  const inventory = await inventoryDataLayer().loadInventory(pool, settings);
  const inventoryRows = inventory.inventoryVariants || [];
  const inventoryHealth = inventoryRows.reduce((summary, item) => {
    summary.totalUnits += Number(item.stock) || 0;
    if (item.status === "Low Stock") summary.lowStockCount += 1;
    if (item.status === "Out of Stock") summary.outOfStockCount += 1;
    return summary;
  }, { totalUnits: 0, lowStockCount: 0, outOfStockCount: 0 });
  const summary = summaryRows[0] || {};
  return {
    from, to, breakdown: breakdown.value, breakdownLabel: breakdown.value === "date" ? (dateGroup === "year" ? "Year" : dateGroup === "month" ? "Month" : "Date") : breakdown.label,
    breakdownOptions: REPORT_BREAKDOWNS,
    metrics: {
      revenue: Number(summary.revenue || 0), netRevenue: Number(summary.revenue || 0), grossRevenue: Number(summary.gross_revenue || 0), grossProfit: Number(summary.gross_profit || 0),
      refundAmount: Number(summary.refund_amount || 0),
      completedSales: Number(summary.completed_sales || 0), unitsSold: Number(summary.units_sold || 0),
      estimatedSales: Number(summary.estimated_sales || 0)
    },
    breakdownRows,
    chartRows: breakdown.value === "date" ? breakdownRows.slice(0, 31) : breakdownRows.slice(0, 10),
    topPerformers: topRows.map(row => ({
      productId: row.product_id, productName: row.product_name,
      unitsSold: Number(row.units_sold), revenue: Number(row.revenue)
    })),
    inventoryHealth, inventoryRows,
    staffPerformance: staffRows.map(row => ({
      id: row.id, staff: row.staff, sales: Number(row.sale_count), revenue: Number(row.revenue)
    }))
  };
}

async function dashboardDataVersion(pool) {
  const [[row]] = await pool.execute(
    "SELECT jsonb_build_array(" +
      "COALESCE((SELECT MAX(id) FROM activity_logs),0)," +
      "COALESCE((SELECT MAX(updated_at) FROM products),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM product_variants),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM admin_profile_photos),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM orders),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(created_at) FROM stock_movements),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM customers),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM inquiries),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM product_review_entries),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM customer_account_suspensions),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM users),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(updated_at) FROM store_settings),'epoch'::timestamptz)," +
      "COALESCE((SELECT MAX(created_at) FROM walk_in_sales),'epoch'::timestamptz)," +
      "COALESCE((SELECT greatest(MAX(requested_at),MAX(decided_at),MAX(payout_confirmed_at)) FROM jacoh_refund_requests WHERE organization_id='" + JACOH_ORGANIZATION_ID + "'::uuid),'epoch'::timestamptz)" +
    ")::text AS version"
  );
  return String(row?.version || "[]");
}

async function loadOwnerDashboardData(pool, selectedPeriod) {
  const period = ["today", "week", "month"].includes(selectedPeriod) ? selectedPeriod : "today";
  const [clockRows] = await pool.execute(
    "SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text today," +
    "date_trunc('week',now() AT TIME ZONE 'Asia/Manila')::date::text week_start," +
    "date_trunc('month',now() AT TIME ZONE 'Asia/Manila')::date::text month_start"
  );
  const today = String(clockRows[0]?.today || "");
  const weekStart = String(clockRows[0]?.week_start || today);
  const monthStart = String(clockRows[0]?.month_start || today);
  const from = period === "today" ? today : period === "week" ? weekStart : monthStart;
  const to = today;
  const granularity = period === "week" ? "weekday" : "day";
  const salesCte = completedSalesCteSql();
  const startTime = "(?::date::timestamp AT TIME ZONE 'Asia/Manila')";
  const endTime = "((?::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Manila')";
  const summaryQuery = salesCte + " SELECT COUNT(transaction_id) FILTER (WHERE units_sold>0) transactions,COALESCE(SUM(revenue),0) revenue,COALESCE(SUM(gross_revenue),0) gross_revenue," +
    "COALESCE(SUM(gross_profit),0) gross_profit,COALESCE(SUM(refund_amount),0) refund_amount,COALESCE(SUM(units_sold),0)::bigint items_sold,COUNT(*) FILTER(WHERE uses_estimated_cost)::int estimated_sales " +
    "FROM completed_sales WHERE created_at>=" + startTime + " AND created_at<" + endTime;
  const todayQuery = salesCte + " SELECT COUNT(transaction_id) FILTER (WHERE units_sold>0) transactions,COALESCE(SUM(revenue),0) revenue,COALESCE(SUM(gross_revenue),0) gross_revenue," +
    "COALESCE(SUM(gross_profit),0) gross_profit,COALESCE(SUM(refund_amount),0) refund_amount,COALESCE(SUM(units_sold),0)::bigint items_sold,COUNT(*) FILTER(WHERE uses_estimated_cost)::int estimated_sales " +
    "FROM completed_sales WHERE created_at>=" + startTime + " AND created_at<" + endTime;
  const chartQuery = salesCte + ", calendar AS (SELECT generate_series(?::date,?::date,INTERVAL '1 day')::date sales_date) " +
    "SELECT calendar.sales_date::text sales_date,COALESCE(SUM(s.revenue),0) revenue FROM calendar " +
    "LEFT JOIN completed_sales s ON s.created_at >= (calendar.sales_date::timestamp AT TIME ZONE 'Asia/Manila') " +
    "AND s.created_at < ((calendar.sales_date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Manila') AND calendar.sales_date <= ?::date " +
    "GROUP BY calendar.sales_date ORDER BY calendar.sales_date";
  const chartTo = period === "week" ? new Date(Date.parse(weekStart + "T00:00:00Z") + 6 * 86400000).toISOString().slice(0,10) : to;
  const chartParams = [from, chartTo, to];
  const categoryQuery = salesCte + " SELECT category,COALESCE(SUM(units_sold),0)::bigint units_sold FROM completed_sale_lines " +
    "WHERE created_at>=" + startTime + " AND created_at<" + endTime + " GROUP BY category ORDER BY units_sold DESC,category";
  const productQuery = salesCte + " SELECT product_id,product_name name,COALESCE(SUM(units_sold),0)::bigint units_sold FROM completed_sale_lines " +
    "WHERE created_at>=" + startTime + " AND created_at<" + endTime + " GROUP BY product_id,product_name ORDER BY units_sold DESC,product_name LIMIT 5";
  const recentQuery = "SELECT id,customer_name,created_at,channel,total,status FROM (" +
    "SELECT o.id,COALESCE(rd.customer_name,c.full_name) customer_name,o.created_at,'Online'::text channel,o.total::numeric total,o.status " +
    "FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN order_receipt_details rd ON rd.order_id=o.id WHERE o.status<>'cancelled' " +
    "UNION ALL SELECT s.id,s.customer_name,s.created_at,'Walk-in'::text channel,s.total::numeric total,'walk_in_sale'::text status FROM walk_in_sales s" +
  ") recent ORDER BY created_at DESC,id DESC LIMIT 8";
  const [[summaryRows],[todayRows],[chartRows],[categoryRows],[productRows],[recentRows]] = await Promise.all([
    pool.execute(summaryQuery,[from,to]),
    pool.execute(todayQuery,[today,today]),
    pool.execute(chartQuery,chartParams),
    pool.execute(categoryQuery,[from,to]),
    pool.execute(productQuery,[from,to]),
    pool.execute(recentQuery)
  ]);
  const summary = summaryRows[0] || {};
  const todaySummary = todayRows[0] || {};
  const selectedMetrics = {
    revenue:Number(summary.revenue || 0),netRevenue:Number(summary.revenue || 0),grossRevenue:Number(summary.gross_revenue || 0),grossProfit:Number(summary.gross_profit || 0),refundAmount:Number(summary.refund_amount || 0),estimatedSales:Number(summary.estimated_sales || 0),
    transactions:Number(summary.transactions || 0),
    averageSale:Number(summary.transactions) ? Number(summary.revenue) / Number(summary.transactions) : 0,
    itemsSold:Number(summary.items_sold || 0)
  };
  const todayMetrics = {
    revenue:Number(todaySummary.revenue || 0),netRevenue:Number(todaySummary.revenue || 0),grossRevenue:Number(todaySummary.gross_revenue || 0),grossProfit:Number(todaySummary.gross_profit || 0),refundAmount:Number(todaySummary.refund_amount || 0),estimatedSales:Number(todaySummary.estimated_sales || 0),
    transactions:Number(todaySummary.transactions || 0),
    averageSale:Number(todaySummary.transactions) ? Number(todaySummary.revenue) / Number(todaySummary.transactions) : 0,
    itemsSold:Number(todaySummary.items_sold || 0)
  };
  const compactDate = value => String(value || "").slice(0,10);
  const chartRowsMapped = chartRows.map(row => {
    const day = compactDate(row.sales_date);
    const date = new Date(day + "T00:00:00Z");
    const label = period === "today" ? "Today"
      : period === "week" ? new Intl.DateTimeFormat("en",{weekday:"short",timeZone:"UTC"}).format(date)
      : new Intl.DateTimeFormat("en",{day:"numeric",timeZone:"UTC"}).format(date);
    return {day,label,revenue:Number(row.revenue || 0)};
  });
  const periodLabel = period === "today" ? "Today" : period === "week" ? "This week" : "This month";
  return {
    selectedPeriod:period,
    periodOptions:[{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}],
    dateRange:{from,to},
    periodMetrics:{[period]:selectedMetrics},
    todayMetrics,
    salesChartGranularity:granularity,
    salesChartPeriodLabel:periodLabel,
    salesOverTimeTotal:chartRowsMapped.reduce((sum,row)=>sum+row.revenue,0),
    salesOverTime:chartRowsMapped,
    salesByCategory:categoryRows.map(row=>({category:row.category,unitsSold:Number(row.units_sold)})),
    topProducts:productRows.map(row=>({productId:row.product_id,name:row.name,unitsSold:Number(row.units_sold)})),
    recentOrders:recentRows.map(row=>({id:row.id,customerName:row.customer_name,createdAt:row.created_at,channel:row.channel,total:Number(row.total),statusLabel:row.channel==="Online" ? (adminOrderStatusLabelByRaw[row.status] || row.status) : "Recorded"}))
  };
}
async function loadOrderDashboardWork(pool, user) {
  const teamWide = sharesStoreData(user);
  const scope = teamWide ? "1=1" : "EXISTS (SELECT 1 FROM order_items scope_items WHERE scope_items.order_id=o.id AND scope_items.seller_id=?)";
  const params = teamWide ? [] : [user.id];
  const todayStart = "((now() AT TIME ZONE 'Asia/Manila')::date::timestamp AT TIME ZONE 'Asia/Manila')";
  const tomorrowStart = "(((now() AT TIME ZONE 'Asia/Manila')::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Manila')";
  const [counts] = await pool.execute(
    "SELECT COUNT(*) FILTER (WHERE o.status='to_pack') placed_orders," +
      "COUNT(*) FILTER (WHERE o.status IN ('processing','ready_to_ship')) packed_orders," +
      "COUNT(*) FILTER (WHERE o.status='to_pack' AND o.created_at>=" + todayStart + " AND o.created_at<" + tomorrowStart + ") new_orders_today " +
      "FROM orders o WHERE " + scope,
    params
  );
  const amount = teamWide ? "o.total" : "SUM(oi.unit_price*oi.quantity)";
  const [waiting] = await pool.execute(
    "SELECT o.id,o.status,o.created_at created_at,c.full_name customer_name," + amount + " total " +
      "FROM orders o JOIN customers c ON c.id=o.customer_id JOIN order_items oi ON oi.order_id=o.id " +
      "WHERE o.status IN ('to_pack','processing','ready_to_ship')" + (teamWide ? "" : " AND oi.seller_id=?") +
      " GROUP BY o.id,o.status,o.created_at,o.total,c.full_name ORDER BY o.created_at DESC LIMIT 8",
    params
  );
  return {
    placedOrders:Number(counts[0]?.placed_orders || 0),
    packedOrders:Number(counts[0]?.packed_orders || 0),
    newOrdersToday:Number(counts[0]?.new_orders_today || 0),
    onlineOrdersWaiting:waiting.map(row => ({id:row.id,status:row.status,statusLabel:adminOrderStatusLabelByRaw[row.status] || row.status,createdAt:row.created_at,customerName:row.customer_name,total:Number(row.total)}))
  };
}

async function searchAdminData(pool, user, rawQuery) {
  const query=String(rawQuery || "").trim().slice(0,80);
  if(query.length<2) return {results:[]};
  const term="%"+query+"%";
  const [products,orders]=await Promise.all([
    pool.execute("SELECT id,name,sku FROM products WHERE active=1 AND (name ILIKE ? OR sku ILIKE ?) ORDER BY name,id LIMIT 8",[term,term]),
    pool.execute("SELECT DISTINCT o.id,c.full_name customer_name,o.status,o.created_at FROM orders o JOIN customers c ON c.id=o.customer_id " +
      "WHERE (o.id ILIKE ? OR c.full_name ILIKE ?) ORDER BY o.created_at DESC LIMIT 8",[term,term])
  ]);
  const results=[
    ...products[0].map(row=>({type:"Product",title:row.name,detail:row.sku,panel:"products",id:row.id})),
    ...orders[0].map(row=>({type:"Order",title:row.id,detail:row.customer_name+" · "+(adminOrderStatusLabelByRaw[row.status] || row.status),panel:"orders",id:row.id})),
  ];
  if(roleOf(user)==="owner"){
    const [customers]=await pool.execute("SELECT id,full_name name,email,phone FROM customers WHERE full_name ILIKE ? OR email ILIKE ? OR phone ILIKE ? ORDER BY full_name,id LIMIT 8",[term,term,term]);
    results.push(...customers.map(row=>({type:"Customer",title:row.name,detail:row.email || row.phone || "",panel:"customers",id:"customer-"+row.id})));
  }
  return {results};
}

async function loadAdminProfile(pool, user) {
  const [rows] = await pool.execute("SELECT u.email,u.full_name name,u.phone,u.account_type accountType,EXISTS(SELECT 1 FROM public.admin_profile_photos p WHERE p.user_id=u.id) hasPhoto FROM public.users u WHERE u.id=? AND u.account_type IN (?,?) LIMIT 1", [user.id, "owner", "seller"]);
  const row = rows[0];
  if (!row) return null;
  return {
    name: row.name, email: row.email, phone: row.phone || "",
    role: roleOf(row.accountType) === "owner" ? "Owner" : "Staff",
    photoUrl: row.hasPhoto ? "/api/admin/profile/photo" : ""
  };
}
async function dashboard(pool, user, transactionScope = "all", requestedPeriod = "today", rangeFrom = "", rangeTo = "") {
  const ownerAccess = sharesStoreData(user); // team-wide operational data
  const access = workspaceAccess(user);
  const privateAccess = access?.role === "owner";
  const [profile, storeSettings, dailySalesSyncStatus, syncVersion] = await Promise.all([
    access ? loadAdminProfile(pool, user) : Promise.resolve(null),
    readStoreSettings(pool),
    privateAccess ? dailySalesSummaryData.latestSyncStatus(pool) : Promise.resolve(undefined),
    dashboardDataVersion(pool)
  ]);
  if (access) {
    access.profile = profile || access.profile;
    access.passwordPolicy = ADMIN_PASSWORD_POLICY;
  }
  const selectedDashboardPeriod = privateAccess && ["today","week","month"].includes(requestedPeriod) ? requestedPeriod : "today";
  const sellerParam = ownerAccess ? [] : [user.id];
  const salesScope = ownerAccess ? "" : " AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.seller_id=?)";
  const [metricResult, customerResult, inquiryMetricResult] = await Promise.all([
    ownerAccess
      ? pool.execute("SELECT COALESCE(SUM(o.total),0) gross_sales,COUNT(*) orders FROM orders o WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope))
      : pool.execute("SELECT COALESCE(SUM(i.unit_price*i.quantity),0) gross_sales,COUNT(DISTINCT o.id) orders FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + " AND i.seller_id=?", sellerParam),
    pool.execute("SELECT COUNT(DISTINCT o.customer_id) customers FROM orders o WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + salesScope, sellerParam),
    privateAccess
      ? pool.execute("SELECT COUNT(*) inquiries FROM inquiries WHERE status<>'resolved'" + (ownerAccess ? "" : " AND seller_id=?"), ownerAccess ? [] : [user.id])
      : Promise.resolve([[{ inquiries: 0 }]])
  ]);
  const [metricRows] = metricResult;
  const [customerRows] = customerResult;
  const [inquiryRows] = inquiryMetricResult;
  const [activeProductResult, archivedProductResult] = await Promise.all([
    pool.execute("SELECT p.id,p.seller_id sellerId,p.supplier_id supplierId,p.sku,p.name,p.description,p.category,p.color,p.price,p.image,p.sizes,p.colors,p.stock,p.active,p.cost_price costPrice,p.created_at createdAt,p.updated_at updatedAt FROM products p WHERE p.organization_id=? AND p.active=1 ORDER BY p.created_at,p.id", [JACOH_ORGANIZATION_ID]),
    pool.execute("SELECT p.id,p.seller_id sellerId,p.supplier_id supplierId,p.sku,p.name,p.description,p.category,p.color,p.price,p.image,p.sizes,p.colors,p.stock,p.active,p.cost_price costPrice,p.created_at createdAt,p.updated_at updatedAt FROM products p WHERE p.organization_id=? AND p.active=0 ORDER BY p.updated_at DESC", [JACOH_ORGANIZATION_ID])
  ]);
  const [products] = activeProductResult;
  const [archivedRows] = archivedProductResult;
  const [cleanProducts, archivedProducts] = await Promise.all([
    productData.enrichProducts(pool, products.map((item) => ({ ...item, sellerId: Number(item.sellerId), price: Number(item.price), stock: Number(item.stock), active: Boolean(item.active), sizes: parsed(item.sizes), colors: parsed(item.colors) }))),
    productData.enrichProducts(pool, archivedRows.map((item) => ({ ...item, sellerId: Number(item.sellerId), price: Number(item.price), stock: Number(item.stock), active: Boolean(item.active), sizes: parsed(item.sizes), colors: parsed(item.colors) })))
  ]);
  const ownerOnly = roleOf(user) === "owner";
  const [orders, customerResultRows, customerDirectoryResult] = await Promise.all([
    scopedOrderRows(pool, user, 5000, transactionScope),
    privateAccess
      ? pool.execute(ownerAccess
        ? "SELECT c.id,c.full_name name,c.email,c.phone,COUNT(DISTINCT o.id) orderCount,COALESCE(SUM(o.total),0) lifetimeSpend,MAX(o.created_at) lastOrder FROM customers c JOIN orders o ON o.customer_id=c.id WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + " GROUP BY c.id ORDER BY lastOrder DESC LIMIT 200"
        : "SELECT c.id,c.full_name name,c.email,c.phone,COUNT(DISTINCT o.id) orderCount,COALESCE(SUM(ci.unit_price*ci.quantity),0) lifetimeSpend,MAX(o.created_at) lastOrder FROM customers c JOIN orders o ON o.customer_id=c.id JOIN order_items ci ON ci.order_id=o.id AND ci.seller_id=? WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + " GROUP BY c.id ORDER BY lastOrder DESC LIMIT 200", sellerParam)
      : Promise.resolve([[]]),
    privateAccess
      ? customerDirectoryData.loadCustomerDirectory(pool, transactionScope)
      : Promise.resolve({ customers: [], filterOptions: { statuses: [], types: [] } }),
  ]);
  const [customers] = customerResultRows;
  const [inquiryResult, reviewResult, feedbackCountResult, openInquiryResult, topProductResult] = await Promise.all([
    ownerOnly
      ? pool.execute("SELECT i.id,i.customer_name name,i.customer_email email,i.product_id productId,p.name productName,i.subject,i.message,i.status,i.response,i.created_at createdAt,i.responded_at respondedAt,i.responded_by respondedBy,reply_user.full_name respondentName FROM inquiries i LEFT JOIN products p ON p.id=i.product_id LEFT JOIN users reply_user ON reply_user.id=i.responded_by ORDER BY i.created_at DESC LIMIT 100")
      : Promise.resolve([[]]),
    ownerOnly
      ? pool.execute("SELECT r.id,r.rating,r.comment,r.created_at createdAt,u.full_name customer,u.email customerEmail,p.name product FROM product_review_entries r JOIN users u ON u.id=r.user_id JOIN products p ON p.id=r.product_id ORDER BY r.created_at DESC LIMIT 100")
      : Promise.resolve([[]]),
    ownerOnly
      ? pool.execute("SELECT (SELECT COUNT(*)::int FROM inquiries) inquiries,(SELECT COUNT(*)::int FROM product_review_entries) reviews")
      : Promise.resolve([[{ inquiries: 0, reviews: 0 }]]),
    privateAccess
      ? pool.execute("SELECT COUNT(*)::int open_count FROM inquiries WHERE status='open'")
      : Promise.resolve([[{ open_count: 0 }]]),
    privateAccess
      ? pool.execute("SELECT i.product_id productId,i.item_name name,SUM(i.quantity) unitsOrdered FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + (ownerAccess ? "" : " AND i.seller_id=?") + " GROUP BY i.product_id,i.item_name ORDER BY unitsOrdered DESC LIMIT 5", ownerAccess ? [] : [user.id])
      : Promise.resolve([[]])
  ]);
  const [inquiries] = inquiryResult;
  const [reviews] = reviewResult;
  const [feedbackCountRows] = feedbackCountResult;
  const [openInquiryRows] = openInquiryResult;
  const [topProducts] = topProductResult;
  const feedbackCounts = { inquiries: Number(feedbackCountRows[0]?.inquiries || 0), reviews: Number(feedbackCountRows[0]?.reviews || 0) };
  const feedbackTabs = ownerOnly ? [
    { key: "inquiries", label: "Inquiries", count: feedbackCounts.inquiries },
    { key: "reviews", label: "Reviews", count: feedbackCounts.reviews }
  ] : [];
  const feedbackInquiries = inquiries.map(item => ({
    ...item,
    statusLabel: item.status === "open" && !item.response ? "Open" : "Replied"
  }));
  const manilaDate = "(o.created_at AT TIME ZONE 'Asia/Manila')::date";
  const lastThirtyDaysStart = "((now() AT TIME ZONE 'Asia/Manila')::date - 29)::timestamp AT TIME ZONE 'Asia/Manila'";
  const tomorrowStart = "((now() AT TIME ZONE 'Asia/Manila')::date + 1)::timestamp AT TIME ZONE 'Asia/Manila'";
  const dailyRevenuePromise = privateAccess
    ? pool.execute(ownerAccess
      ? "SELECT " + manilaDate + " AS day,SUM(o.total) revenue FROM orders o WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + " AND o.created_at>=" + lastThirtyDaysStart + " AND o.created_at<" + tomorrowStart + " GROUP BY " + manilaDate + " ORDER BY day"
      : "SELECT " + manilaDate + " AS day,SUM(i.unit_price*i.quantity) revenue FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status<>'cancelled' AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope) + " AND o.created_at>=" + lastThirtyDaysStart + " AND o.created_at<" + tomorrowStart + " AND i.seller_id=? GROUP BY " + manilaDate + " ORDER BY day", sellerParam)
    : Promise.resolve([[]]);
  let staff = []; let sellers = []; let customerAccounts = []; let activityRows = [];
  if (user.account_type === "owner") {
    const [users] = await pool.execute("SELECT id,email,full_name name,phone,account_type accountType,active,created_at createdAt FROM users WHERE account_type IN ('owner','seller') ORDER BY account_type,email");
    staff = users.map((row) => ({ ...row, accountType: roleOf(row.accountType), id: Number(row.id), active: Boolean(row.active) }));
    var portalUsers = staff.map((row) => ({ ...row, role: row.accountType === "owner" ? "Owner" : "Staff" }));
    const [sellerRows] = await pool.execute(
      `SELECT u.id,u.email,u.full_name name,u.active,
         (SELECT COUNT(*) FROM products p WHERE p.seller_id=u.id AND p.active=1) products,
         (SELECT COUNT(DISTINCT oi.order_id) FROM order_items oi JOIN orders so ON so.id=oi.order_id WHERE oi.seller_id=u.id AND so.status<>'cancelled' AND so.payment_status IN ('paid','due_on_delivery') AND ${transactionCondition(transactionScope, 'so')}) orders,
         (SELECT COALESCE(SUM(oi.unit_price*oi.quantity),0) FROM order_items oi JOIN orders so ON so.id=oi.order_id WHERE oi.seller_id=u.id AND so.status<>'cancelled' AND so.payment_status IN ('paid','due_on_delivery') AND ${transactionCondition(transactionScope, 'so')}) sales
       FROM users u WHERE u.account_type='seller' GROUP BY u.id ORDER BY u.created_at`
    );
    sellers = sellerRows.map((row) => ({ ...row, id: Number(row.id), active: Boolean(row.active), products: Number(row.products), orders: Number(row.orders), sales: Number(row.sales) }));
    const [customerAccountRows] = await pool.execute(
      `SELECT u.id,u.email,u.full_name name,u.created_at createdAt,
         ca.reason suspensionReason,ca.suspended_until suspensionUntil,ca.permanent suspensionPermanent,ca.created_at suspensionChangedAt,
         actor.full_name suspendedBy,
         CASE WHEN ca.user_id IS NULL THEN 'enabled'
              WHEN ca.permanent=1 OR ca.suspended_until IS NULL THEN 'permanent'
              WHEN ca.suspended_until>now() THEN 'temporary'
              ELSE 'expired' END suspensionStatus
       FROM users u LEFT JOIN customer_account_suspensions ca ON ca.user_id=u.id
       LEFT JOIN users actor ON actor.id=ca.suspended_by
       WHERE u.account_type='customer' ORDER BY u.created_at DESC`
    );
    customerAccounts = customerAccountRows.map((row) => ({ ...row, id: Number(row.id), suspensionPermanent: Boolean(row.suspensionPermanent) }));
    activityRows = [];
  }
  const [inventory, walkInSalesWorkspace, dashboardWork, ownerDashboard, dailyRevenueResult] = await Promise.all([
    inventoryDataLayer().loadInventory(pool, storeSettings),
    walkInSalesData.loadWorkspaceData(pool, storeSettings),
    loadOrderDashboardWork(pool, user),
    privateAccess ? loadOwnerDashboardData(pool, selectedDashboardPeriod, rangeFrom, rangeTo) : Promise.resolve(null),
    dailyRevenuePromise
  ]);
  const [dailyRevenue] = dailyRevenueResult;
  const transactionHistory = salesHistoryData.combineRecords(orders, walkInSalesWorkspace.walkInSales);
  const historyFilters = salesHistoryData.buildFilters(transactionHistory);
  const dashboardAlerts = await fifo.notifications(pool, user.id);
  let staffDashboard = null;
  if (privateAccess) {
    const today = ownerDashboard.todayMetrics;
    ownerDashboard.pendingStaffRequests = 0;
    ownerDashboard.workAttention = [
      { label: "Orders to process", value: dashboardWork.placedOrders, detail: "Placed orders", panel: "orders" },
      { label: "Orders to ship", value: dashboardWork.packedOrders, detail: "Packed orders", panel: "orders" },
      { label: "Today's sales", value: Number(today.revenue), detail: String(today.transactions) + " transactions", panel: "sales", currency: true },
      { label: "Stock alerts", value: inventory.inventoryHealth.lowCount + inventory.inventoryHealth.outCount,
        detail: inventory.inventoryHealth.lowCount + " low · " + inventory.inventoryHealth.outCount + " out of stock", panel: "inventory" },
      { label: "Open inquiries", value: Number(openInquiryRows[0]?.open_count || 0), detail: "Open Customer Feedback", panel: "inquiries" }
    ];
    ownerDashboard.onlineOrdersWaiting = dashboardWork.onlineOrdersWaiting;
  } else {
    staffDashboard = {
      title: "Today's Work", newOrdersToday: dashboardWork.newOrdersToday,
      ordersToPack: dashboardWork.placedOrders, ordersToShip: dashboardWork.packedOrders,
      lowStockAlerts: dashboardAlerts.length
    };
  }
  return {
    ...inventory,
    transactionScope,
    generatedAt: new Date().toISOString(),
    syncVersion,
    user: { ...safeUser(user), accountType: access.role },
    access,
    metrics: { grossSales: Number(metricRows[0].gross_sales), orders: Number(metricRows[0].orders), customers: Number(customerRows[0].customers), inquiries: Number(inquiryRows[0].inquiries) },
    ownerDashboard, staffDashboard,
    dashboardPeriodOptions: [{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}],
    reportPeriodOptions: REPORT_PERIOD_OPTIONS,
    reportBreakdowns: REPORT_BREAKDOWNS,
    dashboardAlerts, inventoryAlertCount: inventory.inventoryHealth.lowCount + inventory.inventoryHealth.outCount,
    productOptions: productData.PRODUCT_OPTIONS,
    productCategories: [...new Set([...productData.CATEGORIES, ...cleanProducts.map(p => p.category), ...archivedProducts.map(p => p.category)])].sort(),
    products: cleanProducts, archivedProducts, lowStock: inventory.inventoryVariants.filter(item => item.status !== "In Stock"), orders: transactionHistory, salesHistory: transactionHistory,
    orderStatusFilters: [{ value: "all", label: "All statuses" }, ...adminOrderStatusGroups.map(({ value, label }) => ({ value, label })), { value: "walk_in_sale", label: "Recorded sale" }],
    orderChannelOptions: historyFilters.channelOptions, orderYearOptions: historyFilters.yearOptions,
    salesHistoryFilters: historyFilters, historyPageSize: salesHistoryData.PAGE_SIZE,
    orderColumnCount: 10, orderTrackingNumberMaxLength: 120,
    orderCourierOptions: [...new Set([...(storeSettings.couriers || []).map(courier => courier.name), ...orders.map(order => order.logisticsName).filter(Boolean)])].map(name => ({ value: name, label: name })),
    lowStockThreshold: storeSettings.receipt.lowStockThreshold,
    storeSettings: privateAccess ? storeSettings : undefined,
    refundRequests: privateAccess ? await refunds.listRefunds(pool) : undefined,
    dailySalesSyncStatus,
    customers: customers.map((row) => ({ ...row, id: Number(row.id), orderCount: Number(row.orderCount), lifetimeSpend: Number(row.lifetimeSpend) })),
    customerDirectory: customerDirectoryResult.customers, customerFilterOptions: customerDirectoryResult.filterOptions,
    ...walkInSalesWorkspace,
    inquiries: feedbackInquiries, reviews, feedbackCounts, feedbackTabs, topProducts: topProducts.map((row) => ({ ...row, unitsOrdered: Number(row.unitsOrdered) })),
    dailyRevenue: dailyRevenue.map((row) => ({ ...row, revenue: Number(row.revenue) })), staff, sellers, portalUsers: portalUsers || [], customerAccounts, activity: activityRows
  };
}

function paymentMatchesOrder(session, order) {
  const attributes = session?.attributes || {};
  const payments = Array.isArray(attributes.payments) ? attributes.payments : [];
  const paidPayment = payments.find((item) => item?.attributes?.status === "paid");
  const payment = paidPayment?.attributes;
  const sessionId = String(session?.id || "");
  const reference = String(attributes.reference_number || attributes.metadata?.jacoh_order_id || "");
  const amount = Number(payment?.amount);
  const currency = String(payment?.currency || "").toUpperCase();
  if (!sessionId || reference !== order.id || amount !== Number(order.total) * 100 || currency !== "PHP") return null;
  return { sessionId, paymentId: String(paidPayment.id || ""), amount, currency };
}

async function ensurePaymongoCheckout(pool, orderId, clientReference, paymentChannel = null) {
  const [rows] = await pool.execute(
    "SELECT o.id,o.status,o.payment_status paymentStatus,o.payment_session_id sessionId,o.payment_checkout_url checkoutUrl,o.total,o.delivery_fee deliveryFee,c.id customerId,rd.customer_name customerName,rd.customer_email email FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN order_receipt_details rd ON rd.order_id=o.id WHERE o.id=? AND o.payment_method='paymongo' LIMIT 1",
    [orderId]
  );
  const order = rows[0];
  if (!order) throw Object.assign(new Error("The saved payment order could not be loaded."), { statusCode: 404 });
  if (order.paymentStatus !== "pending" || order.status !== "awaiting_payment") return { checkoutUrl: "", paymentStatus: order.paymentStatus };
  if (order.checkoutUrl) return { checkoutUrl: order.checkoutUrl, paymentStatus: order.paymentStatus };

  const [items] = await pool.execute(
    "SELECT item_name name,unit_price unitPrice,quantity,selected_size size,selected_color color FROM order_items WHERE order_id=? ORDER BY id",
    [orderId]
  );
  if (!items.length) throw Object.assign(new Error("The saved payment order has no items."), { statusCode: 409 });
  const checkout = await paymongo.createCheckoutSession({
    paymentChannel,
    orderId,
    clientReference,
    items: items.map((item) => ({
      product: { name: item.name },
      price: Number(item.unitPrice),
      quantity: Number(item.quantity),
      size: item.size,
      color: item.color
    })),
    shipping: Number(order.deliveryFee),
    total: Number(order.total),
    name: order.customerName,
    email: order.email,
    customerId: order.customerId
  });
  await pool.execute(
    "UPDATE orders SET payment_session_id=?,payment_checkout_url=?,updated_at=now() WHERE id=? AND payment_status='pending' AND payment_session_id IS NULL",
    [checkout.id, checkout.checkoutUrl, orderId]
  );
  const [savedRows] = await pool.execute(
    "SELECT payment_status paymentStatus,payment_checkout_url checkoutUrl FROM orders WHERE id=? LIMIT 1",
    [orderId]
  );
  const saved = savedRows[0] || {};
  return {
    checkoutUrl: saved.paymentStatus === "pending" ? (saved.checkoutUrl || checkout.checkoutUrl) : "",
    paymentStatus: saved.paymentStatus || order.paymentStatus
  };
}

async function settlePaymongoOrder(pool, session) {
  const attributes = session?.attributes || {};
  const reference = String(attributes.reference_number || attributes.metadata?.jacoh_order_id || "");
  if (!reference) return { settled: false, reason: "missing_reference" };

  const [orderRows] = await pool.execute(
    "SELECT id,status,payment_status paymentStatus,payment_session_id sessionId,total FROM orders WHERE id=? AND payment_method='paymongo' LIMIT 1",
    [reference]
  );
  const order = orderRows[0];
  if (!order) return { settled: false, reason: "unknown_order" };
  const payment = paymentMatchesOrder(session, order);
  if (!payment) return { settled: false, reason: "payment_details_mismatch" };
  if (order.paymentStatus === "paid") return { settled: true, duplicate: true };
  if (order.paymentStatus !== "pending" || order.status !== "awaiting_payment") return { settled: false, reason: "order_not_pending" };
  if (order.sessionId && order.sessionId !== payment.sessionId) return { settled: false, reason: "session_mismatch" };

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [lockedRows] = await connection.execute(
      "SELECT id,status,payment_status paymentStatus,payment_session_id sessionId,total FROM orders WHERE id=? AND payment_method='paymongo' FOR UPDATE",
      [reference]
    );
    const locked = lockedRows[0];
    if (!locked || locked.paymentStatus !== "pending" || locked.status !== "awaiting_payment" ||
      (locked.sessionId && locked.sessionId !== payment.sessionId)) {
      await connection.commit();
      return { settled: locked?.paymentStatus === "paid", duplicate: locked?.paymentStatus === "paid" };
    }
    const verified = paymentMatchesOrder(session, locked);
    if (!verified) {
      await connection.commit();
      return { settled: false, reason: "payment_details_mismatch" };
    }
    await connection.execute(
      "UPDATE orders SET status='to_pack',payment_status='paid',payment_session_id=COALESCE(payment_session_id,?),payment_provider_reference=?,paid_at=now(),updated_at=now() WHERE id=? AND payment_status='pending' AND status='awaiting_payment'",
      [verified.sessionId, verified.paymentId || null, reference]
    );
    await activity(connection, null, "payment.paymongo_paid", reference + " · ₱" + Number(locked.total));
    await connection.commit();
    return { settled: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

async function releaseExpiredPaymongoOrder(pool, orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      "SELECT id,status,payment_status paymentStatus FROM orders WHERE id=? AND payment_method='paymongo' FOR UPDATE",
      [orderId]
    );
    const order = orders[0];
    if (!order || order.paymentStatus !== "pending" || order.status !== "awaiting_payment") {
      await connection.commit();
      return false;
    }
    await productData.returnOrderStock(connection, orderId);
    await connection.execute(
      "UPDATE orders SET status='cancelled',payment_status='expired',payment_checkout_url=NULL,updated_at=now() WHERE id=? AND payment_status='pending' AND status='awaiting_payment'",
      [orderId]
    );
    await activity(connection, null, "payment.paymongo_expired", orderId + " · inventory released");
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

async function expirePendingPaymongoOrders(pool) {
  const [orders] = await pool.execute(
    "SELECT id,payment_session_id sessionId FROM orders WHERE payment_method='paymongo' AND payment_status='pending' AND status='awaiting_payment' AND created_at < now() - interval '48 hours' ORDER BY created_at ASC LIMIT 10"
  );
  let expired = 0;
  for (let start = 0; start < orders.length; start += 5) {
    const batch = orders.slice(start, start + 5);
    const outcomes = await Promise.all(batch.map(async (order) => {
      let canRelease = !order.sessionId;
      if (order.sessionId) {
        try {
          const result = await paymongo.expireCheckoutSession(order.sessionId);
          canRelease = result.ok;
        } catch {
          canRelease = false;
        }
        if (!canRelease) {
          try {
            const session = await paymongo.retrieveCheckoutSession(order.sessionId);
            if (session?.attributes?.status === "paid" || session?.attributes?.payments?.some((item) => item?.attributes?.status === "paid")) {
              await settlePaymongoOrder(pool, session);
            } else if (session?.attributes?.status === "expired") {
              canRelease = true;
            }
          } catch {
            canRelease = false;
          }
        }
      }
      return canRelease ? await releaseExpiredPaymongoOrder(pool, order.id) : false;
    }));
    expired += outcomes.filter(Boolean).length;
  }
  return { scanned: orders.length, expired };
}

async function loadOrderReceipt(database, orderId) {
  const [orderRows] = await database.execute(
    `SELECT o.id,o.status,o.payment_method paymentMethod,o.payment_status paymentStatus,o.paid_at paidAt,o.logistics_provider logisticsProvider,o.courier_name courierName,o.subtotal,o.delivery_fee deliveryFee,o.total,
       o.delivery_notes deliveryNotes,o.created_at createdAt,COALESCE(rd.customer_name,c.full_name) customerName,
       COALESCE(rd.customer_email,c.email) email,COALESCE(rd.customer_phone,c.phone) phone,
       COALESCE(rd.delivery_address,c.address) address,COALESCE(rd.delivery_city,c.city) city,
       COALESCE(rd.delivery_postal_code,c.postal_code) postalCode
     FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN order_receipt_details rd ON rd.order_id=o.id
     WHERE o.id=? LIMIT 1`, [orderId]
  );
  const order = orderRows[0];
  if (!order) throw new Error("The saved order receipt could not be loaded.");
  const [itemRows] = await database.execute(
    `SELECT sku,item_name name,unit_price unitPrice,quantity,selected_size size,selected_color color
     FROM order_items WHERE order_id=? ORDER BY id`, [orderId]
  );
  return {
    orderId: order.id,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentTestMode: order.paymentMethod === "paymongo" && order.id.startsWith("JH-TEST-"),
    paymentStatus: order.paymentStatus,
    paidAt: order.paidAt || null,
    logisticsProvider: order.logisticsProvider || "",
    logisticsName: order.courierName || logisticsName(order.logisticsProvider),
    createdAt: order.createdAt,
    customer: { name: order.customerName, email: order.email, phone: order.phone },
    delivery: { address: order.address, city: order.city, postalCode: order.postalCode, notes: order.deliveryNotes || "" },
    items: itemRows.map((item) => ({ ...item, unitPrice: Number(item.unitPrice), quantity: Number(item.quantity), lineTotal: Number(item.unitPrice) * Number(item.quantity) })),
    subtotal: Number(order.subtotal),
    deliveryFee: Number(order.deliveryFee),
    total: Number(order.total)
  };
}

async function refreshOlapData(pool, actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT INTO olap_dim_product (source_product_id,product_name,category,current_price,active)
       SELECT id,name,category,price,active FROM products WHERE 1=1
       ON CONFLICT (source_product_id) DO UPDATE SET product_name=EXCLUDED.product_name,category=EXCLUDED.category,current_price=EXCLUDED.current_price,active=EXCLUDED.active`
    );
    await connection.execute(
      `INSERT INTO olap_dim_seller (source_seller_id,seller_name,account_type,active)
       SELECT id,full_name,account_type,active FROM users WHERE account_type IN ('owner','seller') AND 1=1
       ON CONFLICT (source_seller_id) DO UPDATE SET seller_name=EXCLUDED.seller_name,account_type=EXCLUDED.account_type,active=EXCLUDED.active`
    );
    await connection.execute(
      `INSERT INTO olap_dim_date (date_key,calendar_date,calendar_year,calendar_quarter,month_number,month_name,day_number,weekday_number,weekday_name)
       SELECT DISTINCT CAST(to_char(o.created_at,'YYYYMMDD') AS INTEGER),DATE(o.created_at),CAST(EXTRACT(YEAR FROM o.created_at) AS INTEGER),CAST(EXTRACT(QUARTER FROM o.created_at) AS INTEGER),
         CAST(EXTRACT(MONTH FROM o.created_at) AS INTEGER),trim(to_char(o.created_at,'FMMonth')),CAST(EXTRACT(DAY FROM o.created_at) AS INTEGER),CAST(EXTRACT(DOW FROM o.created_at)+1 AS INTEGER),trim(to_char(o.created_at,'FMDay'))
       FROM orders o WHERE 1=1
       ON CONFLICT (date_key) DO UPDATE SET calendar_year=EXCLUDED.calendar_year,calendar_quarter=EXCLUDED.calendar_quarter,month_number=EXCLUDED.month_number,
         month_name=EXCLUDED.month_name,day_number=EXCLUDED.day_number,weekday_number=EXCLUDED.weekday_number,weekday_name=EXCLUDED.weekday_name`
    );
    await connection.execute(
      `INSERT INTO olap_fact_sales
         (order_item_id,order_id,date_key,product_key,seller_key,order_status,payment_method,ordered_at,quantity,unit_price,line_value,source_updated_at)
       SELECT oi.id,o.id,d.date_key,p.product_key,s.seller_key,o.status,o.payment_method,o.created_at,oi.quantity,oi.unit_price,
         oi.unit_price*oi.quantity,o.updated_at
       FROM orders o JOIN order_items oi ON oi.order_id=o.id
       JOIN olap_dim_date d ON d.calendar_date=DATE(o.created_at)
       JOIN olap_dim_product p ON p.source_product_id=oi.product_id
       JOIN olap_dim_seller s ON s.source_seller_id=oi.seller_id
       WHERE o.payment_status IN ('paid','due_on_delivery') AND o.id NOT LIKE 'JH-TEST-%'
       ON CONFLICT (order_item_id) DO UPDATE SET order_id=EXCLUDED.order_id,date_key=EXCLUDED.date_key,product_key=EXCLUDED.product_key,seller_key=EXCLUDED.seller_key,
         order_status=EXCLUDED.order_status,payment_method=EXCLUDED.payment_method,ordered_at=EXCLUDED.ordered_at,
         quantity=EXCLUDED.quantity,unit_price=EXCLUDED.unit_price,line_value=EXCLUDED.line_value,source_updated_at=EXCLUDED.source_updated_at`
    );
    const [[countRow]] = await connection.execute("SELECT COUNT(*) factRowCount FROM olap_fact_sales");
    const [run] = await connection.execute("INSERT INTO olap_refresh_runs (actor_user_id,fact_row_count) VALUES (?,?)", [actorId, Number(countRow.factRowCount)]);
    await activity(connection, actorId, "olap.refreshed", `${Number(countRow.factRowCount)} order lines synchronized`);
    await connection.commit();
    const [[runRow]] = await connection.execute("SELECT created_at refreshedAt FROM olap_refresh_runs WHERE id=? LIMIT 1", [run.insertId]);
    return { ok: true, factRowCount: Number(countRow.factRowCount), refreshedAt: runRow?.refreshedAt || new Date() };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

function validOlapDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dateValue = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(dateValue.getTime()) && dateValue.toISOString().slice(0, 10) === value;
}

async function olapSummary(pool, url) {
  const transactionScope = transactionScopeFromUrl(url);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const defaultFrom = new Date(Date.now() - 29 * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const from = url.searchParams.get("from") || defaultFrom;
  const to = url.searchParams.get("to") || today;
  const groupBy = url.searchParams.get("groupBy") || "month";
  if (!validOlapDate(from) || !validOlapDate(to) || from > to) throw Object.assign(new Error("Choose a valid report date range."), { statusCode: 400 });
  const localDate = "(o.created_at AT TIME ZONE 'Asia/Manila')::date";
  const groupExpressions = {
    day: "to_char(" + localDate + ",'YYYY-MM-DD')",
    month: "to_char(" + localDate + ",'YYYY-MM')",
    category: "COALESCE(NULLIF(p.category,''),'Uncategorized')",
    product: "p.name",
    seller: "s.full_name",
    status: "REPLACE(o.status,'_',' ')"
  };
  const groupKeys = { day: "groupLabel", month: "groupLabel", category: "groupLabel", product: "p.id,p.name", seller: "s.id,s.full_name", status: "o.status,groupLabel" };
  if (!Object.prototype.hasOwnProperty.call(groupExpressions, groupBy)) throw Object.assign(new Error("Choose a supported report grouping."), { statusCode: 400 });
  const source = "FROM orders o JOIN order_items f ON f.order_id=o.id JOIN products p ON p.id=f.product_id JOIN users s ON s.id=f.seller_id";
  const filter = localDate + " BETWEEN ? AND ? AND o.payment_status IN ('paid','due_on_delivery') AND " + transactionCondition(transactionScope);
  const measures = "COUNT(DISTINCT CASE WHEN o.status<>'cancelled' THEN o.id END) activeOrders, COUNT(DISTINCT CASE WHEN o.status='cancelled' THEN o.id END) cancelledOrders, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN f.quantity ELSE 0 END),0) units, COALESCE(SUM(CASE WHEN o.status<>'cancelled' THEN f.unit_price*f.quantity ELSE 0 END),0) grossItemValue";
  const [totalsRows] = await pool.execute("SELECT " + measures + " " + source + " WHERE " + filter, [from, to]);
  const groupOrder = groupBy === "day" || groupBy === "month" ? "groupLabel ASC" : "grossItemValue DESC,groupLabel ASC";
  const [rows] = await pool.execute("SELECT " + groupExpressions[groupBy] + " groupLabel," + measures + " " + source + " WHERE " + filter + " GROUP BY " + groupKeys[groupBy] + " ORDER BY " + groupOrder + " LIMIT 200", [from, to]);
  const total = totalsRows[0] || {};
  return {
    from, to, groupBy, transactionScope, live: true, generatedAt: new Date().toISOString(),
    totals: { activeOrders: Number(total.activeOrders || 0), cancelledOrders: Number(total.cancelledOrders || 0), units: Number(total.units || 0), grossItemValue: Number(total.grossItemValue || 0) },
    rows: rows.map((row) => ({ ...row, activeOrders: Number(row.activeOrders), cancelledOrders: Number(row.cancelledOrders), units: Number(row.units), grossItemValue: Number(row.grossItemValue) })),
    lastRefresh: null,
    measureNote: transactionScope === "demo"
      ? "Demo transactions only. No real payment was collected. Item value excludes delivery fees and cancellations."
      : "Live and cash-on-delivery transactions only. Test payments are excluded. COD is due on delivery; online payments count after confirmation."
  };
}

async function dispatchApi(request, response, url, pool) {
  const route = url.pathname;
  const method = request.method;
  if (method === "GET" && route === "/api/payments/options") {
    const settings = await readStoreSettings(pool);
    const configuration = paymongo.paymentConfiguration();
    const methods = configuration.enabled ? checkoutPaymentMethods(settings, configuration) : [];
    return json(response, 200, {
      enabled: methods.length > 0, mode: configuration.mode, testMode: configuration.testMode,
      methods, labels: { ...configuration.labels, ...checkoutPaymentLabels, qrph: settings.payments?.qrph === true ? "QR Ph" : "Bank Transfer" },
      cashOnDeliveryEnabled: settings.payments?.cash_on_delivery === true,
      logisticsOptions: checkoutCourierOptions(settings)
    });
  }
  if (method === "POST" && route === "/api/webhooks/paymongo") {
    const rawBody = await readBuffer(request, 1024 * 1024);
    const event = paymongo.parsePaymongoWebhook(rawBody, request.headers["paymongo-signature"]);
    if (!event) return fail(response, 400, "Invalid payment notification.", "invalid_webhook");
    if (event.eventType !== "checkout_session.payment.paid") return json(response, 200, { received: true });
    const result = await settlePaymongoOrder(pool, event.session);
    return json(response, 200, { received: true, matched: Boolean(result.settled) });
  }
  if (method === "GET" && route === "/api/cron/payments") {
    const secret = String(process.env.CRON_SECRET || "");
    const authorization = String(request.headers.authorization || "");
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const expectedBytes = Buffer.from(secret);
    const suppliedBytes = Buffer.from(supplied);
    if (!secret || expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
      return fail(response, 401, "Unauthorized.", "unauthorized");
    }
    return json(response, 200, await expirePendingPaymongoOrders(pool));
  }
  if (method === "GET" && route === "/api/auth/csrf") return json(response, 200, { csrfToken: issueCsrf(request, response) });
  if (method === "GET" && route === "/api/auth/me") {
    const user = await currentUser(request, pool);
    return user ? json(response, 200, { user: safeUser(user) }) : fail(response, 401, "Sign in to continue.", "authentication_required");
  }
  if (method === "GET" && route === "/api/products") {
    return json(response, 200, { products: await productData.loadPublicProducts(pool) });
  }
  const publicReviewsRoute = route.match(/^\/api\/products\/([a-z0-9-]+)\/reviews$/i);
  if (method === "GET" && publicReviewsRoute) {
    if (new URL(request.url, "http://localhost").searchParams.get("presentationDemo") === "1") {
      const [days] = await pool.execute(
        "SELECT (coalesce(o.jacoh_delivered_at,o.created_at) AT TIME ZONE 'Asia/Manila')::date::text day, count(DISTINCT o.id)::int n FROM orders o JOIN order_items i ON i.order_id=o.id JOIN products p ON p.id=i.product_id WHERE p.id=? AND p.organization_id=?::uuid AND o.status='completed' AND coalesce(o.jacoh_delivered_at,o.created_at)<=now() GROUP BY 1 HAVING count(DISTINCT o.id)>=3 ORDER BY 1 DESC LIMIT 3",
        [publicReviewsRoute[1], "ee005c04-c44b-4db4-9964-eb3c41bd1534"]
      );
      const examples = [
        { rating: 5, comment: "The fit is comfortable and the fabric feels good." },
        { rating: 4, comment: "Easy to style with my everyday outfits." },
        { rating: 5, comment: "I like the overall look and finish." }
      ];
      const reviews = days.map((row, index) => ({
        ...examples[(index + publicReviewsRoute[1].length) % examples.length],
        createdAt: row.day + "T12:00:00+08:00", reviewer: "Sample reviewer " + (index + 1)
      }));
      return json(response, 200, { presentationDemo: true, summary: {
        count: reviews.length, average: reviews.length ? Math.round(reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length * 10) / 10 : 0
      }, reviews });
    }

    const [[summary]] = await pool.execute("SELECT COUNT(*) total,COALESCE(ROUND(AVG(rating),1),0) average FROM product_review_entries WHERE product_id=?", [publicReviewsRoute[1]]);
    const [rows] = await pool.execute("SELECT r.id,r.rating,r.comment,r.created_at createdAt,u.full_name reviewerName FROM product_review_entries r JOIN users u ON u.id=r.user_id WHERE r.product_id=? ORDER BY r.created_at DESC LIMIT 50", [publicReviewsRoute[1]]);
    return json(response, 200, { summary: { count: Number(summary.total), average: Number(summary.average) }, reviews: rows.map((row) => ({ id: Number(row.id), rating: Number(row.rating), comment: row.comment, createdAt: row.createdAt, reviewer: publicName(row.reviewerName) })) });
  }
  const uploadRead = route.match(/^\/api\/uploads\/([a-f0-9]{32})$/);
  if (method === "GET" && uploadRead) {
    const [rows] = await pool.execute("SELECT mime,data FROM product_images WHERE id=? LIMIT 1", [uploadRead[1]]);
    if (!rows.length) return fail(response, 404, "Image not found.", "not_found");
    response.writeHead(200, { "Content-Type": rows[0].mime, "Content-Length": rows[0].data.length, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" });
    response.end(rows[0].data);
    return true;
  }

  if (method !== "GET" && !validateCsrf(request, response)) return true;

  if (method === "POST" && route === "/api/auth/password-reset") {
    const body = await readJson(request);
    const address = email(body.email);
    if (!String(process.env.GMAIL_USER || "").trim() || !String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, "")) return fail(response, 503, passwordResetUnavailableMessage, "email_unavailable");
    let issuedReset = null;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute("SELECT id,email,full_name FROM users WHERE email=? AND account_type='customer' AND active=1 FOR UPDATE", [address]);
      const user = users[0];
      if (!user) {
        await connection.commit();
        return json(response, 200, { ok: true, message: passwordResetRequestMessage });
      }
      const [recent] = await connection.execute("SELECT COUNT(*) requestCount FROM customer_password_resets WHERE user_id=? AND created_at>now()-interval '1 hour'", [user.id]);
      if (Number(recent[0]?.requestCount || 0) >= 3) {
        await connection.commit();
        return json(response, 200, { ok: true, message: passwordResetRequestMessage });
      }
      await connection.execute("DELETE FROM customer_password_resets WHERE user_id=? AND created_at<now()-interval '1 day'", [user.id]);
      await connection.execute("UPDATE customer_password_resets SET used_at=now() WHERE user_id=? AND used_at IS NULL", [user.id]);
      const token = randomToken(32);
      await connection.execute("INSERT INTO customer_password_resets (user_id,token_hash,expires_at) VALUES (?,?,?)", [user.id, digest(token), expiryDate(1 / 24)]);
      issuedReset = { email: user.email, name: user.full_name, token };
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    if (issuedReset) {
      try {
        await sendCustomerPasswordResetEmail(issuedReset.email, issuedReset.name, issuedReset.token);
      } catch (error) {
        await pool.execute("DELETE FROM customer_password_resets WHERE token_hash=? AND used_at IS NULL", [digest(issuedReset.token)]).catch(() => {});
        console.error("Password reset email delivery failed", error.name || "email_error");
      }
    }
    return json(response, 200, { ok: true, message: passwordResetRequestMessage });
  }
  if (method === "POST" && route === "/api/auth/password-reset/confirm") {
    const body = await readJson(request);
    const token = text(body.token, 128, "Reset link");
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return fail(response, 400, "This reset link is invalid or has expired. Request a new one to continue.", "invalid_reset_token");
    const newPass = password(body.newPassword);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        "SELECT r.user_id userId FROM customer_password_resets r JOIN users u ON u.id=r.user_id WHERE r.token_hash=? AND r.expires_at>now() AND r.used_at IS NULL AND u.account_type='customer' AND u.active=1 FOR UPDATE OF r,u",
        [digest(token)]
      );
      if (!rows.length) {
        await connection.rollback();
        return fail(response, 400, "This reset link is invalid or has expired. Request a new one to continue.", "invalid_reset_token");
      }
      const userId = rows[0].userId;
      const hash = await bcrypt.hash(newPass, 12);
      await connection.execute("UPDATE users SET password_hash=? WHERE id=?", [hash, userId]);
      await connection.execute("DELETE FROM sessions WHERE user_id=?", [userId]);
      await connection.execute("UPDATE customer_password_resets SET used_at=now() WHERE user_id=? AND used_at IS NULL", [userId]);
      await activity(connection, userId, "account.password_reset", "Customer password reset by email");
      await connection.commit();
      clearCookie(response, request, SESSION_COOKIE, true);
      return json(response, 200, { ok: true });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  if (method === "POST" && route === "/api/auth/login") {
    const body = await readJson(request); const address = email(body.email); const pass = typeof body.password === "string" && Buffer.byteLength(body.password, "utf8") <= 72 ? body.password : "";
    const attemptKey = digest(address);
    const [attempts] = await pool.execute("SELECT attempts,locked_until FROM login_attempts WHERE email_hash=? LIMIT 1", [attemptKey]);
    if (attempts[0]?.locked_until && new Date(attempts[0].locked_until).getTime() > Date.now()) return fail(response, 429, "Too many attempts. Wait 15 minutes before trying again.", "login_throttled");
    if (attempts[0]?.locked_until) await pool.execute("DELETE FROM login_attempts WHERE email_hash=? AND locked_until<=now()", [attemptKey]);
    const [rows] = await pool.execute("SELECT id,email,full_name,password_hash,account_type,active FROM users WHERE email=? LIMIT 1", [address]);
    const user = rows[0];
    const matches = await bcrypt.compare(pass, user?.password_hash || timingHash);
    if (user?.active && user.account_type === "customer" && matches) {
      const suspension = await activeCustomerSuspension(pool, address);
      if (suspension) {
        await pool.execute("DELETE FROM login_attempts WHERE email_hash=?", [attemptKey]);
        return fail(response, 403, "Your customer account is currently disabled. Contact JACOH to discuss the reported violation.", "account_suspended");
      }
    }
    if (!user || !user.active || !matches) {
      await pool.execute("DELETE FROM login_attempts WHERE email_hash=? AND locked_until IS NOT NULL AND locked_until<=now()", [attemptKey]);
      await pool.execute(
        `INSERT INTO login_attempts (email_hash,attempts,locked_until) VALUES (?,1,NULL)
         ON CONFLICT (email_hash) DO UPDATE SET locked_until=CASE WHEN login_attempts.attempts+1>=5 THEN now()+interval '15 minutes' ELSE login_attempts.locked_until END,attempts=LEAST(login_attempts.attempts+1,5)`,
        [attemptKey]
      );
      return fail(response, 401, "Email or password is incorrect.", "invalid_credentials");
    }
    await pool.execute("DELETE FROM login_attempts WHERE email_hash=?", [attemptKey]);
    await pool.execute("DELETE FROM sessions WHERE user_id=? AND expires_at<now()", [user.id]);
    await startSession(request, response, pool, user.id, body.remember === true);
    await activity(pool, user.id, "account.sign_in", "Signed in");
    const redirect = user.account_type === "owner" ? "/owner" : user.account_type === "seller" ? "/seller" : "/";
    return json(response, 200, { user: safeUser(user), redirect });
  }
  if (method === "POST" && route === "/api/auth/signup") {
    const body = await readJson(request); const name = text(body.name, 120, "Full name"); const address = email(body.email); const pass = password(body.password);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const hash = await bcrypt.hash(pass, 12);
      const [insert] = await connection.execute("INSERT INTO users (email,full_name,password_hash,account_type) VALUES (?,?,?,'customer')", [address, name, hash]);
      await connection.execute("INSERT INTO customers (user_id,email,full_name) VALUES (?,?,?) ON CONFLICT (email) DO UPDATE SET user_id=EXCLUDED.user_id,full_name=EXCLUDED.full_name", [insert.insertId, address, name]);
      await connection.commit();
      await startSession(request, response, pool, insert.insertId, true);
      return json(response, 201, { user: { id: Number(insert.insertId), email: address, name, accountType: "customer" }, redirect: "/" });
    } catch (error) {
      await connection.rollback();
      if (error.code === "ER_DUP_ENTRY") return fail(response, 409, "An account with that email already exists.", "email_in_use");
      throw error;
    } finally { connection.release(); }
  }
  if (method === "POST" && route === "/api/auth/logout") {
    const user = await currentUser(request, pool); await endSession(request, response, pool);
    if (user) await activity(pool, user.id, "account.sign_out", "Signed out");
    return json(response, 200, { ok: true, redirect: "/" });
  }
  if (method === "POST" && route === "/api/auth/password") {
    const user = await currentUser(request, pool);
    if (!user) return fail(response, 401, "Sign in to continue.", "authentication_required");
    const body = await readJson(request); const [rows] = await pool.execute("SELECT password_hash FROM users WHERE id=? LIMIT 1", [user.id]);
    if (!await bcrypt.compare(typeof body.currentPassword === "string" ? body.currentPassword : "", rows[0].password_hash)) return fail(response, 401, "Current password is incorrect.", "invalid_password");
    const newPass = password(body.newPassword); const hash = await bcrypt.hash(newPass, 12);
    await pool.execute("UPDATE users SET password_hash=? WHERE id=?", [hash, user.id]);
    await pool.execute("DELETE FROM sessions WHERE user_id=?", [user.id]);
    await activity(pool, user.id, "account.password_changed", "Password changed");
    clearCookie(response, request, SESSION_COOKIE, true);
    return json(response, 200, { ok: true, redirect: "/sign-in" });
  }

  if (method === "POST" && route === "/api/newsletter") {
    const body = await readJson(request); const address = email(body.email);
    await pool.execute("INSERT INTO newsletter_subscribers (email) VALUES (?) ON CONFLICT (email) DO NOTHING", [address]);
    return json(response, 201, { ok: true, message: "Your address is saved. Email delivery isn't configured yet." });
  }
  if (method === "POST" && route === "/api/inquiries") {
    const body = await readJson(request); const submittedName = text(body.name, 120, "Name"); const address = email(body.email);
    const subject = text(body.subject, 180, "Subject"); const message = text(body.message, 4000, "Message");
    const signedIn = await currentUser(request, pool);
    if (!signedIn) return fail(response, 401, "Sign in to send an inquiry and follow its replies.", "authentication_required");
    if (roleOf(signedIn) === "staff") return fail(response, 403, "Access denied", "access_denied");
    if (signedIn?.account_type === "customer" && signedIn.email !== address) return fail(response, 403, "Use the email address on your customer account.", "customer_email_mismatch");
    const name = signedIn?.account_type === "customer" ? signedIn.full_name : submittedName;
    const productId = body.productId ? text(body.productId, 64, "Product") : "";
    if (productId) {
      const [productRows] = await pool.execute("SELECT id FROM products WHERE id=? LIMIT 1", [productId]);
      if (!productRows.length) return fail(response, 400, "Choose a valid related product.", "invalid_product");
    }
    const assignee = await assignInquiryStaff(pool, productId, signedIn);
    let customerId = null;
    if (signedIn?.account_type === "customer" && signedIn.email === address) {
      const [customerRows] = await pool.execute("SELECT id FROM customers WHERE user_id=? LIMIT 1", [signedIn.id]);
      customerId = customerRows[0]?.id || null;
    } else if (signedIn && ["owner", "seller"].includes(signedIn.account_type)) {
      const [customerRows] = await pool.execute("SELECT id FROM customers WHERE email=? LIMIT 1", [address]);
      customerId = customerRows[0]?.id || null;
    }
    const [insert] = await pool.execute("INSERT INTO inquiries (customer_id,seller_id,customer_name,customer_email,product_id,subject,message) VALUES (?,?,?,?,?,?,?)", [customerId, assignee?.id || null, name, address, productId || null, subject, message]);
    return json(response, 201, { ok: true, id: Number(insert.insertId), assignedStaffName: assignee?.name || "JACOH Support", message: "Your note is with the JACOH team." });
  }
  if (method === "POST" && route === "/api/orders") {
    const signedIn = await currentUser(request, pool);
    if (!signedIn || signedIn.account_type !== "customer") return fail(response, 401, "Please sign in to your customer account to place an order.", "login_required");
    const body = await readJson(request);
    const name = text(body.name, 120, "Name");
    const address = signedIn.email;
    const phone = phoneNumber(body.phone);
    const addressDetails = deliveryAddress(body);
    const street = addressDetails.formattedStreet;
    const city = addressDetails.formattedCity;
    const postal = text(body.postalCode, 24, "Postal code");
    const notes = text(body.notes || "", 500, "Delivery notes", false);
    const clientReference = text(body.idempotencyKey, 64, "Checkout reference");
    if (!/^[A-Za-z0-9-]{16,64}$/.test(clientReference)) return fail(response, 400, "Refresh checkout and try again.", "invalid_checkout_reference");
    const settings = await readStoreSettings(pool);
    const paymentConfiguration = paymongo.paymentConfiguration();
    const availablePaymentMethods = paymentConfiguration.enabled ? checkoutPaymentMethods(settings, paymentConfiguration) : [];
    const paymentMethod = String(body.paymentMethod || "cash_on_delivery");
    if (!["cash_on_delivery", "paymongo"].includes(paymentMethod)) return fail(response, 400, "Choose an available payment method.", "payment_unavailable");
    if (paymentMethod === "cash_on_delivery" && settings.payments?.cash_on_delivery !== true) {
      return fail(response, 400, "Cash on delivery is not currently available. Choose an enabled payment option.", "payment_unavailable");
    }
    if (paymentMethod === "paymongo" && (!paymentConfiguration.enabled || !availablePaymentMethods.length)) {
      return fail(response, 503, "Online checkout is not configured for an enabled payment option. Choose cash on delivery or try again later.", "payment_unavailable");
    }
    let paymentChannel = paymentMethod === "paymongo" && body.paymentChannel
      ? String(body.paymentChannel).trim().toLowerCase() : null;
    if (paymentMethod === "paymongo" && !paymentChannel) paymentChannel = availablePaymentMethods[0];
    if (paymentChannel !== null && !availablePaymentMethods.includes(paymentChannel)) {
      return fail(response, 400, "Choose an online payment option enabled in Store Settings.", "payment_unavailable");
    }
    const selectedCourier = findCheckoutCourier(settings, body.logisticsProvider);
    if (!selectedCourier) return fail(response, 400, "Choose a courier enabled in Store Settings > Delivery.", "invalid_logistics");
    const logisticsProvider = selectedCourier.id;
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30 || body.items.some((item) => !item || typeof item !== "object" || Array.isArray(item))) return fail(response, 400, "Your bag is empty or invalid.", "invalid_cart");
    const lines = body.items.map((item) => ({ id: text(item.id, 64, "Product"), size: text(item.size, 24, "Size"), color: text(item.color, 64, "Color"), quantity: Number(item.quantity) }));
    if (lines.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10)) return fail(response, 400, "Each quantity must be between one and ten.", "invalid_quantity");
    const totalsByProduct = new Map();
    for (const line of lines) totalsByProduct.set(line.id, (totalsByProduct.get(line.id) || 0) + line.quantity);
    const requestHash = digest(JSON.stringify({ name, address, phone, street, city, postal, notes, lines, ...(paymentChannel ? { paymentChannel } : {}) }));
    if (await activeCustomerSuspension(pool, address)) return fail(response, 403, "This customer account is currently disabled and cannot place an order.", "account_suspended");

    const [priorOrders] = await pool.execute(
      "SELECT o.id,o.subtotal,o.delivery_fee,o.total,o.request_hash requestHash,o.payment_method paymentMethod,o.payment_status paymentStatus FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.client_reference=? AND c.user_id=? LIMIT 1",
      [clientReference, signedIn.id]
    );
    if (priorOrders.length) {
      const prior = priorOrders[0];
      if (prior.requestHash !== requestHash || prior.paymentMethod !== paymentMethod) return fail(response, 409, "This checkout was already submitted. Refresh your bag to continue.", "checkout_already_submitted");
      const checkout = paymentMethod === "paymongo" && prior.paymentStatus === "pending"
        ? await ensurePaymongoCheckout(pool, prior.id, clientReference, paymentChannel)
        : { checkoutUrl: "", paymentStatus: prior.paymentStatus };
      const receipt = await loadOrderReceipt(pool, prior.id);
      return json(response, 200, { ok: true, orderId: prior.id, subtotal: Number(prior.subtotal), deliveryFee: Number(prior.delivery_fee), total: Number(prior.total), paymentMethod, paymentStatus: checkout.paymentStatus, checkoutUrl: checkout.checkoutUrl, receipt });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const checked = [];
      const lockedProducts = new Map();
      let subtotal = 0;
      for (const line of [...lines].sort((a,b) => a.id.localeCompare(b.id))) {
        let product = lockedProducts.get(line.id);
        if (!product) {
          const [items] = await connection.execute("SELECT id,seller_id,sku,name,price,sizes,colors,stock FROM products WHERE id=? AND organization_id=? AND active=1 FOR UPDATE", [line.id, JACOH_ORGANIZATION_ID]);
          product = items[0];
          if (product) lockedProducts.set(line.id, product);
        }
        if (!product) throw Object.assign(new Error("One of the items is no longer available."), { statusCode: 409 });
        if (!parsed(product.sizes).includes(line.size) || !parsed(product.colors).some((item) => item.name === line.color)) throw Object.assign(new Error(product.name + " has an invalid size or color."), { statusCode: 400 });
        if (Number(product.stock) < totalsByProduct.get(line.id)) throw Object.assign(new Error(product.name + " has insufficient stock."), { statusCode: 409 });
        subtotal += Number(product.price) * line.quantity;
        const variant = await productData.resolveSaleVariant(connection, line.id, line, -line.quantity);
        checked.push({ ...line, variant, product, price: Number(product.price) });
      }
      if (new Set(checked.map((line) => Number(line.product.seller_id))).size > 1) {
        throw Object.assign(new Error("Please place separate orders for products assigned to different Sellers."), { statusCode: 400 });
      }
      const shipping = Math.round(selectedCourier.shippingFee);
      const total = subtotal + shipping;
      await connection.execute(
        "INSERT INTO customers (user_id,email,full_name,phone,address,city,postal_code,address_details) VALUES (?,?,?,?,?,?,?,?::jsonb) ON CONFLICT (email) DO UPDATE SET user_id=COALESCE(EXCLUDED.user_id,customers.user_id),full_name=EXCLUDED.full_name,phone=EXCLUDED.phone,address=EXCLUDED.address,city=EXCLUDED.city,postal_code=EXCLUDED.postal_code,address_details=EXCLUDED.address_details",
        [signedIn.id, address, name, phone, street, city, postal, JSON.stringify(addressDetails)]
      );
      const [customer] = await connection.execute("SELECT id FROM customers WHERE email=? LIMIT 1", [address]);
      if (!customer[0]) throw Object.assign(new Error("Your customer account could not be linked to the order."), { statusCode: 409 });
      const testPayment = paymentMethod === "paymongo" && paymentConfiguration.testMode;
      const orderId = (testPayment ? "JH-TEST-" : "JH-") + crypto.randomBytes(5).toString("hex").toUpperCase();
      const onlinePayment = paymentMethod === "paymongo";
      await connection.execute(
        "INSERT INTO orders (id,customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total,client_reference,request_hash,delivery_notes,logistics_provider,courier_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [orderId, customer[0].id, onlinePayment ? "awaiting_payment" : "to_pack", paymentMethod, onlinePayment ? "pending" : "due_on_delivery", subtotal, shipping, total, clientReference, requestHash, notes, logisticsProvider, selectedCourier.name]
      );
      await connection.execute("INSERT INTO order_receipt_details (order_id,customer_name,customer_email,customer_phone,delivery_address,delivery_city,delivery_postal_code) VALUES (?,?,?,?,?,?,?)", [orderId, name, address, phone, street, city, postal]);
      for (const line of checked) {
        const [savedItem] = await connection.execute("INSERT INTO order_items (order_id,product_id,seller_id,sku,item_name,unit_price,quantity,selected_size,selected_color,variant_id) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id", [orderId, line.id, line.product.seller_id, line.variant.sku, line.product.name, line.price, line.quantity, line.size, line.color, line.variant.id]);
        await fifo.deductSale(connection, "online", savedItem.insertId, signedIn.id);
      }
      await connection.commit();
      const checkout = onlinePayment
        ? await ensurePaymongoCheckout(pool, orderId, clientReference, paymentChannel)
        : { checkoutUrl: "", paymentStatus: "due_on_delivery" };
      const receipt = await loadOrderReceipt(pool, orderId);
      return json(response, 201, { ok: true, orderId, subtotal, deliveryFee: shipping, total, paymentMethod, paymentStatus: checkout.paymentStatus, checkoutUrl: checkout.checkoutUrl, receipt });
    } catch (error) {
      await connection.rollback();
      if (error.code === "ER_DUP_ENTRY" || error.code === "23505") {
        const [existing] = await pool.execute(
          "SELECT o.id,o.subtotal,o.delivery_fee,o.total,o.request_hash requestHash,o.payment_method paymentMethod,o.payment_status paymentStatus FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.client_reference=? AND c.user_id=? LIMIT 1",
          [clientReference, signedIn.id]
        );
        if (existing.length && existing[0].requestHash === requestHash && existing[0].paymentMethod === paymentMethod) {
          const prior = existing[0];
          const checkout = paymentMethod === "paymongo" && prior.paymentStatus === "pending"
            ? await ensurePaymongoCheckout(pool, prior.id, clientReference, paymentChannel)
            : { checkoutUrl: "", paymentStatus: prior.paymentStatus };
          const receipt = await loadOrderReceipt(pool, prior.id);
          return json(response, 200, { ok: true, orderId: prior.id, subtotal: Number(prior.subtotal), deliveryFee: Number(prior.delivery_fee), total: Number(prior.total), paymentMethod, paymentStatus: checkout.paymentStatus, checkoutUrl: checkout.checkoutUrl, receipt });
        }
      }
      if (error.statusCode) return fail(response, error.statusCode, error.message, "order_rejected");
      throw error;
    } finally { connection.release(); }
  }

  if (method === "GET" && route === "/api/customer/inquiries") {
    const customerUser = await currentUser(request, pool);
    if (!customerUser || customerUser.account_type !== "customer") return fail(response, 401, "Sign in with your customer account to view inquiries.", "authentication_required");
    const [customerRows] = await pool.execute("SELECT id FROM customers WHERE user_id=? LIMIT 1", [customerUser.id]);
    if (!customerRows.length) return json(response, 200, { inquiries: [] });
    const [rows] = await pool.execute(
      `SELECT i.id,i.subject,i.message,i.status,i.response,i.created_at createdAt,
         assigned.full_name assignedStaffName,responder.full_name responderName
       FROM inquiries i LEFT JOIN users assigned ON assigned.id=i.seller_id
       LEFT JOIN users responder ON responder.id=i.responded_by
       WHERE i.customer_id=? ORDER BY i.created_at DESC LIMIT 100`, [customerRows[0].id]
    );
    return json(response, 200, { inquiries: rows });
  }

  if (route.startsWith("/api/customer/") && ["GET", "PATCH", "POST", "PUT"].includes(method) && route !== "/api/customer/inquiries") {
    const customer = await currentUser(request, pool);
    if (!customer || customer.account_type !== "customer") return fail(response, 401, "Sign in with your customer account to continue.", "authentication_required");

    if (method === "GET" && route === "/api/customer/cart") {
      const [rows] = await pool.execute("SELECT items FROM customer_carts WHERE user_id=? LIMIT 1", [customer.id]);
      return json(response, 200, { items: customerCartItems(Array.isArray(rows[0]?.items) ? rows[0].items : []) });
    }
    if (method === "PUT" && route === "/api/customer/cart") {
      const body = await readJson(request);
      const items = customerCartItems(body.items);
      await pool.execute(
        "INSERT INTO customer_carts (user_id,items) VALUES (?,?::jsonb) ON CONFLICT (user_id) DO UPDATE SET items=EXCLUDED.items,updated_at=now()",
        [customer.id, JSON.stringify(items)]
      );
      return json(response, 200, { ok: true, items });
    }
    if (method === "GET" && route === "/api/customer/profile") {
      const [rows] = await pool.execute("SELECT phone,address,city,postal_code postalCode,address_details addressDetails FROM customers WHERE user_id=? LIMIT 1", [customer.id]);
      const detail = rows[0] || {};
      return json(response, 200, { profile: { email: customer.email, fullName: customer.full_name, phone: detail.phone || "", address: detail.addressDetails?.street || detail.address || "", city: detail.city || "", postalCode: detail.postalCode || "", addressDetails: detail.addressDetails || {} } });
    }
    if (method === "PATCH" && route === "/api/customer/profile") {
      const body = await readJson(request);
      const fullName = text(body.fullName, 120, "Full name");
      const phone = phoneNumber(body.phone, false);
      const addressDetails = deliveryAddress(body, false);
      const [previous] = await pool.execute("SELECT address,city,address_details addressDetails FROM customers WHERE user_id=? LIMIT 1", [customer.id]);
      const old = previous[0] || {};
      const rawAddress = text(body.address || "", 255, "Street address", false);
      // Preserve a legacy saved address until the customer selects a complete replacement.
      if (!addressDetails && rawAddress && rawAddress !== (old.addressDetails?.street || old.address || "")) {
        return fail(response, 400, "Choose province, city / municipality and barangay for your new address.", "invalid_address");
      }
      const address = addressDetails?.formattedStreet || old.address || "";
      const city = addressDetails?.formattedCity || old.city || "";
      const details = addressDetails || old.addressDetails || {};
      const postal = text(body.postalCode || "", 24, "Postal code", false);
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute("UPDATE users SET full_name=? WHERE id=?", [fullName, customer.id]);
        await connection.execute("INSERT INTO customers (user_id,email,full_name,phone,address,city,postal_code,address_details) VALUES (?,?,?,?,?,?,?,?::jsonb) ON CONFLICT (email) DO UPDATE SET user_id=EXCLUDED.user_id,full_name=EXCLUDED.full_name,phone=EXCLUDED.phone,address=EXCLUDED.address,city=EXCLUDED.city,postal_code=EXCLUDED.postal_code,address_details=EXCLUDED.address_details,updated_at=now()", [customer.id, customer.email, fullName, phone, address, city, postal, JSON.stringify(details)]);
        await activity(connection, customer.id, "account.profile_updated", "Profile updated");
        await connection.commit();
      } catch (error) {
        await connection.rollback(); throw error;
      } finally { connection.release(); }
      return json(response, 200, { ok: true });
    }
    const refundRequestRoute = route.match(/^\/api\/customer\/orders\/([A-Z0-9-]+)\/refund$/i);
    if (method === "POST" && refundRequestRoute) {
      const evidence = await readRefundEvidence(request);
      await refunds.requestRefund(pool, customer.id, refundRequestRoute[1], evidence);
      return json(response, 201, { ok: true });
    }
    if (method === "GET" && route === "/api/customer/orders") {
      const [orders] = await pool.execute("SELECT o.id,o.status,o.payment_method paymentMethod,o.payment_status paymentStatus,CASE WHEN o.payment_status='pending' THEN o.payment_checkout_url ELSE NULL END paymentCheckoutUrl,o.logistics_provider logisticsProvider,o.courier_name courierName,o.subtotal,o.delivery_fee deliveryFee,o.total,o.created_at createdAt,o.updated_at updatedAt FROM orders o JOIN customers c ON c.id=o.customer_id WHERE c.user_id=? ORDER BY o.created_at DESC LIMIT 50", [customer.id]);
      const refundRows = await refunds.customerRefunds(pool, customer.id);
      const refundByOrder = new Map(refundRows.map(row => [row.orderId, row]));
      const settings = await readStoreSettings(pool);
      const [items] = await pool.execute("SELECT oi.order_id orderId,oi.product_id productId,oi.item_name itemName,oi.unit_price unitPrice,oi.quantity,oi.selected_size selectedSize,oi.selected_color selectedColor,p.image,r.rating reviewRating,r.comment reviewComment FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN customers c ON c.id=o.customer_id LEFT JOIN products p ON p.id=oi.product_id LEFT JOIN product_review_entries r ON r.product_id=oi.product_id AND r.user_id=c.user_id AND r.order_id=oi.order_id WHERE c.user_id=? ORDER BY oi.id", [customer.id]);
      return json(response, 200, { refundCategories: refunds.REFUND_CATEGORIES, refundMaxPhotoBytes: refunds.MAX_PHOTO_BYTES, logisticsOptions: checkoutCourierOptions(settings), orders: orders.map((order) => ({ ...order,
        refund: refundByOrder.get(order.id) || null,
        paymentTestMode: order.paymentMethod === "paymongo" && order.id.startsWith("JH-TEST-"),
        logisticsName: order.courierName || logisticsName(order.logisticsProvider),
        canChangeCourier: order.status === "to_pack",
        canCancel: CUSTOMER_CANCELLABLE.includes(order.status),
        cancelPenalty: order.status === "out_for_delivery" && order.paymentMethod === "cash_on_delivery",
        penaltyMonths: AUTO_SUSPENSION_MONTHS,
        subtotal: Number(order.subtotal), deliveryFee: Number(order.deliveryFee), total: Number(order.total), items: items.filter((item) => item.orderId === order.id).map((item) => ({ ...item, unitPrice: Number(item.unitPrice), quantity: Number(item.quantity), reviewRating: item.reviewRating === null ? null : Number(item.reviewRating) })) })) });
    }
    const paymentStatusRoute = route.match(/^\/api\/customer\/orders\/([A-Z0-9-]+)\/payment$/i);
    if (method === "GET" && paymentStatusRoute) {
      const [ownedOrders] = await pool.execute(
        "SELECT o.payment_status paymentStatus,o.payment_checkout_url checkoutUrl FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=? AND c.user_id=? LIMIT 1",
        [paymentStatusRoute[1], customer.id]
      );
      if (!ownedOrders.length) return fail(response, 404, "Order not found.", "not_found");
      const receipt = await loadOrderReceipt(pool, paymentStatusRoute[1]);
      return json(response, 200, {
        paymentStatus: ownedOrders[0].paymentStatus,
        checkoutUrl: ownedOrders[0].paymentStatus === "pending" ? ownedOrders[0].checkoutUrl : "",
        receipt
      });
    }
    const courierRoute = route.match(/^\/api\/customer\/orders\/([A-Z0-9-]+)\/logistics$/i);
    if (method === "PATCH" && courierRoute) {
      const body = await readJson(request); const provider = String(body.provider || "");
      const settings = await readStoreSettings(pool);
      const selectedCourier = findCheckoutCourier(settings, provider);
      if (!selectedCourier) return fail(response, 400, "Choose a courier enabled in Store Settings > Delivery.", "invalid_logistics");
      const [updated] = await pool.execute("UPDATE orders SET logistics_provider=?,courier_name=? WHERE id=? AND status='to_pack' AND customer_id IN (SELECT id FROM customers WHERE user_id=?)", [selectedCourier.id, selectedCourier.name, courierRoute[1], customer.id]);
      if (!updated.affectedRows) return fail(response, 409, "The courier can only be changed before your order is packed.", "courier_locked");
      await activity(pool, customer.id, "order.courier_changed", `${courierRoute[1]} → ${selectedCourier.name}`);
      return json(response, 200, { ok: true, logisticsProvider: selectedCourier.id, logisticsName: selectedCourier.name });
    }
    const cancelRoute = route.match(/^\/api\/customer\/orders\/([A-Z0-9-]+)\/cancel$/i);
    if (method === "POST" && cancelRoute) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [found] = await connection.execute("SELECT o.id,o.status,o.payment_method paymentMethod FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=? AND c.user_id=? FOR UPDATE OF o", [cancelRoute[1], customer.id]);
        const order = found[0];
        if (!order) { await connection.rollback(); return fail(response, 404, "Order not found.", "order_not_found"); }
        if (!CUSTOMER_CANCELLABLE.includes(order.status)) { await connection.rollback(); return fail(response, 409, "This order can no longer be cancelled.", "not_cancellable"); }
        const penalty = order.status === "out_for_delivery" && order.paymentMethod === "cash_on_delivery";
        let suspension = { applied: false };
        if (penalty) {
          suspension = await applyAutoSuspension(connection, order.id, customer.id);
        } else if (order.status !== "out_for_delivery") {
          // Parcel never left the store: return the stock.
          await productData.returnOrderStock(connection, order.id, customer.id);
        }
        await connection.execute("UPDATE orders SET status='cancelled' WHERE id=?", [order.id]);
        await activity(connection, customer.id, "order.cancelled_by_customer", `${order.id} (was ${order.status})`);
        await connection.commit();
        return json(response, 200, { ok: true, orderId: order.id, penalty, suspended: Boolean(suspension.applied), suspensionUntil: suspension.until || null, months: AUTO_SUSPENSION_MONTHS });
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
    }
    const reviewPost = route.match(/^\/api\/customer\/reviews\/([a-z0-9-]+)$/i);
    if (method === "POST" && reviewPost) {
      const body = await readJson(request); const rating = Number(body.rating); const comment = text(body.comment || "", 1000, "Review", false);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(response, 400, "Choose a rating from 1 to 5 stars.", "invalid_rating");
      const orderId = text(body.orderId || "", 24, "Order ID");
      const [eligible] = await pool.execute("SELECT o.id FROM orders o JOIN customers c ON c.id=o.customer_id JOIN order_items oi ON oi.order_id=o.id WHERE c.user_id=? AND oi.product_id=? AND o.id=? AND o.status='completed' LIMIT 1", [customer.id, reviewPost[1], orderId]);
      if (!eligible.length) return fail(response, 403, "You can review a product after your order has been delivered.", "review_not_allowed");
      await pool.execute("INSERT INTO product_order_reviews (product_id,user_id,order_id,rating,comment) VALUES (?,?,?,?,?) ON CONFLICT (user_id,product_id,order_id) DO UPDATE SET rating=EXCLUDED.rating,comment=EXCLUDED.comment,updated_at=now()", [reviewPost[1], customer.id, eligible[0].id, rating, comment]);
      await activity(pool, customer.id, "review.saved", `${reviewPost[1]} ${rating}/5`);
      return json(response, 200, { ok: true });
    }
    return fail(response, 404, "Endpoint not found.", "not_found");
  }

  const user = await requireUser(request, response, pool);
  if (!user) return true;
  if (!canCallAdminApi(user, method, route)) return fail(response, 403, "Access denied", "access_denied");
  if (method === "GET" && route === "/api/admin/access") return json(response, 200, { access: workspaceAccess(user) });
  const refundPhotoRoute = route.match(/^\/api\/admin\/refunds\/(\d+)\/photo$/);
  if (method === "GET" && refundPhotoRoute) {
    if (roleOf(user) !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const photo = await refunds.refundPhoto(pool, refundPhotoRoute[1]);
    if (!photo) return fail(response, 404, "Product photo not found.", "photo_not_found");
    response.writeHead(200, { "Content-Type": photo.mime, "Content-Length": photo.data.length, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" });
    response.end(photo.data); return true;
  }
  const refundDecisionRoute = route.match(/^\/api\/admin\/refunds\/(\d+)\/(decision|payout)$/);
  if (method === "POST" && refundDecisionRoute) {
    if (roleOf(user) !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request);
    if (refundDecisionRoute[2] === "decision") {
      await refunds.decideRefund(pool, user, refundDecisionRoute[1], body.decision, body.note);
    } else {
      await refunds.confirmPayout(pool, user, refundDecisionRoute[1], body.reference);
    }
    await activity(pool, user.id, "order.refund_reviewed", refundDecisionRoute[2] === "payout" ? "Payout confirmed" : String(body.decision));
    return json(response, 200, { ok: true });
  }
  if (method === "POST" && route === "/api/admin/stock-alerts/read") {
    await fifo.callFifo(pool, "SELECT public.jacoh_mark_stock_alerts_read(?) result", [user.id]);
    return json(response, 200, { ok: true });
  }
  if (route === "/api/admin/store-settings") {
    if (roleOf(user) !== "owner") return fail(response, 403, "Access denied", "access_denied");
    if (method === "GET") return json(response, 200, { settings: await readStoreSettings(pool), syncStatus: await dailySalesSummaryData.latestSyncStatus(pool) });
    if (method === "PUT") return json(response, 200, { settings: await saveStoreSettings(pool, await readJson(request), user) });
  }
  if (route === "/api/admin/daily-sales-sync/run") {
    if (roleOf(user) !== "owner") return fail(response, 403, "Access denied", "access_denied");
    if (method === "POST") {
      const sync = await dailySalesSummaryData.sendDailySalesSummary(pool, { trigger: "manual" });
      const syncStatus = await dailySalesSummaryData.latestSyncStatus(pool);
      if (sync.status === "failed") return fail(response, 500, sync.error || "Daily sales sync failed.", "daily_sales_sync_failed");
      return json(response, 200, { ...sync, syncStatus });
    }
  }
  if (route === "/api/admin/profile") {
    if (method === "GET") {
      const profile = await loadAdminProfile(pool, user);
      if (!profile) return fail(response, 404, "Profile not found.", "profile_not_found");
      return json(response, 200, { profile, passwordPolicy: ADMIN_PASSWORD_POLICY });
    }
    if (method === "PATCH") {
      const body = await readJson(request);
      const name = text(body.name, 120, "Full name");
      const phone = phoneNumber(body.phone, false);
      await pool.execute("UPDATE public.users SET full_name=?,phone=?,updated_at=now() WHERE id=? AND account_type IN (?,?)", [name, phone || null, user.id, "owner", "seller"]);
      await activity(pool, user.id, "account.profile_updated", "Profile details updated");
      const profile = await loadAdminProfile(pool, user);
      if (!profile) return fail(response, 404, "Profile not found.", "profile_not_found");
      return json(response, 200, { ok: true, profile });
    }
  }
  if (route === "/api/admin/profile/photo") {
    if (method === "GET") {
      const [photos] = await pool.execute("SELECT mime,data FROM public.admin_profile_photos WHERE user_id=? LIMIT 1", [user.id]);
      if (!photos.length) return fail(response, 404, "Profile photo not found.", "profile_photo_not_found");
      response.writeHead(200, { "Content-Type": photos[0].mime, "Content-Length": photos[0].data.length, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" });
      response.end(photos[0].data);
      return true;
    }
    if (method === "PUT") {
      const buffer = await readBuffer(request, MAX_ADMIN_PROFILE_PHOTO_BYTES);
      const mime = imageKind(buffer);
      if (!mime) return fail(response, 400, "Upload a JPG, PNG or WebP image.", "invalid_image");
      await pool.execute("INSERT INTO public.admin_profile_photos (user_id,mime,data,size) VALUES (?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET mime=EXCLUDED.mime,data=EXCLUDED.data,size=EXCLUDED.size,updated_at=now()", [user.id, mime, buffer, buffer.length]);
      return json(response, 200, { ok: true, path: "/api/admin/profile/photo" });
    }
  }
  if (method === "POST" && route === "/api/admin/profile/password") {
    const body = await readJson(request);
    if (typeof body.newPassword !== "string" || body.newPassword !== body.confirmPassword) return fail(response, 400, "The new password and confirmation do not match.", "password_mismatch");
    const newPass = password(body.newPassword);
    if ((ADMIN_PASSWORD_POLICY.requiresLetter && !/[A-Za-z]/.test(newPass)) || (ADMIN_PASSWORD_POLICY.requiresNumber && !/\d/.test(newPass))) {
      return fail(response, 400, "Use at least " + ADMIN_PASSWORD_POLICY.minLength + " characters with at least one letter and one number.", "weak_password");
    }
    const [rows] = await pool.execute("SELECT password_hash FROM public.users WHERE id=? AND account_type IN (?,?) LIMIT 1", [user.id, "owner", "seller"]);
    if (!rows.length) return fail(response, 404, "Profile not found.", "profile_not_found");
    if (!await bcrypt.compare(typeof body.currentPassword === "string" ? body.currentPassword : "", rows[0].password_hash)) return fail(response, 401, "Current password is incorrect.", "invalid_password");
    const hash = await bcrypt.hash(newPass, 12);
    await pool.execute("UPDATE public.users SET password_hash=? WHERE id=? AND account_type IN (?,?)", [hash, user.id, "owner", "seller"]);
    await pool.execute("DELETE FROM public.sessions WHERE user_id=?", [user.id]);
    await activity(pool, user.id, "account.password_changed", "Password changed");
    clearCookie(response, request, SESSION_COOKIE, true);
    return json(response, 200, { ok: true, redirect: "/sign-in" });
  }
  if (method === "POST" && route === "/api/uploads/product-image") {
    const buffer = await readBuffer(request, 2 * 1024 * 1024);
    const mime = imageKind(buffer);
    if (!mime) return fail(response, 400, "Upload a JPG, PNG or WebP image.", "invalid_image");
    const id = require("node:crypto").randomBytes(16).toString("hex");
    await pool.execute("INSERT INTO product_images (id,mime,data,size,uploaded_by) VALUES (?,?,?,?,?)", [id, mime, buffer, buffer.length, user.id]);
    return json(response, 201, { ok: true, path: `/api/uploads/${id}` });
  }
  if (method === "POST" && route === "/api/olap/refresh") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required for OLAP analytics.", "forbidden");
    return json(response, 200, await refreshOlapData(pool, user.id));
  }
  if (method === "GET" && route === "/api/olap/summary") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required for OLAP analytics.", "forbidden");
    try { return json(response, 200, await olapSummary(pool, url)); }
    catch (error) { if (error.statusCode) return fail(response, error.statusCode, error.message, "invalid_olap_filter"); throw error; }
  }
  if (method === "GET" && route === "/api/admin/search") return json(response, 200, await searchAdminData(pool, user, url.searchParams.get("q")));
  if (method === "GET" && route === "/api/dashboard/changes") return json(response, 200, { version: await dashboardDataVersion(pool) });
  if (method === "GET" && route === "/api/dashboard/period") {
    if (roleOf(user) !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const period = url.searchParams.get("period") || "today";
    if (!["today","week","month"].includes(period)) return fail(response, 400, "Choose Today, Week or Month.", "invalid_period");
    const ownerDashboard = await loadOwnerDashboardData(pool, period, url.searchParams.get("from") || "", url.searchParams.get("to") || "");
    return json(response, 200, { ownerDashboard, generatedAt: new Date().toISOString() });
  }
  if (method === "GET" && route === "/api/olap/cube") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required for OLAP analytics.", "forbidden");
    try {
      return json(response, 200, await olapCube.handleCubeRequest(pool, url), { "Cache-Control": "private, max-age=5, stale-while-revalidate=15" });
    } catch (error) {
      if (error.statusCode) return fail(response, error.statusCode, error.message, "invalid_olap_cube_request");
      throw error;
    }
  }
  if (method === "GET" && route === "/api/dashboard") return json(response, 200, await dashboard(pool, user, "all", url.searchParams.get("period") || "today"));
  if (method === "GET" && route === "/api/orders") {
    const [onlineOrders, settings] = await Promise.all([
      scopedOrderRows(pool, user, 5000, "all"),
      readStoreSettings(pool)
    ]);
    const walkInWorkspace = await walkInSalesData.loadWorkspaceData(pool, settings);
    return json(response, 200, { orders: salesHistoryData.combineRecords(onlineOrders, walkInWorkspace.walkInSales) });
  }
  if (method === "GET" && route === "/api/customers") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const data = await dashboard(pool, user, "all");
    return json(response, 200, { customers: data.customerDirectory, filterOptions: data.customerFilterOptions });
  }
  const customerProfileRoute = route.match(/^\/api\/customers\/(customer|user)-(\d+)$/);
  if (method === "GET" && customerProfileRoute) {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const transactionScope = "all";
    const profile = await customerDirectoryData.loadCustomerProfile(pool, customerProfileRoute[1] + "-" + customerProfileRoute[2], transactionScope);
    if (!profile) return fail(response, 404, "Customer not found.", "customer_not_found");
    profile.orders = profile.orders.map(order => ({ ...order, statusLabel: statusLabels[order.status] || order.status }));
    return json(response, 200, profile);
  }
  if (method === "POST" && route === "/api/customers") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request);
    const name = text(body.name, 120, "Full name");
    const phone = phoneNumber(body.phone);
    const address = text(body.deliveryAddress, 255, "Delivery address");
    const rawEmail = String(body.email || "").trim();
    const customerEmail = rawEmail ? email(rawEmail) : null;
    try {
      const customer = await customerDirectoryData.createWalkInCustomer(pool, { name, phone, address, email: customerEmail });
      await activity(pool, user.id, "customer.walk_in_created", "Walk-in customer " + customer.id + " created");
      return json(response, 201, { ok: true, customer });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY" || error.code === "23505") return fail(response, 409, "A customer already uses that email address.", "customer_email_in_use");
      throw error;
    }
  }
  if (method === "POST" && route === "/api/walk-in-sales") {
    try {
      const sale = await walkInSalesData.createWalkInSale(pool, user, await readJson(request));
      return json(response, 201, { ok: true, sale });
    } catch (error) {
      if (error.statusCode) return fail(response, error.statusCode, error.message, "invalid_walk_in_sale");
      throw error;
    }
  }
  if (method === "GET" && route === "/api/inquiries") { const data = await dashboard(pool, user, "all"); return json(response, 200, { inquiries: data.inquiries }); }
  if (method === "GET" && route === "/api/reports") {
    if (roleOf(user) !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    if (!url.searchParams.has("period") && (url.searchParams.has("from") || url.searchParams.has("to"))) {
      const report = await loadOwnerReportsData(
        pool, url.searchParams.get("from"), url.searchParams.get("to"), url.searchParams.get("breakdown")
      );
      return json(response, 200, report);
    }
    const selection = await resolveOwnerReportPeriod(pool, url.searchParams.get("period"), url.searchParams.get("value"), url.searchParams.get("from"), url.searchParams.get("to"));
    const report = await loadOwnerReportsData(pool, selection.from, selection.to, url.searchParams.get("breakdown"), selection.period);
    return json(response, 200, {
      ...report,
      period: selection.period,
      periodValue: selection.value,
      yearOptions: selection.yearOptions,
      currentMonth: selection.currentMonth,
      currentYear: selection.currentYear,
      periodOptions: REPORT_PERIOD_OPTIONS
    });
  }

  const customerAccountRoute = route.match(/^\/api\/customer-accounts\/(\d+)$/);
  if (method === "PATCH" && customerAccountRoute) {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request); const action = text(body.action, 16, "Account action");
    if (!new Set(["suspend", "enable"]).has(action)) return fail(response, 400, "Choose suspend or enable.", "invalid_account_action");
    let reason = ""; let permanent = false; let suspensionUntil = null; let durationDays = 0;
    if (action === "suspend") {
      reason = text(body.reason, 500, "Violation reason");
      if (reason.length < 5) return fail(response, 400, "Enter a brief violation reason of at least five characters.", "invalid_reason");
      if (typeof body.permanent !== "boolean") return fail(response, 400, "Choose a temporary or permanent suspension.", "invalid_duration");
      permanent = body.permanent;
      if (!permanent) {
        durationDays = Number(body.durationDays);
        if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) return fail(response, 400, "Temporary suspensions must be between 1 and 3,650 days.", "invalid_duration");
        suspensionUntil = expiryDate(durationDays);
      }
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [customerRows] = await connection.execute("SELECT id,email FROM users WHERE id=? AND account_type='customer' FOR UPDATE", [customerAccountRoute[1]]);
      if (!customerRows.length) { await connection.rollback(); return fail(response, 404, "Customer account not found.", "customer_not_found"); }
      const customer = customerRows[0];
      if (action === "enable") {
        await connection.execute("DELETE FROM customer_account_suspensions WHERE user_id=?", [customer.id]);
        await activity(connection, user.id, "customer.account_enabled", `${customer.email} enabled by Owner`);
        await connection.commit();
        return json(response, 200, { ok: true, status: "enabled" });
      }
      await connection.execute(
        `INSERT INTO customer_account_suspensions (user_id,suspended_by,reason,permanent,suspended_until)
         VALUES (?,?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET suspended_by=EXCLUDED.suspended_by,reason=EXCLUDED.reason,permanent=EXCLUDED.permanent,suspended_until=EXCLUDED.suspended_until,created_at=now()`,
        [customer.id, user.id, reason, permanent ? 1 : 0, suspensionUntil]
      );
      await connection.execute("DELETE FROM sessions WHERE user_id=?", [customer.id]);
      await activity(connection, user.id, "customer.account_suspended", `${customer.email} · ${permanent ? "permanent suspension" : `suspended until ${suspensionUntil}`} · ${reason}`);
      await connection.commit();
      return json(response, 200, { ok: true, status: permanent ? "permanent" : "temporary", suspensionUntil, durationDays });
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  const orderStatus = route.match(/^\/api\/orders\/([A-Z0-9-]+)\/status$/i);
  if (method === "PATCH" && orderStatus) {
    const body = await readJson(request);
    const next = body.status ? text(body.status, 24, "Order status") : null;
    if (next && !validStatuses.has(next)) return fail(response, 400, "Choose a valid order status.", "invalid_status");
    const hasCourier = Object.prototype.hasOwnProperty.call(body, "courierName");
    const requestedCourier = hasCourier ? text(body.courierName, 100, "Courier") : null;
    const trackingNumber = typeof body.trackingNumber === "string" ? body.trackingNumber.trim() : "";
    if (trackingNumber.length > 120) return fail(response, 400, "Tracking number must be 120 characters or fewer.", "invalid_tracking_number");
    if (!next && !hasCourier && !trackingNumber) return fail(response, 400, "Choose an order update.", "missing_order_update");
    const [rows] = sharesStoreData(user)
      ? await pool.execute("SELECT status,payment_method paymentMethod,tracking_number trackingNumber,courier_name courierName,logistics_provider logisticsProvider,1 seller_count FROM orders WHERE id=? LIMIT 1", [orderStatus[1]])
      : await pool.execute("SELECT o.status,o.payment_method paymentMethod,o.tracking_number trackingNumber,o.courier_name courierName,o.logistics_provider logisticsProvider,COUNT(DISTINCT i.seller_id) seller_count FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.id=? AND EXISTS (SELECT 1 FROM order_items mine WHERE mine.order_id=o.id AND mine.seller_id=?) GROUP BY o.id,o.status,o.payment_method,o.tracking_number,o.courier_name,o.logistics_provider LIMIT 1", [orderStatus[1], user.id]);
    if (!rows.length) return fail(response, 404, "Order not found.", "order_not_found");
    if (user.account_type !== "owner" && Number(rows[0].seller_count) > 1) return fail(response, 403, "Only the store owner can update a multi-seller order.", "mixed_seller_order");
    const current = rows[0].status;
    if (next && !(transitions[current] || []).includes(next)) return fail(response, 409, "That order status transition is not allowed.", "invalid_transition");
    if ((hasCourier || trackingNumber) && ["out_for_delivery", "completed", "cancelled"].includes(current)) {
      return fail(response, 409, "Courier and tracking details can only be changed before the order is shipped.", "delivery_locked");
    }
    if (next === "out_for_delivery" && !trackingNumber && !String(rows[0].trackingNumber || "").trim()) {
      return fail(response, 400, "Add a tracking number before marking this order as shipped.", "tracking_required");
    }
    let courierName = null;
    if (hasCourier) {
      const settings = await readStoreSettings(pool);
      const configured = (settings.couriers || []).find(courier => courier.name.toLowerCase() === requestedCourier.toLowerCase());
      const existingCourierName = rows[0].courierName || logisticsName(rows[0].logisticsProvider);
      const sameExisting = String(existingCourierName || "").toLowerCase() === requestedCourier.toLowerCase();
      if (!configured && !sameExisting) return fail(response, 400, "Choose a courier from Store Settings > Delivery.", "invalid_courier");
      courierName = configured?.name || rows[0].courierName || null;
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (next === "cancelled") await productData.returnOrderStock(connection, orderStatus[1], user.id);
      const updates = [];
      const params = [];
      if (next) { updates.push("status=?"); params.push(next); }
      if (trackingNumber) { updates.push("tracking_number=?"); params.push(trackingNumber); }
      if (courierName) { updates.push("courier_name=?"); params.push(courierName); }
      updates.push("updated_at=now()");
      const [updated] = await connection.execute(
        `UPDATE orders SET ${updates.join(",")} WHERE id=? AND status=?`,
        [...params, orderStatus[1], current]
      );
      if (!updated.affectedRows) { await connection.rollback(); return fail(response, 409, "Order changed. Refresh and try again.", "invalid_transition"); }
      const detail = next
        ? `${orderStatus[1]} → ${next}`
        : `${orderStatus[1]} · delivery details updated${courierName ? " · " + courierName : ""}${trackingNumber ? " · " + trackingNumber : ""}`;
      await activity(connection, user.id, next ? "order.status" : "order.delivery", detail);
      await connection.commit();
      return json(response, 200, { ok: true, status: next || current, courierName: courierName || rows[0].courierName || "", trackingNumber: trackingNumber || rows[0].trackingNumber || "" });
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  if (method === "POST" && route === "/api/products") {
    return json(response, 201, await productData.saveProduct(pool, user, null, await readJson(request)));
  }

  const restoreProductRoute = route.match(/^\/api\/products\/([a-z0-9-]+)\/restore$/i);
  if (method === "POST" && restoreProductRoute) {
    const [rows] = await pool.execute("SELECT id,seller_id,name FROM products WHERE id=? AND organization_id=? AND active=0 LIMIT 1", [restoreProductRoute[1], JACOH_ORGANIZATION_ID]);
    const product = rows[0];
    if (!product) return fail(response, 404, "Inactive product not found.", "product_not_found");
    await pool.execute("UPDATE products SET active=1 WHERE id=? AND organization_id=? AND active=0", [product.id, JACOH_ORGANIZATION_ID]);
    await activity(pool, user.id, "product.restored", product.name);
    return json(response, 200, { ok: true });
  }

  const productRoute = route.match(/^\/api\/products\/([a-z0-9-]+)$/i);
  if (productRoute && method === "PUT") return json(response, 200, await productData.saveProduct(pool, user, productRoute[1], await readJson(request)));
  if (productRoute && method === "DELETE") {
    const [rows] = await pool.execute("SELECT id,seller_id,stock,name FROM products WHERE id=? AND organization_id=? AND active=1 LIMIT 1", [productRoute[1], JACOH_ORGANIZATION_ID]); const existing = rows[0];
    if (!existing) return fail(response, 404, "Product not found.", "product_not_found");
    if (method === "DELETE") {
      await pool.execute("UPDATE products SET active=0 WHERE id=? AND organization_id=?", [existing.id, JACOH_ORGANIZATION_ID]);
      await activity(pool, user.id, "product.archived", existing.name);
      return json(response, 200, { ok: true });
    }

  }

  if (method === "POST" && route === "/api/suppliers") {
    const settings = await readStoreSettings(pool);
    const supplier = await inventoryDataLayer().createSupplier(pool, user, await readJson(request), settings.couriers);
    return json(response, 201, { ok: true, supplier });
  }
  const supplierRoute = route.match(/^\/api\/suppliers\/([a-f0-9]{32})$/i);
  if (method === "PUT" && supplierRoute) {
    const settings = await readStoreSettings(pool);
    const supplier = await inventoryDataLayer().updateSupplier(pool, user, supplierRoute[1], await readJson(request), settings.couriers);
    return json(response, 200, { ok: true, supplier });
  }
  if (method === "POST" && route === "/api/stock-orders") {
    const settings = await readStoreSettings(pool);
    const order = await inventoryDataLayer().createStockOrder(pool, user, await readJson(request), settings.couriers);
    return json(response, 201, order);
  }
  const stockOrderRoute = route.match(/^\/api\/stock-orders\/([a-z0-9-]+)$/i);
  if (method === "PATCH" && stockOrderRoute) {
    const body = await readJson(request);
    const status = String(body.status || "").toLowerCase();
    if (!["received", "cancelled"].includes(status)) return fail(response, 400, "Choose a valid order status.", "invalid_status");
    const result = status === "received"
      ? await inventoryDataLayer().receiveStockOrder(pool, user, stockOrderRoute[1], body.tracking)
      : await inventoryDataLayer().cancelStockOrder(pool, user, stockOrderRoute[1], body.reason);
    return json(response, 200, result);
  }
  const lotsRoute = route.match(/^\/api\/inventory\/variants\/([a-z0-9-]+)\/lots$/i);
  if (method === "GET" && lotsRoute) {
    return json(response, 200, await inventoryDataLayer().loadLots(pool, lotsRoute[1]));
  }
  const adjustmentRoute = route.match(/^\/api\/inventory\/variants\/([a-z0-9-]+)\/adjust$/i);
  if (method === "POST" && adjustmentRoute) {
    return json(response, 200, await inventoryDataLayer().adjustStock(pool, user, adjustmentRoute[1], await readJson(request)));
  }
  const stockRoute = route.match(/^\/api\/products\/([a-z0-9-]+)\/stock$/i);
  if (method === "POST" && stockRoute) {
    const result = await inventoryDataLayer().receiveStockDirect(pool, user, stockRoute[1], await readJson(request));
    return json(response, 200, result);
  }

  if (method === "GET" && route === "/api/staff") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const data = await dashboard(pool, user, "all"); return json(response, 200, { users: data.portalUsers || [], staff: data.staff, sellers: data.sellers });
  }
  if (method === "POST" && route === "/api/staff") {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request); const name = text(body.name, 120, "Full name"); const address = email(body.email); const phone = phoneNumber(body.phone); const temporaryPassword = randomToken(18);
    try {
      const hash = await bcrypt.hash(temporaryPassword, 12);
      const [result] = await pool.execute("INSERT INTO users (email,full_name,phone,password_hash,account_type) VALUES (?,?,?,?,'seller')", [address,name,phone,hash]);
      await activity(pool, user.id, "seller.created", address);
      return json(response, 201, { id: Number(result.insertId), name, email: address, phone, temporaryPassword, accountType: "staff" });
    } catch (error) { if (error.code === "ER_DUP_ENTRY") return fail(response, 409, "An account with that email already exists.", "email_in_use"); throw error; }
  }
  const staffRoute = route.match(/^\/api\/staff\/(\d+)$/);
  if (method === "PATCH" && staffRoute) {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request);
    if (typeof body.active !== "boolean") return fail(response, 400, "Choose whether to activate or deactivate this Staff account.", "invalid_status");
    const active = body.active;
    const [rows] = await pool.execute("SELECT email FROM users WHERE id=? AND account_type='seller' LIMIT 1", [staffRoute[1]]);
    if (!rows.length) return fail(response, 404, "Staff account not found.", "staff_not_found");
    await pool.execute("UPDATE users SET active=? WHERE id=?", [active ? 1 : 0, staffRoute[1]]);
    if (!active) await pool.execute("DELETE FROM sessions WHERE user_id=?", [staffRoute[1]]);
    await activity(pool, user.id, active ? "seller.activated" : "seller.deactivated", rows[0].email);
    return json(response, 200, { ok: true, active });
  }
  const portalUserRoute = route.match(/^\/api\/users\/(\d+)$/);
  if (method === "PATCH" && portalUserRoute) {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const body = await readJson(request);
    const name = text(body.name, 120, "Full name");
    const phone = phoneNumber(body.phone, false);
    const [rows] = await pool.execute("SELECT id,email,account_type accountType FROM users WHERE id=? AND account_type IN ('owner','seller') LIMIT 1", [portalUserRoute[1]]);
    if (!rows.length) return fail(response, 404, "Portal user not found.", "user_not_found");
    await pool.execute("UPDATE users SET full_name=?,phone=?,updated_at=now() WHERE id=? AND account_type IN ('owner','seller')", [name, phone || null, portalUserRoute[1]]);
    await activity(pool, user.id, "portal_user.updated", rows[0].email);
    return json(response, 200, { ok: true, id: Number(rows[0].id), name, email: rows[0].email, phone, role: roleOf(rows[0].accountType) === "owner" ? "Owner" : "Staff" });
  }
  const resetStaffRoute = route.match(/^\/api\/staff\/(\d+)\/reset-password$/);
  if (method === "POST" && resetStaffRoute) {
    if (user.account_type !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    const [rows] = await pool.execute("SELECT id,email FROM users WHERE id=? AND account_type='seller' LIMIT 1", [resetStaffRoute[1]]);
    if (!rows.length) return fail(response, 404, "Staff account not found.", "staff_not_found");
    const temporaryPassword = randomToken(18);
    const hash = await bcrypt.hash(temporaryPassword, 12);
    await pool.execute("UPDATE users SET password_hash=? WHERE id=?", [hash, resetStaffRoute[1]]);
    await pool.execute("DELETE FROM sessions WHERE user_id=?", [resetStaffRoute[1]]);
    await activity(pool, user.id, "seller.password_reset", rows[0].email);
    return json(response, 200, { email: rows[0].email, temporaryPassword });
  }

  const inquiryRoute = route.match(/^\/api\/inquiries\/(\d+)$/);
  if (method === "PATCH" && inquiryRoute) {
    const body = await readJson(request);
    const responseText = text(body.response || "", 4000, "Response", false);
    const requestedStatus = body.status ? text(body.status, 24, "Inquiry status") : "";
    if (requestedStatus && !new Set(["open", "processing", "resolved"]).has(requestedStatus)) return fail(response, 400, "Choose a valid inquiry status.", "invalid_status");
    const status = responseText ? "resolved" : requestedStatus || "open";
    const [result] = await pool.execute(
      `UPDATE inquiries SET status=?,response=?,responded_by=CASE WHEN ?<>'' THEN ? ELSE responded_by END,
       responded_at=CASE WHEN ?<>'' THEN now() ELSE responded_at END,updated_at=now()
       WHERE id=?${sharesStoreData(user) ? "" : " AND seller_id=?"}`,
      sharesStoreData(user)
        ? [status,responseText || null,responseText,user.id,responseText,inquiryRoute[1]]
        : [status,responseText || null,responseText,user.id,responseText,inquiryRoute[1],user.id]
    );
    if (!result.affectedRows) return fail(response, 404, "Inquiry not found.", "inquiry_not_found");
    await activity(pool, user.id, responseText ? "inquiry.replied" : "inquiry.updated", `Inquiry ${inquiryRoute[1]}: ${status}`);
    return json(response, 200, { ok: true });
  }

  if (route === "/api/activity") {
    if (roleOf(user) !== "owner") return fail(response, 403, "Owner access is required.", "forbidden");
    if (method === "GET") {
      const result = await activityData.loadActivity(pool, {
        page: url.searchParams.get("page"),
        search: url.searchParams.get("search"),
        module: url.searchParams.get("module"),
        role: url.searchParams.get("role")
      });
      return json(response, 200, result);
    }
    if (method === "POST") {
      const body = await readJson(request);
      const action = text(body.action, 16, "Report action");
      const report = text(body.report, 16, "Report type");
      const period = text(body.period || "", 120, "Covered period", false);
      if (!["export", "print"].includes(action) || !["sales", "inventory"].includes(report) || (report === "inventory" && action !== "export")) {
        return fail(response, 400, "Choose a valid report action.", "invalid_report_action");
      }
      const reportName = report === "inventory" ? "Inventory report" : "Sales report";
      const actionLabel = reportName + (action === "export" ? " exported" : " printed");
      const resultLabel = period || "Success";
      await activity(pool, user.id, action === "export" ? "report.exported" : "report.printed", reportName + " · " + resultLabel, {
        module: "Reports", action: actionLabel, coveredPeriodResult: resultLabel
      });
      return json(response, 201, { ok: true });
    }
  }
  return false;
}

module.exports = { dispatchApi };
