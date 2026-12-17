"use strict";

const config = require("../olap/olap.config.json");
const { JACOH_ORGANIZATION_ID } = require("./organization");

// Keep the original fact source and apply approved full-order refunds to net measures.
const FACT_CTE = `WITH olap_base AS (${config.fact.sourceSql}), olap_fact AS (
  SELECT b.transaction_id,b.channel,b.created_at,b.status_key,b.payment_status_key,b.payment_method,
    b.courier,b.customer_id,b.customer,b.city,b.staff,b.product_id,b.category,b.product_name,b.size,b.color,
    CASE WHEN r.id IS NULL THEN b.units_sold ELSE 0::bigint END units_sold,
    CASE WHEN r.id IS NULL THEN b.order_value ELSE 0::numeric END order_value
  FROM olap_base b LEFT JOIN public.jacoh_refund_requests r
    ON b.transaction_id='online:'||r.order_id AND r.organization_id='${JACOH_ORGANIZATION_ID}'::uuid AND r.status='approved'
)`;
config.measures.transactions.aggregate = "COUNT(DISTINCT f.transaction_id) FILTER (WHERE f.units_sold>0)";
config.measures.customers.aggregate = "COUNT(DISTINCT f.customer_id) FILTER (WHERE f.customer_id <> 'not-recorded' AND f.units_sold>0)";
const dateSql = config.fact.dateExpression;
const dimensionIds = new Set(Object.keys(config.dimensions));
const measureIds = new Set(Object.keys(config.measures));

function badRequest(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseJson(value, fallback, name) {
  if (value == null || value === "") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    throw badRequest("The " + name + " filter is invalid.");
  }
}

function getDimension(id, allowNone = false) {
  if (allowNone && id === "none") return null;
  if (!dimensionIds.has(id)) throw badRequest("Choose a supported OLAP dimension.");
  return config.dimensions[id];
}

function getLevel(dimensionId, levelId) {
  const dimension = getDimension(dimensionId);
  const level = dimension.levels.find((item) => item.id === levelId);
  if (!level) throw badRequest("Choose a supported level for the selected dimension.");
  return level;
}

function boundedPage(value) {
  const parsed = Number.parseInt(value || "1", 10);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, config.limits.maxPage);
}

function normalizeRequest(url) {
  const params = url.searchParams;
  const rowsId = params.get("rows") || "time";
  const columnsId = params.get("columns") || "channel";
  const rowDimension = getDimension(rowsId, true);
  const columnDimension = getDimension(columnsId, true);
  const levelState = parseJson(params.get("level"), {}, "level");
  if (!levelState || typeof levelState !== "object" || Array.isArray(levelState)) throw badRequest("The level setting is invalid.");

  const measureId = params.get("measure") || "orderValue";
  if (!measureIds.has(measureId)) throw badRequest("Choose a supported measure.");
  const rowLevelId = rowDimension ? (levelState.rows || rowDimension.levels[0].id) : null;
  const columnLevelId = columnDimension ? (levelState.columns || columnDimension.levels[0].id) : null;
  const rowLevel = rowDimension ? getLevel(rowsId, rowLevelId) : null;
  const columnLevel = columnDimension ? getLevel(columnsId, columnLevelId) : null;
  const timeLevelId = levelState.time || "year";
  const timeLevel = getLevel("time", timeLevelId);
  const breakdownId = params.get("breakdown") || "product";
  const breakdownDimension = getDimension(breakdownId, true);
  const breakdownLevelId = levelState.breakdown || (breakdownDimension && breakdownDimension.levels[0].id);
  const breakdownLevel = breakdownDimension ? getLevel(breakdownId, breakdownLevelId) : null;
  const scope = "all";

  const from = params.get("from") || "";
  const to = params.get("to") || "";
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
    throw badRequest("Choose a valid OLAP date range.");
  }

  const slice = parseJson(params.get("slice"), null, "slice");
  if (slice !== null) {
    if (!slice || typeof slice !== "object" || Array.isArray(slice) || typeof slice.value !== "string" || slice.value.length > 200) {
      throw badRequest("Choose one valid Slice value.");
    }
    getLevel(slice.dimension, slice.level);
  }

  const diceInput = parseJson(params.get("dice"), {}, "Dice");
  if (!diceInput || typeof diceInput !== "object" || Array.isArray(diceInput)) throw badRequest("The Dice filters are invalid.");
  const dice = {};
  for (const [id, values] of Object.entries(diceInput)) {
    const dimension = getDimension(id);
    if (!Array.isArray(values) || values.length > config.limits.maxDiceValuesPerDimension ||
      values.some((value) => typeof value !== "string" || value.length > 200)) {
      throw badRequest("A Dice filter has too many or invalid values.");
    }
    if (values.length) dice[id] = { level: dimension.filterLevel, values: [...new Set(values)] };
  }

  const drillFilters = Array.isArray(levelState.drill) ? levelState.drill : [];
  if (drillFilters.length > config.limits.maxDrillDepth) throw badRequest("The drill path is too deep.");
  const drill = drillFilters.map((item) => {
    if (!item || typeof item !== "object" || !["rows", "columns"].includes(item.axis)) throw badRequest("The drill path is invalid.");
    const activeDimension = item.axis === "rows" ? rowsId : columnsId;
    if (activeDimension !== item.dimension) throw badRequest("The drill path does not match the selected axis.");
    const level = getLevel(item.dimension, item.level);
    if (typeof item.value !== "string" || item.value.length > 200) throw badRequest("The drill path value is invalid.");
    return { axis: item.axis, dimension: item.dimension, level, value: item.value };
  });

  const sliceCount = drill.length + (slice ? 1 : 0) + Object.values(dice).reduce((count, filter) => count + filter.values.length, 0);
  if (sliceCount > config.limits.maxFilterSelections) throw badRequest("Clear some filters before applying more values.");

  return {
    from, to, scope, rowsId, columnsId, rowDimension, columnDimension, rowLevel, columnLevel,
    measureId, breakdownId, breakdownDimension, breakdownLevel, timeLevel, slice, dice, drill,
    rowPage: boundedPage(params.get("rowPage")),
    columnPage: boundedPage(params.get("columnPage"))
  };
}

function buildWhere(request, { includeDates = true, includeSlice = true, includeDice = true, includeDrill = true } = {}) {
  const clauses = ["1=1"];
  const values = [];
  if (includeDates && request.from && request.to) {
    clauses.push(dateSql + " BETWEEN ?::date AND ?::date");
    values.push(request.from, request.to);
  }
  if (includeSlice && request.slice) {
    const level = getLevel(request.slice.dimension, request.slice.level);
    clauses.push("(" + level.keyExpression + ")::text = ?");
    values.push(request.slice.value);
  }
  if (includeDice) {
    for (const [dimensionId, filter] of Object.entries(request.dice)) {
      const level = getLevel(dimensionId, filter.level);
      clauses.push("(" + level.keyExpression + ")::text = ANY(?::text[])");
      values.push(filter.values);
    }
  }
  if (includeDrill) {
    for (const filter of request.drill) {
      clauses.push("(" + filter.level.keyExpression + ")::text = ?");
      values.push(filter.value);
    }
  }
  return { whereSql: "WHERE " + clauses.join(" AND "), values };
}

function levelForAxis(request, axis) {
  return axis === "rows" ? request.rowLevel : request.columnLevel;
}

function dimensionForAxis(request, axis) {
  return axis === "rows" ? request.rowDimension : request.columnDimension;
}

function numeric(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function getRange(pool, scope) {
  const values = [];
  const clauses = ["1=1"];
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT MIN(" + dateSql + ")::text AS earliest, MAX(" + dateSql + ")::text AS latest FROM olap_fact f WHERE " + clauses.join(" AND "),
    values
  );
  return { earliest: rows[0]?.earliest || null, latest: rows[0]?.latest || null };
}

async function getDimensionOptions(pool, scope, dimensionId, levelId, range = null) {
  const dimension = getDimension(dimensionId);
  const level = getLevel(dimensionId, levelId);
  const values = [];
  const clauses = ["1=1"];
  if (range?.earliest && range?.latest) {
    clauses.push(dateSql + " BETWEEN ?::date AND ?::date");
    values.push(range.earliest, range.latest);
  }
  const limit = config.limits.optionLimit + 1;
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT (" + level.keyExpression + ")::text AS option_key, (" + level.labelExpression + ")::text AS option_label FROM olap_fact f WHERE " + clauses.join(" AND ") +
      " GROUP BY (" + level.keyExpression + "), (" + level.labelExpression + ") ORDER BY option_label, option_key LIMIT ?",
    [...values, limit]
  );
  return {
    dimension: dimensionId,
    dimensionLabel: dimension.label,
    level: levelId,
    options: rows.slice(0, config.limits.optionLimit).map((row) => ({ key: String(row.option_key ?? ""), label: String(row.option_label ?? row.option_key ?? "") })),
    truncated: rows.length > config.limits.optionLimit
  };
}

async function metadata(pool, scope) {
  const range = await getRange(pool, scope);
  if (!range.earliest || !range.latest) {
    return {
      scope, range, years: [], yearCounts: [], measures: publicMeasures(), dimensions: publicDimensions(),
      diceOptions: {}, unavailable: config.unavailable, limits: config.limits
    };
  }
  const values = [];
  const clauses = ["1=1"];
  const yearLevel = getLevel("time", "year");
  const [yearRows] = await pool.execute(
    FACT_CTE + " SELECT (" + yearLevel.keyExpression + ")::text AS year_key, COUNT(DISTINCT f.transaction_id) FILTER (WHERE f.units_sold>0)::int AS transactions, COUNT(*)::int AS fact_rows, COALESCE(SUM(f.units_sold),0)::bigint AS items_sold, COALESCE(SUM(f.order_value),0)::numeric AS order_value FROM olap_fact f WHERE " + clauses.join(" AND ") + " GROUP BY " + yearLevel.keyExpression + " ORDER BY MIN(" + dateSql + ")",
    values
  );
  const dimensionList = Object.entries(config.dimensions);
  const diceOptionsRows = await Promise.all(dimensionList.map(async ([id, dimension]) =>
    getDimensionOptions(pool, scope, id, dimension.filterLevel, range)
  ));
  const diceOptions = Object.fromEntries(diceOptionsRows.map((item) => [item.dimension, item.options]));
  return {
    scope, range,
    years: yearRows.map((row) => Number(row.year_key)),
    yearCounts: yearRows.map((row) => ({
      year: Number(row.year_key), transactions: numeric(row.transactions), factRows: numeric(row.fact_rows),
      itemsSold: numeric(row.items_sold), orderValue: numeric(row.order_value)
    })),
    measures: publicMeasures(),
    dimensions: publicDimensions(),
    diceOptions,
    unavailable: config.unavailable,
    limits: config.limits
  };
}

function publicDimensions() {
  return Object.entries(config.dimensions).map(([id, dimension]) => ({
    id,
    label: dimension.label,
    filterLevel: dimension.filterLevel,
    levels: dimension.levels.map(({ id: levelId, label }) => ({ id: levelId, label }))
  }));
}

function publicMeasures() {
  return Object.fromEntries(Object.entries(config.measures).map(([id, measure]) => [id, { label: measure.label, format: measure.format }]));
}

function metricSql() {
  return Object.entries(config.measures).map(([id, measure]) => measure.aggregate + " AS " + id).join(", ");
}

function axisSql(request, axis) {
  const dimensionId = axis === "rows" ? request.rowsId : request.columnsId;
  const dimension = dimensionForAxis(request, axis);
  if (!dimension) return { isNone: true, key: "'__all__'::text", label: "'All'::text", sort: "'All'::text" };
  const level = levelForAxis(request, axis);
  return { isNone: false, dimensionId, level, key: level.keyExpression, label: level.labelExpression, sort: level.sortExpression };
}

async function queryAxisCount(pool, request, axis, where) {
  const expression = axisSql(request, axis);
  if (expression.isNone) return 1;
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT COUNT(DISTINCT (" + expression.key + "))::int AS group_count FROM olap_fact f " + where.whereSql,
    where.values
  );
  return numeric(rows[0]?.group_count);
}

async function queryAxisItems(pool, request, axis, where, page, pageSize) {
  const expression = axisSql(request, axis);
  if (expression.isNone) return [];
  const offset = (page - 1) * pageSize;
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT (" + expression.key + ")::text AS cube_key, (" + expression.label + ")::text AS cube_label, " +
      config.measures[request.measureId].aggregate + " AS cube_value FROM olap_fact f " + where.whereSql +
      " GROUP BY (" + expression.key + "), (" + expression.label + ") ORDER BY cube_label, cube_key" +
      " LIMIT ? OFFSET ?",
    [...where.values, pageSize, offset]
  );
  return rows.map((row) => ({ key: String(row.cube_key ?? ""), label: String(row.cube_label ?? row.cube_key ?? ""), value: numeric(row.cube_value) }));
}

function pageState(count, page, pageSize) {
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  return { page: Math.min(page, pageCount), pageSize, pageCount, totalGroups: count };
}

async function queryMatrix(pool, request, where, rows, columns) {
  if (!rows.length || !columns.length) return [];
  const row = axisSql(request, "rows");
  const column = axisSql(request, "columns");
  const clauses = [where.whereSql.replace(/^WHERE /, "")];
  const values = [...where.values];
  if (!row.isNone) {
    clauses.push("(" + row.key + ")::text = ANY(?::text[])");
    values.push(rows.map((item) => item.key));
  }
  if (!column.isNone) {
    clauses.push("(" + column.key + ")::text = ANY(?::text[])");
    values.push(columns.map((item) => item.key));
  }
  const groupBy = [];
  if (!row.isNone) groupBy.push("(" + row.key + ")", "(" + row.label + ")");
  if (!column.isNone) groupBy.push("(" + column.key + ")", "(" + column.label + ")");
  const select = [
    row.key + "::text AS row_key", row.label + "::text AS row_label",
    column.key + "::text AS column_key", column.label + "::text AS column_label",
    config.measures[request.measureId].aggregate + " AS cube_value"
  ].join(", ");
  const sql = FACT_CTE + " SELECT " + select + " FROM olap_fact f WHERE " + clauses.join(" AND ") +
    (groupBy.length ? " GROUP BY " + groupBy.join(", ") : "");
  const [rowsResult] = await pool.execute(sql, values);
  return rowsResult.map((cell) => ({
    rowKey: String(cell.row_key ?? "__all__"),
    rowLabel: String(cell.row_label ?? "All"),
    columnKey: String(cell.column_key ?? "__all__"),
    columnLabel: String(cell.column_label ?? "All"),
    value: numeric(cell.cube_value)
  }));
}

async function queryTrend(pool, request, where) {
  const level = request.timeLevel;
  const limit = config.limits.trendLimit;
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT (" + level.keyExpression + ")::text AS cube_key, (" + level.labelExpression + ")::text AS cube_label, " +
      config.measures[request.measureId].aggregate + " AS cube_value FROM olap_fact f " + where.whereSql +
      " GROUP BY (" + level.keyExpression + "), (" + level.labelExpression + ") ORDER BY cube_key LIMIT ?",
    [...where.values, limit]
  );
  return rows.map((row) => ({ key: String(row.cube_key ?? ""), label: String(row.cube_label ?? row.cube_key ?? ""), value: numeric(row.cube_value) }));
}

async function queryBreakdown(pool, request, where) {
  if (!request.breakdownDimension) return [];
  const level = request.breakdownLevel;
  const [rows] = await pool.execute(
    FACT_CTE + " SELECT (" + level.keyExpression + ")::text AS cube_key, (" + level.labelExpression + ")::text AS cube_label, " +
      config.measures[request.measureId].aggregate + " AS cube_value FROM olap_fact f " + where.whereSql +
      " GROUP BY (" + level.keyExpression + "), (" + level.labelExpression + ") ORDER BY cube_value DESC, cube_label LIMIT ?",
    [...where.values, config.limits.breakdownLimit]
  );
  return rows.map((row) => ({ key: String(row.cube_key ?? ""), label: String(row.cube_label ?? row.cube_key ?? ""), value: numeric(row.cube_value) }));
}

async function queryHeatmap(pool, request, where, rowCount, columnCount) {
  const row = axisSql(request, "rows");
  const column = axisSql(request, "columns");
  const limit = config.limits.heatmapAxisLimit;
  if (row.isNone || column.isNone || rowCount < limit || columnCount < limit) return { rows: [], columns: [], cells: [] };
  const measure = config.measures[request.measureId].aggregate;
  const filteredCte = ", cube_filtered AS (SELECT * FROM olap_fact f " + where.whereSql + ")";
  const rowTop = "row_top AS (SELECT (" + row.key + ")::text AS cube_key, (" + row.label + ")::text AS cube_label, " + measure + " AS cube_value FROM cube_filtered f GROUP BY (" + row.key + "), (" + row.label + ") ORDER BY cube_value DESC, cube_label LIMIT " + limit + ")";
  const colTop = "column_top AS (SELECT (" + column.key + ")::text AS cube_key, (" + column.label + ")::text AS cube_label, " + measure + " AS cube_value FROM cube_filtered f GROUP BY (" + column.key + "), (" + column.label + ") ORDER BY cube_value DESC, cube_label LIMIT " + limit + ")";
  const sql = FACT_CTE + filteredCte + ", " + rowTop + ", " + colTop +
    " SELECT rt.cube_key AS row_key, rt.cube_label AS row_label, ct.cube_key AS column_key, ct.cube_label AS column_label, " + measure +
    " AS cube_value FROM cube_filtered f JOIN row_top rt ON rt.cube_key = (" + row.key + ")::text JOIN column_top ct ON ct.cube_key = (" + column.key + ")::text" +
    " GROUP BY rt.cube_key, rt.cube_label, ct.cube_key, ct.cube_label";
  const [rows] = await pool.execute(sql, where.values);
  const rowItems = new Map();
  const columnItems = new Map();
  const cells = rows.map((item) => {
    rowItems.set(item.row_key, { key: item.row_key, label: item.row_label });
    columnItems.set(item.column_key, { key: item.column_key, label: item.column_label });
    return { rowKey: item.row_key, rowLabel: item.row_label, columnKey: item.column_key, columnLabel: item.column_label, value: numeric(item.cube_value) };
  });
  return { rows: [...rowItems.values()], columns: [...columnItems.values()], cells };
}

async function runCube(pool, inputUrl) {
  const url = inputUrl instanceof URL ? inputUrl : new URL(inputUrl, "http://localhost");
  const request = normalizeRequest(url);
  const scopeMetadata = await getRange(pool, request.scope);
  const from = request.from || scopeMetadata.earliest;
  const to = request.to || scopeMetadata.latest;
  if (!from || !to) {
    return { empty: true, message: "No facts in this sub-cube.", scope: request.scope, from: null, to: null, totals: {}, rows: [], columns: [], cells: [] };
  }
  const normalized = { ...request, from, to };
  const where = buildWhere(normalized);
  const measureSql = metricSql();
  const [totalsRows, rowCount, columnCount] = await Promise.all([
    pool.execute(FACT_CTE + " SELECT " + measureSql + " FROM olap_fact f " + where.whereSql, where.values).then((result) => result[0]),
    queryAxisCount(pool, normalized, "rows", where),
    queryAxisCount(pool, normalized, "columns", where)
  ]);
  const totals = {};
  for (const id of Object.keys(config.measures)) totals[id] = numeric(totalsRows[0]?.[id]);
  const rowPages = pageState(rowCount, normalized.rowPage, config.limits.rowPageSize);
  const columnPages = pageState(columnCount, normalized.columnPage, config.limits.columnPageSize);
  const rowItems = normalized.rowDimension
    ? await queryAxisItems(pool, normalized, "rows", where, rowPages.page, rowPages.pageSize)
    : (totals.transactions > 0 ? [{ key: "__all__", label: "All", value: totals[normalized.measureId] }] : []);
  const columnItems = normalized.columnDimension
    ? await queryAxisItems(pool, normalized, "columns", where, columnPages.page, columnPages.pageSize)
    : (totals.transactions > 0 ? [{ key: "__all__", label: "All", value: totals[normalized.measureId] }] : []);
  const rowCountForHeatmap = normalized.rowDimension ? rowCount : 0;
  const columnCountForHeatmap = normalized.columnDimension ? columnCount : 0;

  const [cells, trend, breakdown, heatmap] = await Promise.all([
    queryMatrix(pool, normalized, where, rowItems, columnItems),
    queryTrend(pool, normalized, where),
    queryBreakdown(pool, normalized, where),
    queryHeatmap(pool, normalized, where, rowCountForHeatmap, columnCountForHeatmap)
  ]);

  return {
    empty: totals.transactions === 0,
    message: totals.transactions === 0 ? "No facts in this sub-cube." : "",
    scope: normalized.scope,
    from: normalized.from,
    to: normalized.to,
    rowsDimension: normalized.rowsId,
    columnsDimension: normalized.columnsId,
    rowLevel: normalized.rowLevel?.id || null,
    columnLevel: normalized.columnLevel?.id || null,
    measure: normalized.measureId,
    totals,
    grandTotal: totals[normalized.measureId],
    rows: rowItems,
    columns: columnItems,
    cells,
    rowPage: { ...rowPages, page: Math.min(rowPages.page, rowPages.pageCount) },
    columnPage: { ...columnPages, page: Math.min(columnPages.page, columnPages.pageCount) },
    charts: { trend, breakdown, breakdownDimension: normalized.breakdownId, breakdownLevel: normalized.breakdownLevel?.id || null, timeLevel: normalized.timeLevel.id, heatmap },
    generatedAt: new Date().toISOString()
  };
}

async function handleCubeRequest(pool, inputUrl) {
  const url = inputUrl instanceof URL ? inputUrl : new URL(inputUrl, "http://localhost");
  const mode = url.searchParams.get("mode") || "cube";
  const scope = "all";
  if (mode === "meta") return metadata(pool, scope);
  if (mode === "options") {
    const dimensionId = url.searchParams.get("dimension");
    const dimension = getDimension(dimensionId);
    const levelId = url.searchParams.get("level") || dimension.filterLevel;
    const range = await getRange(pool, scope);
    return getDimensionOptions(pool, scope, dimensionId, levelId, range);
  }
  if (mode !== "cube") throw badRequest("Choose a valid OLAP request mode.");
  return runCube(pool, url);
}

module.exports = {
  config,
  normalizeRequest,
  buildWhere,
  getRange,
  getDimensionOptions,
  handleCubeRequest,
  publicMeasures
};
