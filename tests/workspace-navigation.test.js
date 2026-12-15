const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { workspaceAccess } = require("../db/admin-access");
const source = fs.readFileSync(process.env.PORTAL_TEST_SOURCE || path.join(__dirname, "../public/portal.js"), "utf8");
function implementation(name) {
  const start = source.indexOf("  function " + name + "(") >= 0 ? source.indexOf("  function " + name + "(") : source.indexOf("  async function " + name + "(");
  assert.ok(start >= 0, name + " exists");
  const end = source.indexOf("\n  }", start);
  return source.slice(start, end + 4);
}
function workspace(role) {
  const access = workspaceAccess({ account_type: role, full_name: "Test User", email: "test@example.invalid" });
  const requests = [];
  const search = { value: "" };
  const main = { scrollTop: 0 };
  const links = access.menu.map(item => ({
    dataset: { workspaceNav: item.id, workspaceLabel: item.label },
    classList: { toggle() {} }, setAttribute() {}, removeAttribute() {}
  }));
  const root = {
    dataset: { activeWorkspacePanel: "overview", workspaceRole: access.role },
    querySelector(selector) {
      if (selector === "[data-global-search]") return search;
      if (selector === ".workspace-main") return main;
      return null;
    },
    querySelectorAll(selector) { return selector === "[data-workspace-nav]" ? links : []; },
    set innerHTML(value) { search.value = ""; main.scrollTop = 0; }
  };
  const location = { hash: "#overview", search: "" };
  const window = { scrollY: 0, scrollTo(x, y) { this.scrollY = y; }, location };
  const ctx = {
    root, location, window, document: { hidden: false },
    history: { pushState(state, title, url) { location.hash = url.slice(url.indexOf("#")); }, replaceState(state, title, url) { location.hash = url.slice(url.indexOf("#")); } },
    dashboardData: { access }, dashboardRequests: 0, dashboardSequence: 0, workspaceNavigationSequence: 0,
    dashboardPeriodSequence: 0, activityRequestSequence: 0, activeInventoryTab: "inventory-list",
    olapSequence: 0, olapData: null, transactionScope: "live",
    workspaceTargets: Object.fromEntries(access.panels.map(id => [id, []])),
    workspaceDescriptions: {}, dashboardPath: () => "/api/dashboard",
    api: { request: () => new Promise(resolve => requests.push(resolve)) },
    dashboard: () => "", applyProductFilters() {}, applyWorkspaceFilters() {}, applySalesFilters() {}, applyInventoryFilters() {},
    setInventoryTab() {}, searchAdminRecords() {}, closeWorkspaceForm() {}, loadOlap() {}, loadOlapCubeMeta() {},
    notify(message) { ctx.notice = message; }
  };
  vm.createContext(ctx);
  vm.runInContext(implementation("selectWorkspacePanel") + "\n" + implementation("refreshDashboard"), ctx);
  return { ctx, root, search, main, requests, data: { access, transactionScope: "live" } };
}
for (const role of ["owner", "seller"]) {
  test(role + ": delayed automatic refresh preserves the newly selected panel and current view state", async () => {
    const w = workspace(role);
    const pending = w.ctx.refreshDashboard(null, null, { background: true });
    w.ctx.selectWorkspacePanel("products", true);
    w.search.value = "hoodie";
    w.main.scrollTop = 160;
    w.ctx.window.scrollY = 80;
    w.requests[0](w.data);
    await pending;
    assert.equal(w.root.dataset.activeWorkspacePanel, "products");
    assert.equal(w.ctx.location.hash, "#products");
    assert.equal(w.search.value, "hoodie");
    assert.equal(w.main.scrollTop, 160);
    assert.equal(w.ctx.window.scrollY, 80);
  });
  test(role + ": a newer navigation wins over a pending refresh destination", async () => {
    const w = workspace(role);
    const pending = w.ctx.refreshDashboard(null, "orders");
    w.ctx.selectWorkspacePanel("products", true);
    w.ctx.selectWorkspacePanel("inventory", true);
    w.requests[0](w.data);
    await pending;
    assert.equal(w.root.dataset.activeWorkspacePanel, "inventory");
    assert.equal(w.ctx.location.hash, "#inventory");
  });
  test(role + ": intentional refresh destination still works when navigation has not changed", async () => {
    const w = workspace(role);
    const pending = w.ctx.refreshDashboard(null, "orders");
    w.requests[0](w.data);
    await pending;
    assert.equal(w.root.dataset.activeWorkspacePanel, "orders");
  });
  test(role + ": an older response cannot replace a newer refresh", async () => {
    const w = workspace(role);
    const first = w.ctx.refreshDashboard();
    w.ctx.selectWorkspacePanel("products", true);
    const second = w.ctx.refreshDashboard();
    w.requests[1](w.data);
    await second;
    w.ctx.selectWorkspacePanel("inventory", true);
    w.requests[0](w.data);
    await first;
    assert.equal(w.root.dataset.activeWorkspacePanel, "inventory");
  });
}
test("Staff denied navigation still returns to Dashboard with an access message", () => {
  const w = workspace("seller");
  w.ctx.selectWorkspacePanel("customers", true);
  assert.equal(w.root.dataset.activeWorkspacePanel, "overview");
  assert.equal(w.ctx.notice, "Access denied");
});
