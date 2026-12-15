const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const policy = require("../db/admin-access");
const security = require("../src/security");
const owner = { id: 1, account_type: "owner", full_name: "Owner", email: "owner@example.invalid" };
const staff = { id: 2, account_type: "seller", full_name: "Staff", email: "staff@example.invalid" };

test("legacy Seller accounts are Staff; customers and unknown roles have no admin access", () => {
  assert.equal(policy.roleOf(staff), "staff");
  assert.equal(policy.workspaceAccess({ account_type: "customer" }), null);
  assert.equal(policy.workspaceAccess({ account_type: "admin" }), null);
});
test("menus follow the required role-specific order", () => {
  assert.deepEqual(policy.workspaceAccess(owner).menu.map(p => p.label), ["Dashboard", "Product", "Customer", "Sales", "Orders", "Inventory", "Customer Feedback", "Reports", "Users", "Activity", "Store Settings"]);
  assert.deepEqual(policy.workspaceAccess(staff).menu.map(p => p.label), ["Dashboard", "Product", "Sales", "Orders", "Inventory"]);
  for (const page of ["customer", "customers", "customer-feedback", "inquiries", "reports", "users", "staff", "activity", "store-settings", "analytics"]) assert.equal(policy.canOpenPanel(staff, page), false, page);
  assert.equal(policy.canOpenPanel(staff, "stock-records"), true);
  assert.equal(policy.panelId("stock-records"), "inventory");
  assert.equal(policy.canOpenPanel(owner, "analytics"), true);
  assert.equal(policy.workspaceAccess(owner).aliases.analytics, "overview");
  assert.equal(policy.canOpenPanel(staff, "profile"), true);
});
test("real session guard rejects customer sessions from admin APIs", async () => {
  let status;
  const response = { writeHead(code) { status = code; }, end() {} };
  const result = await security.requireUser({ headers: { cookie: security.SESSION_COOKIE + "=test-session" } }, response, { execute: async () => [[{ account_type: "customer" }]] });
  assert.equal(result, null);
  assert.equal(status, 403);
});
test("Staff direct API writes and private reads are denied before business database access", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/api.js"), "utf8");
  const module = { exports: {} };
  let response, writes = 0;
  const securityStub = {
    ...security, validateCsrf: () => true, requireUser: async () => staff,
    currentUser: async () => staff,
    readJson: async () => ({ name: "Test", email: "test@example.invalid", subject: "Test", message: "Test" }),
    fail: (res, status, message, code) => { response = { status, message, code }; return true; }
  };
  vm.runInNewContext(source, {
    module, Buffer, URL, console, process: { env: {} },
    require(name) {
      if (name === "node:crypto") return crypto;
      if (name === "bcryptjs") return { hashSync: () => "" };
      if (name === "nodemailer" || name === "./paymongo" || name === "./customer-address") return {};
      if (name === "./olap-cube") return { handleCubeRequest: async () => ({}) };
      if (name === "./security") return securityStub;
      if (name === "../db/admin-access") return policy;
      if (name === "../db/products") return require("../db/products");
      if (name === "../db/fifo") return {};
      if (name === "../db/customer-directory" || name === "../db/walk-in-sales" || name === "../db/sales-history" || name === "../db/daily-sales-summary" || name === "../db/activity") return {};
      if (name === "./organization") return { JACOH_ORGANIZATION_ID: "ee005c04-c44b-4db4-9964-eb3c41bd1534" };
      if (name === "../db/inventory") return {};
      if (name === "./supplier-address") return {};
      if (name === "../db/store-settings") return require("../db/store-settings");
      throw new Error("Unexpected module " + name);
    }
  });
  const pool = { execute() { writes++; throw new Error("Forbidden business query"); } };
  const requests = [
    ["POST", "/api/products"], ["PUT", "/api/products/item"], ["DELETE", "/api/products/item"],
    ["POST", "/api/suppliers"], ["PUT", "/api/suppliers/0123456789abcdef0123456789abcdef"],
    ["POST", "/api/products/item/stock"], ["POST", "/api/products/item/restore"], ["POST", "/api/uploads/product-image"],
    ["GET", "/api/customers"], ["GET", "/api/inquiries"], ["POST", "/api/inquiries"], ["PATCH", "/api/inquiries/1"],
    ["GET", "/api/admin/store-settings"], ["PUT", "/api/admin/store-settings"],
    ["GET", "/api/reports"], ["GET", "/api/staff"], ["POST", "/api/staff"], ["PATCH", "/api/staff/1"],
    ["POST", "/api/staff/1/reset-password"], ["GET", "/api/activity"]
  ];
  for (const [method, route] of requests) {
    await module.exports.dispatchApi({ method }, {}, new URL("https://test.invalid" + route), pool);
    assert.equal(response.status, 403, method + " " + route);
  }
  assert.equal(writes, 0);
  assert.equal(policy.canCallAdminApi(staff, "PATCH", "/api/orders/JH-TEST-123/status"), true);
});
