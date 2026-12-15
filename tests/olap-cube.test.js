"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const cube = require("../src/olap-cube");
const { canCallAdminApi } = require("../db/admin-access");

function cubeUrl(entries) {
  const params = new URLSearchParams(entries);
  return new URL("http://localhost/api/olap/cube?" + params.toString());
}

test("OLAP request accepts configured dimensions, measures, hierarchy levels and drill filters", () => {
  const url = cubeUrl([
    ["rows", "time"],
    ["columns", "product"],
    ["measure", "itemsSold"],
    ["level", JSON.stringify({ rows: "quarter", columns: "category", time: "year", breakdown: "category", drill: [
      { axis: "rows", dimension: "time", level: "year", value: "year-value" }
    ] })],
    ["slice", JSON.stringify({ dimension: "staff", level: "staff", value: "Staff A" })],
    ["dice", JSON.stringify({ paymentMethod: ["cash_on_delivery"] })]
  ]);
  const request = cube.normalizeRequest(url);
  assert.equal(request.rowLevel.id, "quarter");
  assert.equal(request.columnLevel.id, "category");
  assert.equal(request.measureId, "itemsSold");
  assert.equal(request.slice.dimension, "staff");
  assert.deepEqual(request.dice.paymentMethod.values, ["cash_on_delivery"]);
  assert.equal(request.drill.length, 1);
});

test("OLAP request rejects dynamic SQL names and invalid hierarchy values", () => {
  assert.throws(() => cube.normalizeRequest(cubeUrl([["rows", "time; DROP TABLE orders"]])), (error) => error.statusCode === 400);
  assert.throws(() => cube.normalizeRequest(cubeUrl([["measure", "SUM(total)"]])), (error) => error.statusCode === 400);
  assert.throws(() => cube.normalizeRequest(cubeUrl([
    ["rows", "time"], ["level", JSON.stringify({ rows: "brand" })]
  ])), (error) => error.statusCode === 400);
});

test("slice, dice and drill values are bound parameters, never SQL text", () => {
  const malicious = "x'); DROP TABLE orders; --";
  const url = cubeUrl([
    ["scope", "demo"],
    ["slice", JSON.stringify({ dimension: "city", level: "city", value: malicious })],
    ["dice", JSON.stringify({ product: [malicious] })],
    ["level", JSON.stringify({ rows: "year", columns: "channel", drill: [
      { axis: "rows", dimension: "time", level: "year", value: malicious }
    ] })]
  ]);
  const request = cube.normalizeRequest(url);
  const where = cube.buildWhere({ ...request, from: new Date().toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
  assert.equal(where.whereSql.includes("DROP TABLE"), false);
  assert.equal(where.values.includes(malicious), true);
  assert.equal(request.scope, "all");
  assert.equal(where.values.includes("JH-TEST-%"), false);
});

test("the cube combines online and walk-in transactions and ignores legacy demo/live scope", async () => {
  assert.equal(cube.normalizeRequest(cubeUrl([])).columnsId, "channel");
  assert.equal(cube.config.dimensions.channel.levels[0].keyExpression, "f.channel");
  assert.match(cube.config.fact.sourceSql, /'Online'::text AS channel/);
  assert.match(cube.config.fact.sourceSql, /l\.channel='Walk-in'/);
  assert.match(cube.config.fact.sourceSql, /UNION ALL/);
  for (const scope of ["all", "live", "demo"]) {
    const request = cube.normalizeRequest(cubeUrl([["scope", scope]]));
    assert.equal(request.scope, "all");
    assert.equal(cube.buildWhere(request).whereSql, "WHERE 1=1");
    const queries = [];
    const pool = { execute: async (sql, values) => {
      queries.push({ sql, values });
      return [[{ earliest: null, latest: null }]];
    } };
    const meta = await cube.handleCubeRequest(pool, cubeUrl([["mode", "meta"], ["scope", scope]]));
    assert.equal(meta.scope, "all");
    assert.deepEqual(queries[0].values, []);
    assert.doesNotMatch(queries[0].sql, /JH-TEST-|NOT LIKE|LIKE \?/);
  }
});

test("the cube no longer renders a demo/live transaction selector", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/portal.js"), "utf8");
  assert.doesNotMatch(source, /cubeScope|Demo orders|Live orders/);
});

test("the OLAP cube route is owner-only through the existing admin route guard", () => {
  assert.equal(canCallAdminApi({ account_type: "owner" }, "GET", "/api/olap/cube"), true);
  assert.equal(canCallAdminApi({ account_type: "staff" }, "GET", "/api/olap/cube"), false);
  assert.equal(canCallAdminApi({ account_type: "seller" }, "GET", "/api/olap/cube"), false);
});

test("time labels and years are derived from timestamp expressions, not fixed calendar lists", () => {
  const timeDimension = cube.config.dimensions.time;
  assert.deepEqual(timeDimension.levels.map((item) => item.id), ["year", "quarter", "month", "day"]);
  assert.match(timeDimension.levels[0].keyExpression, /EXTRACT\(YEAR/);
  assert.match(timeDimension.levels[1].keyExpression, /TO_CHAR/);
});

test("Dice accepts Select all for the current 120-customer dimension", () => {
  const values = Array.from({ length: 120 }, (_, index) => "customer-" + (index + 1));
  const request = cube.normalizeRequest(cubeUrl([["dice", JSON.stringify({ customer: values })]]));
  assert.equal(request.dice.customer.values.length, 120);
});

test("pivot axis swap preserves levels, pages, and drill filters", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/portal.js"), "utf8");
  const start = source.indexOf("  function swapCubeAxesState(state) {");
  assert.ok(start >= 0, "swapCubeAxesState exists");
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = bodyStart; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.ok(end > bodyStart, "swapCubeAxesState closes");
  const swap = vm.runInNewContext(source.slice(start, end) + "\nswapCubeAxesState");
  const initial = {
    rows: "time", columns: "product", rowLevel: "year", columnLevel: "category",
    rowPage: 3, columnPage: 2,
    drill: [{ axis: "rows", dimension: "time", level: "year", value: "year-value" }]
  };
  const swapped = swap(initial);
  assert.equal(swapped.rows, "product");
  assert.equal(swapped.columns, "time");
  assert.equal(swapped.rowLevel, "category");
  assert.equal(swapped.columnLevel, "year");
  assert.equal(swapped.rowPage, 2);
  assert.equal(swapped.columnPage, 3);
  assert.equal(swapped.drill[0].axis, "columns");
  assert.equal(initial.rows, "time", "the original state remains unchanged");
});

test("drill-down stops at the deepest hierarchy level", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/portal.js"), "utf8");
  const start = source.indexOf("  function drillCube(axis, dimensionId, levelId, key, label) {");
  assert.ok(start >= 0, "drillCube exists");
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = bodyStart; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.ok(end > bodyStart, "drillCube closes");
  const state = { rows: "time", columns: "none", rowLevel: "day", columnLevel: "", drill: [], rowPage: 1, columnPage: 1 };
  let loads = 0;
  const context = vm.createContext({
    olapCubeState: state,
    cubeDimension: () => ({ levels: [{ id: "year" }, { id: "quarter" }, { id: "month" }, { id: "day" }] }),
    syncCubeControlsFromState() {},
    loadOlapCube() { loads++; }
  });
  const drill = vm.runInContext(source.slice(start, end) + "\ndrillCube", context);
  drill("rows", "time", "day", "2026-12-12", "2026-12-12");
  assert.equal(state.rowLevel, "day");
  assert.equal(state.drill.length, 0);
  assert.equal(loads, 0);
});
