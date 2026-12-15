const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeProduct, adjustVariantStock, saveProduct } = require("../db/products");
const base = () => ({ name: "Variant fixture", supplierId: "TEST-SUPPLIER", category: "Tees", price: 799, costPrice: 325.50, status: "Active", image: "/assets/jacoh-mark.svg", description: "", variants: [{ sku: "GREEN-M", color: "Green", size: "M", stock: 3, hex: "#008000" }, { sku: "GREEN-L", color: "Green", size: "L", stock: 2, hex: "#008000" }] });
test("product totals come from variants and keep compatible size/color fields", () => {
  const result = normalizeProduct(base());
  assert.equal(result.stock, 5);
  assert.equal(result.costPrice, 325.50);
  assert.deepEqual(result.sizes, ["M", "L"]);
  assert.deepEqual(result.colors, [{name:"Green", hex:"#008000"}]);
  assert.equal(normalizeProduct({...base(),status:"Inactive"}).active,0);
});
test("rejects duplicate SKUs, duplicate combinations, invalid stock and missing cost", () => {
  for (const edit of [
    p => {p.variants[1].sku = "green-m";},
    p => {p.variants[1].size = "m";},
    p => {p.variants[1].stock = -1;},
    p => {p.variants[1].stock = 1.5;},
    p => {delete p.costPrice;},
    p => {p.costPrice = -1;},
    p => {p.variants = [];},
    p => {p.status = "Archived";}
  ]) {
    const input = base(); edit(input);
    assert.throws(() => normalizeProduct(input), error => error.statusCode === 400);
  }
});
test("Staff cannot save products even when calling the shared layer directly", async () => {
  await assert.rejects(saveProduct({getConnection(){throw Error("Must not open database");}}, {account_type:"seller"},null,base()), error => error.statusCode === 403);
});
test("a stale product form is rejected and rolled back before edits", async () => {
  const events=[];
  const connection = {
    beginTransaction: async()=>events.push("begin"), rollback:async()=>events.push("rollback"), release:()=>events.push("release"),
    execute:async sql=>{
      if(sql.startsWith("SELECT id FROM suppliers")) return [[{id:"TEST-SUPPLIER"}]];
      assert.match(sql,/^SELECT id,seller_id,sku,updated_at/);
      return [[{id:"product",updated_at:"2026-12-10T10:00:00.000Z"}]];
    }
  };
  await assert.rejects(saveProduct({getConnection:async()=>connection},{id:1,account_type:"owner"},"product",{...base(),expectedUpdatedAt:"2026-12-10T09:00:00.000Z"}),error=>error.statusCode===409);
  assert.deepEqual(events,["begin","rollback","release"]);
});
test("checkout cannot use another variant's stock", async () => {
  let writes=0;
  const connection = { execute: async (sql,args) => {
    if(sql.startsWith("SELECT id,seller_id,active")) return [[{id:"product",seller_id:1,active:1}]];
    if(sql.startsWith("SELECT id,sku,stock,active")) {assert.deepEqual(args,["ee005c04-c44b-4db4-9964-eb3c41bd1534","product","Green","L"]);return [[{id:"v-l",sku:"GREEN-L",stock:2,active:1}]];}
    writes++;throw Error("Unexpected stock write");
  }};
  await assert.rejects(adjustVariantStock(connection,"product",{color:"Green",size:"L"},-3),error=>error.statusCode===409);
  assert.equal(writes,0);
});
test("stock receipt requires an explicit variant when several exist", async () => {
  const connection={execute:async sql=>sql.startsWith("SELECT id,seller_id,active")?[[{id:"product",active:1}]]:[[{id:"m",stock:3,active:1},{id:"l",stock:2,active:1}]]};
  await assert.rejects(adjustVariantStock(connection,"product",{},1),error=>error.statusCode===400);
});
test("stored product totals sum only active variants after a stock movement", async () => {
  const statements = [];
  const connection = {
    execute: async (sql) => {
      statements.push(sql);
      if (sql.startsWith("SELECT id,seller_id,active FROM products")) return [[{ id: "product", active: 1 }]];
      if (sql.startsWith("SELECT id,sku,stock,active FROM product_variants WHERE organization_id=?")) {
        return [[{ id: "variant", sku: "GREEN-M", stock: 3, active: 1 }]];
      }
      if (sql.startsWith("SELECT colors FROM products")) return [[{ colors: [{ name: "Green", hex: "#008000" }] }]];
      if (sql.startsWith("SELECT color,size FROM product_variants ")) return [[{ color: "Green", size: "M" }]];
      return [{ affectedRows: 1 }];
    }
  };
  await adjustVariantStock(connection, "product", { variantId: "variant" }, -1);
  const aggregate = statements.find(sql => sql.startsWith("UPDATE products SET stock="));
  assert.ok(aggregate, "the product aggregate should refresh after a variant movement");
  assert.match(aggregate, /FROM product_variants WHERE product_id=\? AND organization_id=\? AND active=1/);
});
