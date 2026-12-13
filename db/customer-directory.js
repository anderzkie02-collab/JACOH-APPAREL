const TYPE_OPTIONS = [
  { value: "registered", label: "Registered" },
  { value: "walk_in", label: "Walk-in" }
];
const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" }
];

function transactionScopeClause(scope, alias = "o") {
  if (scope === "all") return alias + ".id IS NOT NULL";
  if (scope !== "live" && scope !== "demo") throw Object.assign(new Error("Choose live or demo transactions."), { statusCode: 400 });
  return scope === "demo" ? alias + ".id LIKE 'JH-TEST-%'" : alias + ".id NOT LIKE 'JH-TEST-%'";
}

function jsonObject(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function normalizeCustomer(row) {
  const details = jsonObject(row.addressDetails);
  const accountId = row.userId == null ? null : Number(row.userId);
  const accountActive = row.accountActive === true || row.accountActive === "true" || row.accountActive === "t" || Number(row.accountActive) === 1;
  const isRestricted = row.suspensionStatus === "temporary" || row.suspensionStatus === "permanent";
  const hasAccount = accountId != null;
  const isActive = hasAccount && accountActive && !isRestricted;
  const type = row.type === "walk_in" ? "walk_in" : "registered";
  const location = [row.address || details.formattedStreet, row.city || details.formattedCity || details.province].filter(value => String(value || "").trim()).join(", ");
  return {
    key: row.key || (row.customerId != null ? "customer-" + row.customerId : "user-" + row.userId),
    customerId: row.customerId == null ? null : Number(row.customerId),
    userId: accountId,
    hasAccount,
    name: row.name || "",
    email: row.email || "",
    phone: row.phone || "",
    address: row.address || "",
    city: row.city || "",
    location,
    type,
    typeLabel: TYPE_OPTIONS.find(option => option.value === type)?.label || TYPE_OPTIONS[0].label,
    statusValue: hasAccount ? (isActive ? "active" : "inactive") : "",
    statusLabel: hasAccount ? (isActive ? "Active" : "Inactive") : "",
    orderCount: Number(row.orderCount || 0),
    lifetimeSpend: Number(row.lifetimeSpend || 0),
    lastOrder: row.lastOrder || null,
    accountActive,
    createdAt: row.createdAt || null,
    suspensionReason: row.suspensionReason || "",
    suspensionUntil: row.suspensionUntil || null,
    suspensionPermanent: Boolean(row.suspensionPermanent),
    suspensionChangedAt: row.suspensionChangedAt || null,
    suspendedBy: row.suspendedBy || "",
    suspensionStatus: row.suspensionStatus || "enabled",
    addressDetails: details
  };
}

async function loadCustomerDirectory(pool, transactionScope) {
  const query = "WITH directory AS (" +
    " SELECT 'customer-' || c.id::text key,c.id customerId,u.id userId,c.full_name name,COALESCE(c.email,u.email) email," +
    " c.phone,c.address,c.city,c.address_details addressDetails," +
    " CASE WHEN u.id IS NOT NULL THEN 'registered' ELSE c.customer_type END type," +
    " u.active accountActive,COALESCE(u.created_at,c.created_at) createdAt," +
    " ca.reason suspensionReason,ca.suspended_until suspensionUntil,ca.permanent suspensionPermanent," +
    " ca.created_at suspensionChangedAt,actor.full_name suspendedBy," +
    " CASE WHEN u.id IS NULL THEN 'enabled' WHEN ca.user_id IS NULL THEN 'enabled'" +
    " WHEN ca.permanent=1 OR ca.suspended_until IS NULL THEN 'permanent'" +
    " WHEN ca.suspended_until>now() THEN 'temporary' ELSE 'expired' END suspensionStatus" +
    " FROM customers c LEFT JOIN users u ON u.account_type='customer'" +
    " AND (u.id=c.user_id OR (c.customer_type='registered' AND c.user_id IS NULL AND lower(u.email)=lower(c.email)))" +
    " LEFT JOIN customer_account_suspensions ca ON ca.user_id=u.id" +
    " LEFT JOIN users actor ON actor.id=ca.suspended_by" +
    " UNION ALL" +
    " SELECT 'user-' || u.id::text key,NULL::bigint customerId,u.id userId,u.full_name name,u.email," +
    " ''::varchar phone,''::varchar address,''::varchar city,'{}'::jsonb addressDetails," +
    " 'registered'::text type,u.active accountActive,u.created_at createdAt," +
    " ca.reason suspensionReason,ca.suspended_until suspensionUntil,ca.permanent suspensionPermanent," +
    " ca.created_at suspensionChangedAt,actor.full_name suspendedBy," +
    " CASE WHEN ca.user_id IS NULL THEN 'enabled' WHEN ca.permanent=1 OR ca.suspended_until IS NULL THEN 'permanent'" +
    " WHEN ca.suspended_until>now() THEN 'temporary' ELSE 'expired' END suspensionStatus" +
    " FROM users u LEFT JOIN customers c ON c.user_id=u.id" +
    " OR (c.customer_type='registered' AND c.user_id IS NULL AND lower(c.email)=lower(u.email))" +
    " LEFT JOIN customer_account_suspensions ca ON ca.user_id=u.id" +
    " LEFT JOIN users actor ON actor.id=ca.suspended_by" +
    " WHERE u.account_type='customer' AND c.id IS NULL" +
    "), completed_orders AS (" +
    " SELECT o.customer_id,COUNT(*) orderCount,COALESCE(SUM(o.total),0) lifetimeSpend,MAX(o.created_at) lastOrder" +
    " FROM orders o WHERE o.status='completed' AND " + transactionScopeClause(transactionScope) +
    " GROUP BY o.customer_id" +
    "), completed_walk_in_sales AS (" +
    " SELECT ws.customer_id,COUNT(*) orderCount,COALESCE(SUM(ws.total),0) lifetimeSpend,MAX(ws.created_at) lastOrder" +
    " FROM walk_in_sales ws WHERE " + transactionScopeClause(transactionScope, "ws") +
    " GROUP BY ws.customer_id" +
    ") SELECT d.*," +
    " CASE WHEN d.type='walk_in' THEN COALESCE(w.orderCount,0) ELSE COALESCE(o.orderCount,0) END orderCount," +
    " CASE WHEN d.type='walk_in' THEN COALESCE(w.lifetimeSpend,0) ELSE COALESCE(o.lifetimeSpend,0) END lifetimeSpend," +
    " CASE WHEN d.type='walk_in' THEN w.lastOrder ELSE o.lastOrder END lastOrder" +
    " FROM directory d LEFT JOIN completed_orders o ON o.customer_id=d.customerId" +
    " LEFT JOIN completed_walk_in_sales w ON w.customer_id=d.customerId ORDER BY lower(d.name),d.key";
  const [rows] = await pool.execute(query);
  return {
    customers: rows.map(normalizeCustomer),
    filterOptions: { statuses: STATUS_OPTIONS, types: TYPE_OPTIONS }
  };
}

async function loadCustomerProfile(pool, key, transactionScope) {
  const match = /^(customer|user)-(\d+)$/.exec(String(key || ""));
  if (!match) return null;
  const fields = "c.id customerId,u.id userId,COALESCE(c.full_name,u.full_name) name,COALESCE(c.email,u.email) email," +
    "COALESCE(c.phone,'') phone,COALESCE(c.address,'') address,COALESCE(c.city,'') city," +
    "COALESCE(c.address_details,'{}'::jsonb) addressDetails," +
    "CASE WHEN u.id IS NOT NULL THEN 'registered' ELSE COALESCE(c.customer_type,'registered') END type," +
    "u.active accountActive,COALESCE(u.created_at,c.created_at) createdAt," +
    "ca.reason suspensionReason,ca.suspended_until suspensionUntil,ca.permanent suspensionPermanent," +
    "ca.created_at suspensionChangedAt,actor.full_name suspendedBy," +
    "CASE WHEN u.id IS NULL THEN 'enabled' WHEN ca.user_id IS NULL THEN 'enabled'" +
    " WHEN ca.permanent=1 OR ca.suspended_until IS NULL THEN 'permanent'" +
    " WHEN ca.suspended_until>now() THEN 'temporary' ELSE 'expired' END suspensionStatus";
  const from = match[1] === "customer"
    ? "FROM customers c LEFT JOIN users u ON u.account_type='customer' AND (u.id=c.user_id OR " +
      "(c.customer_type='registered' AND c.user_id IS NULL AND lower(u.email)=lower(c.email))) " +
      "LEFT JOIN customer_account_suspensions ca ON ca.user_id=u.id " +
      "LEFT JOIN users actor ON actor.id=ca.suspended_by WHERE c.id=? LIMIT 1"
    : "FROM users u LEFT JOIN customers c ON c.user_id=u.id OR " +
      "(c.customer_type='registered' AND c.user_id IS NULL AND lower(c.email)=lower(u.email)) " +
      "LEFT JOIN customer_account_suspensions ca ON ca.user_id=u.id " +
      "LEFT JOIN users actor ON actor.id=ca.suspended_by WHERE u.account_type='customer' AND u.id=? LIMIT 1";
  const [rows] = await pool.execute("SELECT " + fields + " " + from, [match[2]]);
  if (!rows[0]) return null;
  const row = rows[0];
  const profile = normalizeCustomer({ ...row, key: match[1] + "-" + match[2] });
  profile.account = profile.userId == null ? null : {
    id: profile.userId,
    name: profile.name,
    email: profile.email,
    createdAt: profile.createdAt,
    suspensionReason: profile.suspensionReason,
    suspensionUntil: profile.suspensionUntil,
    suspensionPermanent: profile.suspensionPermanent,
    suspensionChangedAt: profile.suspensionChangedAt,
    suspendedBy: profile.suspendedBy,
    suspensionStatus: profile.suspensionStatus
  };
  profile.orders = [];
  profile.walkInSales = [];
  profile.orderCount = 0;
  profile.lifetimeSpend = 0;
  profile.lastOrder = null;
  if (profile.customerId != null && profile.type === "registered") {
    const orderQuery = "SELECT o.id,o.status,o.payment_method paymentMethod,o.payment_status paymentStatus,o.total,o.created_at createdAt," +
      "COALESCE(string_agg(oi.item_name || ' × ' || oi.quantity::text, ', ' ORDER BY oi.item_name),'') items " +
      "FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id WHERE o.customer_id=? AND " +
      transactionScopeClause(transactionScope) + " GROUP BY o.id,o.status,o.payment_method,o.payment_status,o.total,o.created_at" +
      " ORDER BY o.created_at DESC";
    const [orders] = await pool.execute(orderQuery, [profile.customerId]);
    profile.orders = orders.map(order => ({ ...order, total: Number(order.total) }));
    const completedOrders = profile.orders.filter(order => order.status === "completed");
    profile.orderCount = completedOrders.length;
    profile.lifetimeSpend = completedOrders.reduce((total, order) => total + Number(order.total || 0), 0);
    profile.lastOrder = completedOrders[0]?.createdAt || null;
  }
  if (profile.customerId != null && profile.type === "walk_in") {
    const walkInQuery = "SELECT ws.id,ws.created_at createdAt,ws.total," +
      "COALESCE(string_agg(wsi.item_name || ' × ' || wsi.quantity::text, ', ' ORDER BY wsi.item_name),'') items " +
      "FROM walk_in_sales ws LEFT JOIN walk_in_sale_items wsi ON wsi.sale_id=ws.id WHERE ws.customer_id=? AND " +
      transactionScopeClause(transactionScope, "ws") +
      " GROUP BY ws.id,ws.created_at,ws.total ORDER BY ws.created_at DESC";
    const [sales] = await pool.execute(walkInQuery, [profile.customerId]);
    profile.walkInSales = sales.map(sale => ({ ...sale, total: Number(sale.total) }));
    profile.orderCount = profile.walkInSales.length;
    profile.lifetimeSpend = profile.walkInSales.reduce((total, sale) => total + Number(sale.total || 0), 0);
    profile.lastOrder = profile.walkInSales[0]?.createdAt || null;
  }
  return profile;
}

async function createWalkInCustomer(pool, customer) {
  const addressDetails = { street: customer.address, formattedStreet: customer.address };
  const [insert] = await pool.execute(
    "INSERT INTO customers (email,full_name,phone,address,city,postal_code,address_details,customer_type) " +
    "VALUES (?,?,?,?,'','',?::jsonb,'walk_in')",
    [customer.email || null, customer.name, customer.phone, customer.address, JSON.stringify(addressDetails)]
  );
  const id = Number(insert.insertId);
  return { key: "customer-" + id, id, name: customer.name, email: customer.email || "", phone: customer.phone, address: customer.address, type: "walk_in" };
}

module.exports = { loadCustomerDirectory, loadCustomerProfile, createWalkInCustomer };
