const crypto = require("node:crypto");
const { text, activity } = require("../src/security");
const { JACOH_ORGANIZATION_ID } = require("../src/organization");
const CATEGORIES = ["Hoodies", "Tees", "Outerwear", "Bottoms", "Accessories"];
const PRODUCT_OPTIONS = {
  statuses: ["Active", "Inactive"],
  sorts: [{ value: "newest", label: "Newest" }, { value: "oldest", label: "Oldest" }, { value: "name", label: "Name A to Z" }],
  defaults: { category: CATEGORIES[0], status: "Active", image: "/assets/jacoh-mark.svg", variant: { color: "", size: "", sku: "", stock: 0, hex: "#111111" } }
};
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const numeric = (value, name, integer = false) => {
  if (value === undefined || value === null || value === "" || typeof value === "boolean" || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 10000000 || (integer && !Number.isInteger(Number(value)))) fail("Enter a valid " + name + ".");
  return Number(value);
};
function normalizeProduct(body) {
  if (!body || typeof body !== "object") fail("Product details are required.");
  const name = text(body.name, 160, "Product name");
  const supplierId = text(body.supplierId, 32, "Supplier");
  const category = text(body.category, 48, "Category");
  const description = text(body.description || "", 4000, "Description", false);
  const image = text(body.image || "/assets/jacoh-mark.svg", 500, "Image", false);
  const safeLocal = (/^\/(?:assets|manus-storage)\/[a-z0-9._/-]+$/i.test(image) && !image.split("/").includes("..")) || /^\/api\/uploads\/[a-f0-9]{32}$/.test(image);
  if ((!safeLocal && !/^https:\/\//i.test(image)) || image.startsWith("//")) fail("Use a managed image path or an HTTPS image URL.");
  const price = numeric(body.price, "price in pesos", true);
  const costPrice = numeric(body.costPrice, "cost price");
  if (!["Active", "Inactive"].includes(body.status)) fail("Choose Active or Inactive.");
  if (!Array.isArray(body.variants) || !body.variants.length || body.variants.length > 144) fail("Add at least one product variant.");
  const skus = new Set(), combinations = new Set(), ids = new Set();
  const variants = body.variants.map(row => {
    if (!row || typeof row !== "object") fail("Enter valid variant details.");
    const sku = text(row.sku, 64, "Variant SKU").toUpperCase();
    const color = text(row.color, 64, "Variant color");
    const size = text(row.size, 24, "Variant size");
    const key = color.toLowerCase() + "\u001f" + size.toLowerCase();
    if (skus.has(sku) || combinations.has(key)) fail("Each variant needs a unique SKU and color/size combination.");
    skus.add(sku); combinations.add(key);
    const id = row.id ? text(row.id, 32, "Variant ID") : null;
    if (id && (!/^[a-f0-9]{32}$/.test(id) || ids.has(id))) fail("Invalid or duplicate variant ID.");
    if (id) ids.add(id);
    const stock = numeric(row.stock, "variant stock", true);
    if (stock > 100000) fail("Variant stock cannot exceed 100,000.");
    return { id, sku, color, size, stock, hex: /^#[0-9a-f]{6}$/i.test(row.hex) ? row.hex : "#111111", expectedStock: row.expectedStock };
  });
  const stock = variants.reduce((sum, row) => sum + row.stock, 0);
  if (stock > 100000) fail("Total stock cannot exceed 100,000.");
  const sizes = [...new Set(variants.map(row => row.size))];
  const colors = [...new Map(variants.map(row => [row.color, { name: row.color, hex: row.hex }])).values()];
  if (sizes.length > 12 || colors.length > 12) fail("Use at most 12 sizes and 12 colors.");
  return { name, supplierId, category, description, image, price, costPrice, active: body.status === "Active" ? 1 : 0, variants, stock, sizes, colors, color: variants[0].color };
}
async function enrichProducts(pool, products) {
  if (!products.length) return products;
  const [rows] = await pool.execute("SELECT id,product_id productId,sku,color,size,stock FROM product_variants WHERE organization_id=? AND active=1 ORDER BY created_at,id", [JACOH_ORGANIZATION_ID]);
  const grouped = new Map();
  for (const row of rows) {
    const list = grouped.get(row.productId) || [];
    list.push({ ...row, stock: Number(row.stock) });
    grouped.set(row.productId, list);
  }
  return products.map(product => ({ ...product, costPrice: Number(product.costPrice), stock: (grouped.get(product.id) || []).reduce((sum,row) => sum + row.stock, 0), variants: grouped.get(product.id) || [], variantCount: (grouped.get(product.id) || []).length, status: product.active ? "Active" : "Inactive" }));
}
function jsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
  }
  return [];
}
function jsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
    catch { return {}; }
  }
  return {};
}
async function loadPublicProducts(pool) {
  const [rows] = await pool.execute(
    "SELECT p.id,p.seller_id sellerId,p.sku,p.name,p.description,p.category,p.color,p.price,p.image,p.sizes,p.colors,p.color_images colorImages,p.size_guide_url sizeGuideUrl,p.size_guide_chart sizeGuideChart," +
    "COALESCE((SELECT ROUND(AVG(r.rating),1) FROM product_reviews r WHERE r.product_id=p.id),0) ratingAverage," +
    "(SELECT COUNT(*) FROM product_reviews r WHERE r.product_id=p.id) ratingCount " +
    "FROM products p WHERE p.active=1 ORDER BY p.created_at,p.id LIMIT 500"
  );
  const [variantRows] = await pool.execute(
    "SELECT v.product_id productId,v.color,v.size,v.stock FROM product_variants v " +
    "JOIN products p ON p.id=v.product_id WHERE v.active=1 AND p.active=1 ORDER BY v.created_at,v.id"
  );
  const variantsByProduct = new Map();
  for (const row of variantRows) {
    const variants = variantsByProduct.get(row.productId) || [];
    variants.push({ color: row.color, size: row.size, stock: Math.max(0, Number(row.stock) || 0) });
    variantsByProduct.set(row.productId, variants);
  }
  return rows.map((item) => {
    const variants = variantsByProduct.get(item.id) || [];
    return {
      id: item.id, sellerId: Number(item.sellerId), sku: item.sku, name: item.name,
      description: item.description, category: item.category, color: item.color,
      price: Number(item.price), image: item.image, sizes: jsonArray(item.sizes), colors: jsonArray(item.colors),
      colorImages: jsonObject(item.colorImages), sizeGuideUrl: item.sizeGuideUrl || "", sizeGuideChart: jsonObject(item.sizeGuideChart),
      stock: variants.reduce((sum, row) => sum + row.stock, 0), variants,
      ratingAverage: Number(item.ratingAverage), ratingCount: Number(item.ratingCount)
    };
  });
}
async function syncProductStock(connection, productId) {
  const [products] = await connection.execute("SELECT colors FROM products WHERE id=? AND organization_id=?", [productId, JACOH_ORGANIZATION_ID]);
  const oldColors = products[0]?.colors || [];
  const palette = typeof oldColors === "string" ? JSON.parse(oldColors) : oldColors;
  const [variants] = await connection.execute("SELECT color,size FROM product_variants WHERE product_id=? AND organization_id=? AND active=1 ORDER BY created_at,id", [productId, JACOH_ORGANIZATION_ID]);
  const sizes = [...new Set(variants.map(row => row.size))];
  const colors = [...new Set(variants.map(row => row.color))].map(name => ({ name, hex: palette.find(row => row.name === name)?.hex || "#111111" }));
  await connection.execute("SELECT set_config('jacoh.stock_sync_authorized','true',true)");
  await connection.execute("UPDATE products SET stock=(SELECT COALESCE(SUM(stock),0) FROM product_variants WHERE product_id=? AND organization_id=? AND active=1),sizes=?::jsonb,colors=?::jsonb WHERE id=? AND organization_id=?", [productId,JACOH_ORGANIZATION_ID,JSON.stringify(sizes),JSON.stringify(colors),productId,JACOH_ORGANIZATION_ID]);
  await connection.execute("SELECT set_config('jacoh.stock_sync_authorized','false',true)");
}
async function adjustVariantStock(connection, productId, selection, delta) {
  if (!Number.isSafeInteger(delta) || !delta) fail("Invalid stock movement.");
  const [products] = await connection.execute("SELECT id,seller_id,active FROM products WHERE id=? AND organization_id=? FOR UPDATE", [productId, JACOH_ORGANIZATION_ID]);
  if (!products[0]) fail("Product not found.", 404);
  let rows;
  if (selection.variantId) {
    [rows] = await connection.execute("SELECT id,sku,stock,active FROM product_variants WHERE organization_id=? AND product_id=? AND id=? FOR UPDATE", [JACOH_ORGANIZATION_ID, productId, selection.variantId]);
  } else if (selection.color && selection.size) {
    [rows] = await connection.execute("SELECT id,sku,stock,active FROM product_variants WHERE organization_id=? AND product_id=? AND lower(color)=lower(?) AND lower(size)=lower(?) FOR UPDATE", [JACOH_ORGANIZATION_ID, productId, selection.color, selection.size]);
  } else {
    [rows] = await connection.execute("SELECT id,sku,stock,active FROM product_variants WHERE organization_id=? AND product_id=? AND active=1 FOR UPDATE", [JACOH_ORGANIZATION_ID, productId]);
    if (rows.length !== 1) fail("Choose the size and color receiving stock.");
  }
  const variant = rows[0];
  if (!variant) fail("That product variant is unavailable.", 409);
  if (delta < 0 && (!Number(products[0].active) || !Number(variant.active))) fail("That product variant is inactive.", 409);
  if (Number(variant.stock) + delta < 0) fail("The selected size and color have insufficient stock.", 409);
  await connection.execute("UPDATE product_variants SET stock=stock+?,active=CASE WHEN ? > 0 THEN 1 ELSE active END,updated_at=now() WHERE id=? AND organization_id=?", [delta, delta, variant.id, JACOH_ORGANIZATION_ID]);
  await syncProductStock(connection, productId);
  return variant;
}
async function returnOrderStock(connection, orderId) {
  const [lines] = await connection.execute("SELECT oi.product_id productId,oi.seller_id sellerId,oi.variant_id variantId,oi.selected_color color,oi.selected_size size,oi.quantity FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=? AND p.organization_id=? ORDER BY oi.product_id,oi.id", [orderId, JACOH_ORGANIZATION_ID]);
  for (const line of lines) {
    const variant = await adjustVariantStock(connection, line.productId, line, Number(line.quantity));
    await connection.execute("INSERT INTO stock_movements (product_id,seller_id,variant_id,movement_type,quantity_delta,reference_id,organization_id) VALUES (?,?,?,'cancel_return',?,?,?)", [line.productId,line.sellerId,variant.id,Number(line.quantity),orderId,JACOH_ORGANIZATION_ID]);
  }
}
async function saveProduct(pool, user, productId, body) {
  if (user.account_type !== "owner") fail("Owner access is required.", 403);
  const item = normalizeProduct(body);
  const connection = await pool.getConnection();
  let id = productId;
  try {
    await connection.beginTransaction();
    const [suppliers] = await connection.execute(
      "SELECT id FROM suppliers WHERE id=? AND organization_id=? AND active=1 FOR UPDATE",
      [item.supplierId, JACOH_ORGANIZATION_ID]
    );
    if (!suppliers.length) fail("Choose an active supplier for this product.", 400);
    let existing, previous = [];
    if (id) {
      const [rows] = await connection.execute("SELECT id,seller_id,sku,updated_at FROM products WHERE id=? AND organization_id=? FOR UPDATE", [id, JACOH_ORGANIZATION_ID]);
      existing = rows[0];
      if (!existing) fail("Product not found.", 404);
      if (!body.expectedUpdatedAt || new Date(body.expectedUpdatedAt).getTime() !== new Date(existing.updated_at).getTime()) fail("This product changed since you opened it. Refresh and try again.", 409);
      [previous] = await connection.execute("SELECT id,sku,color,size,stock,active FROM product_variants WHERE product_id=? AND organization_id=? FOR UPDATE", [id, JACOH_ORGANIZATION_ID]);
    } else {
      id = "product-" + crypto.randomBytes(10).toString("hex");
      await connection.execute("INSERT INTO products (id,seller_id,sku,name,description,category,color,price,cost_price,image,sizes,colors,stock,active,supplier_id,organization_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)", [id,user.id,item.variants[0].sku,item.name,item.description,item.category,item.color,item.price,item.costPrice,item.image,JSON.stringify(item.sizes),JSON.stringify(item.colors),item.active,item.supplierId,JACOH_ORGANIZATION_ID]);
    }
    const savedIds = new Set();
    for (const variant of item.variants) {
      let old = variant.id ? previous.find(row => row.id === variant.id) : previous.find(row => row.color.toLowerCase() === variant.color.toLowerCase() && row.size.toLowerCase() === variant.size.toLowerCase());
      if (variant.id && !old) fail("That variant does not belong to this product.");
      if (old && Number(old.active) && (variant.expectedStock === undefined || Number(variant.expectedStock) !== Number(old.stock))) fail("Variant stock changed. Refresh the product before saving.", 409);
      if (old && (old.color !== variant.color || old.size !== variant.size)) fail("Keep an existing variant's color and size. Add a new variant for a different combination.");
      const variantId = old?.id || crypto.randomBytes(16).toString("hex");
      const delta = variant.stock - Number(old?.stock || 0);
      const [skuOwners] = await connection.execute("SELECT id FROM products WHERE organization_id=? AND upper(sku)=? AND id<>?", [JACOH_ORGANIZATION_ID,variant.sku,id]);
      if (skuOwners.length) fail("That SKU belongs to another product.", 409);
      if (old) {
        await connection.execute("UPDATE product_variants SET sku=?,stock=?,active=1,updated_at=now() WHERE id=? AND organization_id=?", [variant.sku,variant.stock,variantId,JACOH_ORGANIZATION_ID]);
      } else {
        await connection.execute("INSERT INTO product_variants (id,product_id,sku,color,size,stock,active,organization_id) VALUES (?,?,?,?,?,?,1,?)", [variantId,id,variant.sku,variant.color,variant.size,variant.stock,JACOH_ORGANIZATION_ID]);
      }
      savedIds.add(variantId);
      if (delta) await connection.execute("INSERT INTO stock_movements (product_id,seller_id,actor_user_id,variant_id,movement_type,quantity_delta,reference_id,organization_id) VALUES (?,?,?,?,?,?,?,?)", [id,existing?.seller_id || user.id,user.id,variantId,existing ? "adjustment" : "initial",delta,existing ? "product-edited" : "product-created",JACOH_ORGANIZATION_ID]);
    }
    for (const old of previous) {
      if (savedIds.has(old.id)) continue;
      if (Number(old.stock)) fail("A variant with stock cannot be removed. Set its stock to zero or keep it.");
      await connection.execute("UPDATE product_variants SET active=0,updated_at=now() WHERE id=? AND organization_id=?", [old.id,JACOH_ORGANIZATION_ID]);
    }
    await connection.execute("UPDATE products SET supplier_id=?,name=?,description=?,category=?,color=?,price=?,cost_price=?,image=?,sizes=?,colors=?,active=? WHERE id=? AND organization_id=?", [item.supplierId,item.name,item.description,item.category,item.color,item.price,item.costPrice,item.image,JSON.stringify(item.sizes),JSON.stringify(item.colors),item.active,id,JACOH_ORGANIZATION_ID]);
    await syncProductStock(connection,id);
    await activity(connection,user.id,existing ? "product.updated" : "product.created",item.name);
    await connection.commit();
    return { ok: true, id };
  } catch (error) {
    await connection.rollback();
    if (["23505","ER_DUP_ENTRY"].includes(error.code)) fail("That variant SKU or color/size combination already exists.", 409);
    throw error;
  } finally { connection.release(); }
}
module.exports = { CATEGORIES, PRODUCT_OPTIONS, normalizeProduct, enrichProducts, loadPublicProducts, adjustVariantStock, returnOrderStock, saveProduct };
