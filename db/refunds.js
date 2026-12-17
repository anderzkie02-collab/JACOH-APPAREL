const { JACOH_ORGANIZATION_ID: ORG } = require("../src/organization");
const { roleOf } = require("./admin-access");
const { imageKind } = require("../src/image-kind");

const WINDOW_DAYS = 7;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const REFUND_CATEGORIES = Object.freeze([
  { value: "damaged", label: "Damaged or defective" },
  { value: "wrong_item", label: "Wrong item received" },
  { value: "size_fit", label: "Size or fit issue" },
  { value: "not_as_described", label: "Item not as described" },
  { value: "other", label: "Other" }
]);
const scopedOrder = `EXISTS (SELECT 1 FROM order_items i JOIN products p ON p.id=i.product_id
  WHERE i.order_id=o.id AND p.organization_id=?::uuid)
  AND NOT EXISTS (SELECT 1 FROM order_items i LEFT JOIN products p ON p.id=i.product_id
  WHERE i.order_id=o.id AND (p.organization_id IS NULL OR p.organization_id<>?::uuid))`;
function problem(message, statusCode = 400) { return Object.assign(new Error(message), { statusCode }); }
function validReason(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 5 || reason.length > 1000) throw problem("Enter a reason between 5 and 1,000 characters.");
  return reason;
}
function validateEvidence(input = {}) {
  const category = String(input.category || "");
  if (!REFUND_CATEGORIES.some(item => item.value === category)) throw problem("Choose a refund category.");
  const reason = validReason(input.description);
  const photo = input.photo;
  const mime = imageKind(photo);
  if (!mime || photo.length > MAX_PHOTO_BYTES) throw problem("Upload a JPG, PNG or WebP product photo up to 3 MB.");
  return { category, reason, photo, mime };
}
async function requestRefund(pool, userId, orderId, input) {
  const { category, reason, photo, mime } = validateEvidence(input);
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [orders] = await c.execute(`SELECT o.id,o.total,
      (coalesce(o.jacoh_delivered_at,o.updated_at) >= now() - interval '7 days'
       AND coalesce(o.jacoh_delivered_at,o.updated_at) <= now()) eligible
      FROM orders o JOIN customers c ON c.id=o.customer_id
      WHERE o.id=? AND c.user_id=? AND o.status='completed'
        AND o.payment_status IN ('paid','due_on_delivery') AND o.total>0 AND ${scopedOrder} FOR UPDATE OF o`,
      [orderId, userId, ORG, ORG]);
    if (!orders[0] || !orders[0].eligible) throw problem("This order is not eligible for a refund request.", 409);
    const [existing] = await c.execute("SELECT id FROM jacoh_refund_requests WHERE organization_id=?::uuid AND order_id=?", [ORG, orderId]);
    if (existing.length) throw problem("A refund request already exists for this order.", 409);
    await c.execute("INSERT INTO jacoh_refund_requests (organization_id,order_id,customer_user_id,reason,amount,category,photo_mime,photo_data) VALUES (?::uuid,?,?,?,?,?,?,?)", [ORG, orderId, userId, reason, orders[0].total, category, mime, photo]);
    await c.commit();
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}
async function customerRefunds(pool, userId) {
  const [rows] = await pool.execute(`SELECT o.id orderId,
    (o.status='completed' AND o.payment_status IN ('paid','due_on_delivery') AND o.total>0
      AND coalesce(o.jacoh_delivered_at,o.updated_at) BETWEEN now()-interval '7 days' AND now()
      AND r.id IS NULL AND ${scopedOrder}) canRequest,
    r.status,r.amount,r.requested_at requestedAt,r.decision_note decisionNote,
    r.payout_confirmed_at payoutConfirmedAt
    FROM orders o JOIN customers c ON c.id=o.customer_id
    LEFT JOIN jacoh_refund_requests r ON r.order_id=o.id AND r.organization_id=?::uuid
    WHERE c.user_id=? AND ${scopedOrder}`,
  [ORG, ORG, ORG, userId, ORG, ORG]);
  return rows;
}
async function listRefunds(pool) {
  const [rows] = await pool.execute(`SELECT r.id,r.order_id orderId,r.reason,r.amount,r.status,
    r.requested_at requestedAt,r.decision_note decisionNote,r.payout_confirmed_at payoutConfirmedAt,
    r.category,(r.photo_data IS NOT NULL) hasPhoto,
    c.full_name customerName FROM jacoh_refund_requests r JOIN users c ON c.id=r.customer_user_id
    WHERE r.organization_id=?::uuid ORDER BY r.requested_at DESC`, [ORG]);
  return rows.map(row => ({ ...row, categoryLabel: REFUND_CATEGORIES.find(item => item.value === row.category)?.label || "Not recorded" }));
}
async function refundPhoto(pool, id, customerUserId = null) {
  const [rows] = await pool.execute(`SELECT photo_mime mime,photo_data data FROM jacoh_refund_requests
    WHERE id=? AND organization_id=?::uuid AND photo_data IS NOT NULL${customerUserId === null ? "" : " AND customer_user_id=?"}`,
  customerUserId === null ? [id, ORG] : [id, ORG, customerUserId]);
  return rows[0] || null;
}
async function decideRefund(pool, user, id, decision, note) {
  if (roleOf(user) !== "owner") throw problem("Owner access is required.", 403);
  if (!["approved", "rejected"].includes(decision)) throw problem("Choose a valid decision.");
  note = String(note || "").trim();
  if (note.length > 1000) throw problem("The note is too long.");
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.execute("SELECT status FROM jacoh_refund_requests WHERE id=? AND organization_id=?::uuid FOR UPDATE", [id, ORG]);
    if (!rows.length) throw problem("Refund request not found.", 404);
    if (rows[0].status !== "pending") throw problem("This request has already been reviewed.", 409);
    await c.execute("UPDATE jacoh_refund_requests SET status=?,decided_at=now(),decided_by=?,decision_note=? WHERE id=? AND organization_id=?::uuid", [decision, user.id, note, id, ORG]);
    if (decision === "approved") {
      await c.execute("SELECT public.jacoh_refresh_net_daily_summary((o.created_at AT TIME ZONE 'Asia/Manila')::date) FROM orders o JOIN jacoh_refund_requests r ON r.order_id=o.id WHERE r.id=? AND r.organization_id=?::uuid", [id, ORG]);
    }
    await c.commit();
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}
async function confirmPayout(pool, user, id, reference) {
  if (roleOf(user) !== "owner") throw problem("Owner access is required.", 403);
  reference = String(reference || "").trim();
  if (reference.length < 3 || reference.length > 120) throw problem("Enter a payout reference of 3 to 120 characters.");
  const [result] = await pool.execute("UPDATE jacoh_refund_requests SET payout_confirmed_at=now(),payout_reference=? WHERE id=? AND organization_id=?::uuid AND status='approved' AND payout_confirmed_at IS NULL", [reference, id, ORG]);
  if (!result.affectedRows) throw problem("This payout cannot be confirmed.", 409);
}
module.exports = { WINDOW_DAYS, MAX_PHOTO_BYTES, REFUND_CATEGORIES, validReason, validateEvidence, requestRefund, customerRefunds, listRefunds, refundPhoto, decideRefund, confirmPayout };
