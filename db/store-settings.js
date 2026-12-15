const { writeActivity } = require("./activity");
const { JACOH_ORGANIZATION_ID: ORG } = require("../src/organization");
const PAYMENT_KEYS = ["cash", "cash_on_delivery", "gcash", "maya", "card", "bank_transfer", "qrph"];
const defaults = {
  profile: { businessName: "JACOH Apparel", tagline: "", address: "", phone: "", email: "", status: "Active" },
  payments: { cash: true, cash_on_delivery: true, gcash: true, maya: true, card: false, bank_transfer: false, qrph: true },
  couriers: [
    { name: "Flash Express", shippingFee: 120, estimatedDays: 3 },
    { name: "Ninja Van", shippingFee: 120, estimatedDays: 3 },
    { name: "Lalamove", shippingFee: 120, estimatedDays: 1 },
    { name: "J&T Express", shippingFee: 120, estimatedDays: 3 },
    { name: "LBC", shippingFee: 120, estimatedDays: 3 },
    { name: "Own Delivery", shippingFee: 120, estimatedDays: 1 }
  ],
  receipt: { lowStockThreshold: 5, freeShippingMinimum: 3500, currency: "PHP", header: "JACOH Apparel", footer: "Thank you for shopping with JACOH.", dailySyncTime: "17:00" }
};
const cleanString = (value, max, required = false) => {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw Object.assign(new Error("Check required text fields."), { statusCode: 400 });
  return value.trim();
};
const nonnegative = value => {
  if (value === "" || value === null || !Number.isFinite(Number(value)) || Number(value) < 0) throw Object.assign(new Error("Numbers must be zero or higher."), { statusCode: 400 });
  return Number(value);
};
function validateSettings(input) {
  if (!input || typeof input !== "object") throw Object.assign(new Error("Settings are required."), { statusCode: 400 });
  const p = input.profile || {}, r = input.receipt || {}, c = input.couriers;
  if (!Array.isArray(c) || !c.length || c.length > 30) throw Object.assign(new Error("Add at least one courier."), { statusCode: 400 });
  const names = new Set();
  const couriers = c.map(row => {
    const name = cleanString(row.name, 100, true);
    if (names.has(name.toLowerCase())) throw Object.assign(new Error("Courier names must be unique."), { statusCode: 400 });
    names.add(name.toLowerCase());
    return { name, shippingFee: nonnegative(row.shippingFee), estimatedDays: nonnegative(row.estimatedDays) };
  });
  const payments = Object.fromEntries(PAYMENT_KEYS.map(key => [key, input.payments?.[key] === true]));
  const status = cleanString(p.status, 16, true);
  if (!["Active", "Inactive"].includes(status)) throw Object.assign(new Error("Invalid store status."), { statusCode: 400 });
  const currency = cleanString(r.currency, 3, true);
  if (currency !== "PHP") throw Object.assign(new Error("Currency must be PHP."), { statusCode: 400 });
  const dailySyncTime = cleanString(r.dailySyncTime, 5, true);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dailySyncTime)) throw Object.assign(new Error("Choose a valid daily sync time."), { statusCode: 400 });
  const lowStockThreshold = nonnegative(r.lowStockThreshold);
  if (!Number.isSafeInteger(lowStockThreshold) || lowStockThreshold > 999999999) throw Object.assign(new Error("Enter a whole-number stock threshold."), { statusCode: 400 });
  const email = cleanString(p.email, 254);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Object.assign(new Error("Enter a valid store email."), { statusCode: 400 });
  return {
    profile: { businessName: cleanString(p.businessName, 160, true), tagline: cleanString(p.tagline, 250), address: cleanString(p.address, 500, input._section === "profile"), phone: cleanString(p.phone, 40, input._section === "profile"), email, status },
    payments, couriers,
    receipt: { lowStockThreshold, freeShippingMinimum: nonnegative(r.freeShippingMinimum), currency, header: cleanString(r.header, 250, true), footer: cleanString(r.footer, 500, true), dailySyncTime }
  };
}
async function readStoreSettings(pool) {
  const [rows] = await pool.execute("SELECT settings FROM store_settings WHERE id=1 AND organization_id=?", [ORG]);
  const saved = rows[0]?.settings || {};
  return { ...defaults, ...saved, profile: { ...defaults.profile, ...saved.profile }, payments: { ...defaults.payments, ...saved.payments }, receipt: { ...defaults.receipt, ...saved.receipt }, couriers: Array.isArray(saved.couriers) ? saved.couriers : defaults.couriers };
}
async function saveStoreSettings(pool, input, user = null) {
  const value = validateSettings(input);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const current = await readStoreSettings(connection);
    const [saved] = await connection.execute("INSERT INTO store_settings (id,organization_id,settings,updated_at) VALUES (1,?,?::jsonb,now()) ON CONFLICT (id) DO UPDATE SET settings=excluded.settings,updated_at=excluded.updated_at WHERE store_settings.organization_id=?", [ORG, JSON.stringify(value), ORG]);
    if (!saved.affectedRows) throw Object.assign(new Error("Store settings could not be saved."), { statusCode: 409 });
    if (current.receipt.dailySyncTime !== value.receipt.dailySyncTime) {
      const [todayRows] = await connection.execute("SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text today");
      const today = String(todayRows[0].today).slice(0, 10);
      const [stateRows] = await connection.execute(
        "SELECT active_time::text activeTime,pending_time::text pendingTime,effective_date::text effectiveDate " +
        "FROM public.daily_sales_sync_state WHERE organization_id=1 FOR UPDATE"
      );
      const state = stateRows[0];
      const effectiveDate = String(state?.effectiveDate || "").slice(0, 10);
      const activeTime = state
        ? (effectiveDate <= today ? state.pendingTime : state.activeTime)
        : current.receipt.dailySyncTime;
      await connection.execute(
        "INSERT INTO public.daily_sales_sync_state (organization_id,active_time,pending_time,effective_date,updated_at) " +
        "VALUES (1,?::time,?::time,(now() AT TIME ZONE 'Asia/Manila')::date+1,now()) " +
        "ON CONFLICT (organization_id) DO UPDATE SET active_time=excluded.active_time,pending_time=excluded.pending_time," +
        "effective_date=excluded.effective_date,updated_at=now()",
        [activeTime, value.receipt.dailySyncTime]
      );
    }
    if (user?.id) await writeActivity(connection, user.id, "store.settings_saved", "Store settings saved");
    await connection.commit();
    return value;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
module.exports = { PAYMENT_KEYS, defaults, readStoreSettings, saveStoreSettings, validateSettings };
