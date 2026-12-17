// Admin-only role and access policy. Stored "seller" remains a compatibility value.
const roleOf = value => {
  const stored = typeof value === "string" ? value : value?.account_type;
  return stored === "owner" ? "owner" : (stored === "seller" || stored === "staff") ? "staff" : null;
};
const ADMIN_PASSWORD_POLICY = Object.freeze({ minLength: 8, requiresLetter: true, requiresNumber: true });
const definitions = [
  { id: "overview", label: "Dashboard", mark: "▥", roles: ["owner", "staff"] },
  { id: "products", label: "Product", mark: "⬡", roles: ["owner", "staff"] },
  { id: "customers", label: "Customer", mark: "♙", roles: ["owner"] },
  { id: "sales", label: "Sales", mark: "₱", roles: ["owner", "staff"] },
  { id: "orders", label: "Orders", mark: "▤", roles: ["owner", "staff"] },
  { id: "inventory", label: "Inventory", mark: "⬡", roles: ["owner", "staff"] },
  { id: "inquiries", label: "Customer Feedback", mark: "▱", roles: ["owner"] },
  { id: "reports", label: "Reports", mark: "⌁", roles: ["owner"] },
  { id: "staff", label: "Users", mark: "♧", roles: ["owner"] },
  { id: "activity", label: "Activity", mark: "☷", roles: ["owner"] },
  { id: "store-settings", label: "Store Settings", mark: "⚙", roles: ["owner"], placeholder: "Store settings will be added in a later step." },
];
const aliases = { dashboard: "overview", product: "products", customer: "customers", users: "staff", "customer-feedback": "inquiries", "activity-logs": "activity", settings: "store-settings", "stock-records": "inventory" };
const ownerAliases = { ...aliases, analytics: "overview" };
const panelId = value => aliases[value] || value;
const commonActions = ["logout", "jump-orders", "close-form", "change-password", "profile", "new-walk-in-sale", "print-walk-in-sale", "advance-order", "cancel-order", "edit-order-delivery", "toggle-notifications", "global-search-result", "stock-order-details", "view-lots"];
const ownerActions = ["view-refund-photo", "review-refund", "confirm-refund-payout", "run-daily-sales-sync", "add-walk-in-customer", "add-walk-in-customer-for-sale", "view-customer", "back-customer-directory", "copy-credentials", "download-report", "export-inventory-report", "print-report", "restock-pick", "restock", "edit-product", "archive-product", "restore-product", "add-product", "invite-staff", "edit-portal-user", "reset-staff-password", "toggle-staff", "suspend-customer", "enable-customer", "clear-expired-suspension", "reply-inquiry", "new-inquiry", "add-stock-order", "add-supplier", "edit-supplier", "add-inventory-receipt", "receive-stock-order", "cancel-stock-order", "adjust-stock", "place-stock-draft"];
function workspaceAccess(user) {
  const role = roleOf(user);
  if (!role) return null;
  const menu = definitions.filter(item => item.roles.includes(role)).map(({roles, ...item}) => item);
  return {
    role, label: role === "owner" ? "Owner" : "Staff", home: role === "owner" ? "/owner" : "/staff",
    menu, panels: [...menu.map(item => item.id), "profile"], aliases: role === "owner" ? ownerAliases : aliases,
    actions: [...commonActions, ...(role === "owner" ? ownerActions : [])],
    forms: role === "owner" ? ["password", "profile-update", "stock", "stock-order", "stock-adjust", "stock-order-cancel", "supplier", "supplier-edit", "product-create", "product-edit", "invite", "portal-user-edit", "inquiry-reply", "inquiry-create", "customer-suspension", "walk-in-customer", "walk-in-sale", "order-delivery"] : ["password", "profile-update", "walk-in-sale", "order-delivery"],
    canManageProducts: role === "owner",
    profile: { name: user.full_name, email: user.email, role: role === "owner" ? "Owner" : "Staff" }
  };
}
function canOpenPanel(user, requested) {
  const access = workspaceAccess(user);
  return Boolean(access?.panels.includes(access.aliases[requested] || panelId(requested)));
}
function canCallAdminApi(user, method, route) {
  const role = roleOf(user);
  if (role === "owner") return true;
  if (role !== "staff") return false;
  if (method === "GET" && ["/api/dashboard", "/api/dashboard/changes", "/api/orders", "/api/admin/access", "/api/admin/profile", "/api/admin/profile/photo", "/api/admin/search"].includes(route)) return true;
  if (method === "GET" && /^\/api\/inventory\/variants\/[a-z0-9-]+\/lots$/i.test(route)) return true;
  if (method === "POST" && ["/api/walk-in-sales", "/api/admin/profile/password", "/api/admin/stock-alerts/read"].includes(route)) return true;
  if (method === "PATCH" && route === "/api/admin/profile") return true;
  if (method === "PUT" && route === "/api/admin/profile/photo") return true;
  return method === "PATCH" && /^\/api\/orders\/[A-Z0-9-]+\/status$/i.test(route);
}
module.exports = { roleOf, workspaceAccess, canOpenPanel, canCallAdminApi, panelId, ADMIN_PASSWORD_POLICY };
