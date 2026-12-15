const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeSupplierPhone, provinceAreas, cityOptions, barangayOptions, supplierAddress, addressListAvailable } = require("../src/supplier-address");
const { normalizeProduct } = require("../db/products");
const { createSupplier, loadInventory } = require("../db/inventory");
const { canCallAdminApi } = require("../db/admin-access");

const testAddress = () => {
  const province = provinceAreas().find((row) => row.name === "Metro Manila");
  const city = cityOptions(province.code).find((row) => row.name === "City of Makati");
  const barangay = barangayOptions(province.code, city.code)[0];
  return {
    province: province.name, provinceCode: province.code,
    city: city.name, cityCode: city.code,
    barangay: barangay[1], barangayCode: barangay[0],
    streetAddress: "TEST Building", postalCode: "TEST",
  };
};

test("supplier phone numbers normalize +63 and accept only 11-digit 09 numbers", () => {
  assert.equal(normalizeSupplierPhone("09 171-234-567"), "09171234567");
  assert.equal(normalizeSupplierPhone("+63 917-123-4567"), "09171234567");
  for (const phone of ["0917123456", "091712345678", "09abc123456", "+63-000-000-0105", "0917-1234-567x"]) {
    assert.throws(() => normalizeSupplierPhone(phone), (error) => error.statusCode === 400);
  }
});

test("PSA address list contains Metro Manila and validates its city and barangay chain", () => {
  assert.equal(addressListAvailable, true);
  const input = testAddress();
  const saved = supplierAddress(input);
  assert.equal(saved.province, "Metro Manila");
  assert.equal(saved.city, "City of Makati");
  assert.equal(saved.barangay, input.barangay);
  assert.match(saved.address, /TEST Building/);
  assert.throws(() => supplierAddress({ ...input, cityCode: "1380100000" }), (error) => error.statusCode === 400);
  assert.throws(() => supplierAddress({ ...input, province: "Metro Manila", provinceCode: undefined }), (error) => error.statusCode === 400);
});

test("typed address names must exactly match a linked PSA hierarchy", () => {
  const input = testAddress();
  const { provinceCode, cityCode, barangayCode, ...names } = input;
  const saved = supplierAddress(names);
  assert.equal(saved.provinceCode, provinceCode);
  assert.equal(saved.cityCode, cityCode);
  assert.equal(saved.barangayCode, barangayCode);
  assert.throws(() => supplierAddress({ ...names, city: "City of Caloocan" }), (error) => error.statusCode === 400);
});

test("product creation rejects a missing supplier before opening a database connection", () => {
  assert.throws(() => normalizeProduct({
    name: "TEST Product", category: "Tees", price: 100, costPrice: 50, status: "Active",
    image: "/assets/jacoh-mark.svg", variants: [{ sku: "TEST-M", color: "Black", size: "M", stock: 0 }],
  }), (error) => error.statusCode === 400);
});

test("Staff cannot manage suppliers through the shared data layer or admin API", async () => {
  let queries = 0;
  const pool = { execute: async () => { queries += 1; throw new Error("Should not access the database."); } };
  const staff = { id: 8, account_type: "seller" };
  const input = { name: "TEST Supplier", contactPerson: "TEST Contact", phone: "09171234567", email: "test@example.com", ...testAddress(), inboundCourier: "Flash Express" };
  await assert.rejects(createSupplier(pool, staff, input, [{ name: "Flash Express" }]), (error) => error.statusCode === 403);
  assert.equal(canCallAdminApi(staff, "POST", "/api/suppliers"), false);
  assert.equal(canCallAdminApi(staff, "PUT", "/api/suppliers/0123456789abcdef0123456789abcdef"), false);
  assert.equal(queries, 0);
});

test("supplier courier choices are limited to the store-settings allowlist", async () => {
  let queries = 0;
  const pool = { execute: async () => { queries += 1; throw new Error("Should not access the database."); } };
  const owner = { id: 7, account_type: "owner" };
  const input = { name: "TEST Supplier", contactPerson: "TEST Contact", phone: "09171234567", email: "test@example.com", ...testAddress(), inboundCourier: "Invented Courier" };
  await assert.rejects(createSupplier(pool, owner, input, [{ name: "Flash Express" }]), (error) => error.statusCode === 400);
  assert.equal(queries, 0);
});

test("inventory uses scoped health data for global counts and supplier details", async () => {
  const { JACOH_ORGANIZATION_ID } = require("../src/organization");
  const queries = [];
  const pool = { execute: async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("today")) return [[{ today: "2026-12-15" }]];
    if (sql.includes("jacoh_inventory_health")) return [[
      { variantId: "v1", status: "Low Stock", stock: "5", threshold: 5, supplier: "TEST", courier: "LBC", suggestedQuantity: "10" },
      { variantId: "v2", status: "Out of Stock", stock: "0", threshold: 5, suggestedQuantity: "15" },
      { variantId: "v3", status: "In Stock", stock: "20", threshold: 5, suggestedQuantity: "5" }
    ]];
    return [[]];
  } };
  const data = await loadInventory(pool, { receipt: { lowStockThreshold: 5 }, couriers: [] });
  const query = queries.find(({ sql }) => sql.includes("jacoh_inventory_health"));
  assert.match(query.sql, /WHERE h\.organization_id=\?/);
  assert.deepEqual(query.params, [JACOH_ORGANIZATION_ID]);
  assert.deepEqual(data.inventoryHealth, { threshold: 5, lowCount: 1, outCount: 1 });
  assert.equal(data.inventoryVariants[0].supplier, "TEST");
  assert.equal(data.inventoryVariants[0].courier, "LBC");
  assert.equal(data.inventoryVariants[0].stock, 5);
});
