let products = [
  {
    id: "afterdark-hoodie", name: "Afterdark Heavyweight Hoodie", category: "Hoodies", color: "Washed Black", price: 2190, stock: 8,
    image: "/manus-storage/afterdark-hoodie_867b1c47.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Washed Black", hex: "#393a37" }, { name: "Olive", hex: "#65704f" }, { name: "Burgundy", hex: "#6d1f2b" }, { name: "Stone", hex: "#c9c4b8" }],
    description: "A heavyweight fleece layer with a washed finish, dropped shoulders and an easy, oversized fit. Built to stay out after the city winds down."
  },
  {
    id: "district-jacket", name: "District Utility Jacket", category: "Outerwear", color: "Stone", price: 2890,
    image: "/manus-storage/district-utility-jacket_014c7b45.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Stone", hex: "#cfc9bb" }, { name: "Black", hex: "#111111" }, { name: "Olive", hex: "#59634d" }],
    description: "A city-ready layer with utilitarian lines and a relaxed silhouette. Made for changing weather, late rides and everyday wear."
  },
  {
    id: "core-tee", name: "Core Logo Relaxed Tee", category: "Tees", color: "Optic White", price: 990,
    image: "/manus-storage/core-logo-tee_20de7f9b.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Optic White", hex: "#f5f3ed" }, { name: "Black", hex: "#111111" }, { name: "Sage", hex: "#89947a" }, { name: "Navy", hex: "#1f2a44" }],
    description: "An everyday cotton tee with a roomier cut and clean JACOH branding. The one you reach for when the fit does the talking."
  },
  {
    id: "transit-set", name: "Transit Fleece Set", category: "Bottoms", color: "Concrete", price: 2490,
    image: "/manus-storage/transit-fleece-set_97bce24b.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Concrete", hex: "#bcbdb9" }, { name: "Black", hex: "#111111" }, { name: "Navy", hex: "#1f2a44" }],
    description: "A soft fleece co-ord with an easy, off-duty feel. Relaxed through the leg and made to move from the block to the ride home."
  },
  {
    id: "static-tee", name: "Static Graphic Tee", category: "Tees", color: "Black", price: 1190,
    image: "/manus-storage/static-graphic-tee_26bbe44d.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Black", hex: "#111111" }, { name: "Optic White", hex: "#f5f3ed" }, { name: "Sage", hex: "#89947a" }],
    description: "A relaxed graphic tee with a little noise in all the right places. Midweight cotton, built for repeat rotation."
  },
  {
    id: "cargo-pants", name: "Cargo Utility Pants", category: "Bottoms", color: "Olive", price: 2390,
    image: "/manus-storage/cargo-utility-pants_eb979911.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Olive", hex: "#626a4d" }, { name: "Black", hex: "#111111" }, { name: "Khaki", hex: "#b8a77a" }, { name: "Stone", hex: "#cfc9bb" }],
    description: "A loose utility fit with practical pocketing and a clean taper. Room to move, built for the long route."
  },
  {
    id: "nightshift-joggers", name: "Nightshift Joggers", category: "Bottoms", color: "Black", price: 1790,
    image: "/manus-storage/nightshift-joggers_553d5f64.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Black", hex: "#111111" }, { name: "Charcoal", hex: "#444541" }, { name: "Navy", hex: "#1f2a44" }],
    description: "A soft, easy jogger with a tapered leg and all-day comfort. The low-key foundation for a late-night uniform."
  },
  {
    id: "box-crewneck", name: "Box Logo Crewneck", category: "Hoodies", color: "Bone", price: 1890,
    image: "/manus-storage/box-logo-crewneck_214e598e.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Bone", hex: "#e8e2d4" }, { name: "Black", hex: "#111111" }, { name: "Burgundy", hex: "#6d1f2b" }],
    description: "A brushed crewneck with a boxy cut and soft, worn-in hand feel. Made for cool nights and familiar corners."
  },
  {
    id: "coach-windbreaker", name: "Coach Windbreaker", category: "Outerwear", color: "Navy", price: 2590,
    image: "/manus-storage/coach-windbreaker_b0259104.jpg", sizes: ["S", "M", "L", "XL"],
    colors: [{ name: "Navy", hex: "#1f2a44" }, { name: "Black", hex: "#111111" }, { name: "Sand", hex: "#d8c7a3" }],
    description: "A light shell for unpredictable nights. Easy to layer, packs down without fuss, and keeps the look sharp."
  },
  {
    id: "washed-cap", name: "Washed Dad Cap", category: "Accessories", color: "Black", price: 790,
    image: "/manus-storage/washed-dad-cap_243c5826.jpg", sizes: ["One Size"],
    colors: [{ name: "Black", hex: "#111111" }, { name: "Khaki", hex: "#b8a77a" }, { name: "Olive", hex: "#626a4d" }, { name: "Optic White", hex: "#f5f3ed" }],
    description: "A washed cotton cap with a curved brim and adjustable back strap. One size, every day."
  }
];

let FREE_DELIVERY = 3500;
let DELIVERY_FEE = 120;
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 });
const formatMoney = (amount) => money.format(amount).replace("PHP", "₱").replace(/\s/g, "");
function newCheckoutReference() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}
let savedCheckoutReference = "";
try { savedCheckoutReference = sessionStorage.getItem("jacoh-checkout-reference") || ""; } catch { /* Session storage may be unavailable in a restricted browser. */ }
const state = {
  filter: "All",
  query: "",
  catalogReady: false,
  catalogError: false,
  selections: Object.fromEntries(products.map((product) => [product.id, { color: product.color, size: product.sizes.length === 1 ? product.sizes[0] : "" }])),
  cart: [],
  pendingOrderReference: savedCheckoutReference || newCheckoutReference(),
  cartSyncStatus: "syncing"
};
try { sessionStorage.setItem("jacoh-checkout-reference", state.pendingOrderReference); } catch { /* The in-memory key still protects this page session. */ }

// BAG RULES
// - A guest's bag lives in memory only: refreshing the page, or another visitor opening the shop, starts with an empty bag.
// - A signed-in customer's bag is stored on the server under their account, with a local copy for offline recovery.
// - The only guest hand-off is the one-time "sign in to check out" trip (see openCheckout and handoffCart below).
const BAG_KEY_PREFIX = "jacoh-bag:";
const HANDOFF_KEY = "jacoh-bag-handoff";
try { localStorage.removeItem("jacoh-bag"); } catch { /* The old shared bag from earlier versions is no longer used. */ }

function cartLineKey(item) { return JSON.stringify([item.id, item.size, item.color]); }

function cleanCart(list) {
  if (!Array.isArray(list)) return [];
  const items = new Map();
  for (const item of list) {
    if (!item || typeof item.id !== "string" || typeof item.size !== "string" || typeof item.color !== "string") continue;
    const quantity = Math.min(10, Math.floor(Number(item.quantity)));
    if (!Number.isFinite(quantity) || quantity < 1) continue;
    const key = cartLineKey(item);
    const existing = items.get(key);
    if (existing) existing.quantity = Math.min(10, existing.quantity + quantity);
    else if (items.size < 30) items.set(key, { id: item.id, size: item.size, color: item.color, quantity });
  }
  return Array.from(items.values());
}

function mergeCarts(base, extra) {
  return cleanCart([...cleanCart(base), ...cleanCart(extra)]);
}

function sameCart(left, right) {
  return JSON.stringify(cleanCart(left)) === JSON.stringify(cleanCart(right));
}

function applyCartDelta(base, desired, current) {
  const previous = new Map(cleanCart(base).map((item) => [cartLineKey(item), item]));
  const wanted = new Map(cleanCart(desired).map((item) => [cartLineKey(item), item]));
  const result = new Map(cleanCart(current).map((item) => [cartLineKey(item), { ...item }]));
  const order = Array.from(result.keys());
  for (const key of new Set([...previous.keys(), ...wanted.keys()])) {
    const delta = (wanted.get(key)?.quantity || 0) - (previous.get(key)?.quantity || 0);
    if (!delta) continue;
    const quantity = Math.max(0, Math.min(10, (result.get(key)?.quantity || 0) + delta));
    if (!quantity) { result.delete(key); continue; }
    const template = result.get(key) || wanted.get(key) || previous.get(key);
    result.set(key, { ...template, quantity });
    if (!order.includes(key)) order.push(key);
  }
  return order.filter((key) => result.has(key)).map((key) => result.get(key));
}

let cartHydrating = true;
let cartRemoteReady = false;
let cartRemoteSnapshot = [];
let cartSyncPromise = null;
let cartSyncRequested = false;
let cartRetryTimer = null;

function loadAccountCart(userId) {
  try {
    const stored = JSON.parse(localStorage.getItem(BAG_KEY_PREFIX + userId) || "[]");
    if (Array.isArray(stored)) return { items: cleanCart(stored), synced: [] }; // Legacy browser-only cart.
    return { items: cleanCart(stored?.items), synced: cleanCart(stored?.synced) };
  } catch { return { items: [], synced: [] }; }
}

function writeAccountCart(userId, items, synced = cartRemoteSnapshot) {
  try {
    localStorage.setItem(BAG_KEY_PREFIX + userId, JSON.stringify({ items: cleanCart(items), synced: cleanCart(synced) }));
  } catch { /* The server copy remains authoritative when browser storage is unavailable. */ }
}

function rebaseAccountCart(remote, local) {
  const current = cleanCart(remote);
  if (sameCart(current, local.items)) return current;
  return applyCartDelta(local.synced, local.items, current);
}

function scheduleCartRetry(delay = 5000) {
  if (cartRetryTimer || !isCustomer()) return;
  cartRetryTimer = setTimeout(() => {
    cartRetryTimer = null;
    void syncAccountCart();
  }, delay);
}

function persistCart() {
  if (!isCustomer() || cartHydrating) return;
  state.cart = cleanCart(state.cart);
  writeAccountCart(state.user.id, state.cart, cartRemoteSnapshot);
  if (cartRemoteReady) void syncAccountCart();
  else scheduleCartRetry(1000);
}

// Drop pieces that no longer exist and keep each piece within the stock available now.
function pruneCart() {
  const kept = [];
  for (const item of state.cart) {
    const product = products.find((entry) => entry.id === item.id);
    if (!product) continue;
    const already = kept.filter((line) => line.id === item.id && line.color === item.color && line.size === item.size).reduce((sum, line) => sum + line.quantity, 0);
    const available = stockForVariant(product, item.color, item.size);
    const quantity = Math.min(item.quantity, Math.max(0, available - already));
    if (quantity > 0) kept.push({ ...item, quantity });
  }
  state.cart = kept;
  persistCart();
}

async function hydrateCustomerCart(handoff) {
  cartHydrating = true;
  try {
    const result = await window.JacohAPI.request("/api/customer/cart");
    const remote = cleanCart(result.items);
    const local = loadAccountCart(state.user.id);
    const pending = cleanCart(state.cart);
    cartRemoteSnapshot = remote;
    cartRemoteReady = true;
    state.cart = mergeCarts(rebaseAccountCart(remote, local), mergeCarts(pending, handoff));
    state.cartSyncStatus = sameCart(state.cart, remote) ? "saved" : "syncing";
    cartHydrating = false;
    if (state.catalogReady) pruneCart();
    else persistCart();
    renderCart();
  } catch {
    const local = loadAccountCart(state.user.id);
    const pending = cleanCart(state.cart);
    state.cart = mergeCarts(local.items, mergeCarts(pending, handoff));
    cartRemoteReady = false;
    state.cartSyncStatus = "offline";
    cartHydrating = false;
    writeAccountCart(state.user.id, state.cart, local.synced);
    renderCart();
    scheduleCartRetry();
  }
}

async function syncAccountCart() {
  if (!isCustomer() || cartHydrating) return;
  if (cartRetryTimer) { clearTimeout(cartRetryTimer); cartRetryTimer = null; }
  if (cartSyncPromise) { cartSyncRequested = true; return cartSyncPromise; }
  cartSyncPromise = (async () => {
    do {
      cartSyncRequested = false;
      try {
        if (!cartRemoteReady) {
          const result = await window.JacohAPI.request("/api/customer/cart");
          const remote = cleanCart(result.items);
          const local = loadAccountCart(state.user.id);
          const current = cleanCart(state.cart);
          cartRemoteSnapshot = remote;
          cartRemoteReady = true;
          state.cart = rebaseAccountCart(remote, local);
          state.cart = applyCartDelta(local.items, current, state.cart);
          if (state.catalogReady) pruneCart();
        }
        const submitted = cleanCart(state.cart);
        if (sameCart(submitted, cartRemoteSnapshot)) {
          state.cartSyncStatus = "saved";
          writeAccountCart(state.user.id, state.cart, cartRemoteSnapshot);
          renderCart();
        } else {
          state.cartSyncStatus = "syncing";
          renderCart();
          const result = await window.JacohAPI.request("/api/customer/cart", { method: "PUT", body: JSON.stringify({ items: submitted }) });
          const remote = cleanCart(result.items || submitted);
          const current = cleanCart(state.cart);
          cartRemoteSnapshot = remote;
          state.cart = applyCartDelta(submitted, current, remote);
          state.cartSyncStatus = sameCart(state.cart, remote) ? "saved" : "syncing";
          writeAccountCart(state.user.id, state.cart, cartRemoteSnapshot);
          renderCart();
          if (!sameCart(state.cart, remote)) cartSyncRequested = true;
        }
      } catch {
        cartRemoteReady = false;
        state.cartSyncStatus = "offline";
        writeAccountCart(state.user.id, state.cart, cartRemoteSnapshot);
        renderCart();
        scheduleCartRetry();
        break;
      }
    } while (cartSyncRequested);
  })().finally(() => {
    cartSyncPromise = null;
    if (cartSyncRequested) void syncAccountCart();
  });
  return cartSyncPromise;
}


function productById(id) {
  return products.find((product) => product.id === id);
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function renderColorOptions(product, scope) {
  const selectedColor = state.selections[product.id]?.color || product.color;
  return `<div class="color-options" role="group" aria-label="Choose a color">${product.colors.map((color) => `
    <button class="color-swatch ${selectedColor === color.name ? "selected" : ""}" type="button" data-action="color" data-scope="${scope}" data-product="${product.id}" data-color="${escapeHTML(color.name)}" aria-label="Color ${escapeHTML(color.name)}" title="${escapeHTML(color.name)}" aria-pressed="${selectedColor === color.name}" style="--swatch:${color.hex}"></button>`).join("")}</div>`;
}

function stockForVariant(product, color, size) {
  if (!Array.isArray(product?.variants)) return Math.max(0, Number(product?.stock) || 0);
  const colorKey = String(color || "").trim().toLowerCase();
  const sizeKey = String(size || "").trim().toLowerCase();
  const variant = product.variants.find((item) =>
    String(item.color || "").trim().toLowerCase() === colorKey &&
    String(item.size || "").trim().toLowerCase() === sizeKey
  );
  return Math.max(0, Number(variant?.stock) || 0);
}
function selectedStock(product) {
  const selection = state.selections[product.id] || {};
  return selection.size ? stockForVariant(product, selection.color, selection.size) : Math.max(0, Number(product.stock) || 0);
}
function selectedVariantOutOfStock(product) {
  if (!product || Number(product.stock) < 1) return true;
  const selection = state.selections[product.id] || {};
  return Boolean(selection.size) && stockForVariant(product, selection.color, selection.size) < 1;
}
function updateVariantAvailability(card, product) {
  if (!card || !product) return;
  const selection = state.selections[product.id] || {};
  card.querySelectorAll('[data-action="size"]').forEach((chip) => {
    const unavailable = stockForVariant(product, selection.color, chip.dataset.size) < 1;
    chip.classList.toggle("out-of-stock", unavailable);
    if (unavailable) {
      chip.title = "Out of Stock";
      chip.setAttribute("aria-label", chip.dataset.size + " — Out of Stock");
    } else {
      chip.removeAttribute("title");
      chip.removeAttribute("aria-label");
    }
  });
  const stockCount = selectedStock(product);
  const imageButton = card.querySelector(".product-image-button");
  if (imageButton) {
    let flag = imageButton.querySelector(".stock-flag");
    const text = stockCount < 4 ? (stockCount ? "ONLY " + stockCount + " LEFT" : "OUT OF STOCK") : "";
    if (text && flag) flag.textContent = text;
    else if (text) {
      flag = document.createElement("span");
      flag.className = "stock-flag";
      flag.textContent = text;
      imageButton.insertBefore(flag, imageButton.querySelector(".quick-view-label"));
    } else flag?.remove();
  }
  const button = card.querySelector('[data-action="add"]');
  if (!button) return;
  const outOfStock = selectedVariantOutOfStock(product);
  const label = !state.catalogReady ? "LOADING" : outOfStock ? "OUT OF STOCK" : "ADD TO BAG";
  button.disabled = !state.catalogReady || outOfStock;
  button.innerHTML = button.dataset.scope === "quick"
    ? `${label} <span>↗</span>`
    : `<span>+</span> ${label} <i>↗</i>`;
}
function renderSizes(product, scope) {
  const selectedSize = state.selections[product.id]?.size || "";
  const selectedColor = state.selections[product.id]?.color || product.color;
  return `<div class="size-options" role="group" aria-label="Choose a size">${product.sizes.map((size) => {
    const unavailable = stockForVariant(product, selectedColor, size) < 1;
    return `
    <button class="size-chip ${selectedSize === size ? "selected" : ""}${unavailable ? " out-of-stock" : ""}" type="button" data-action="size" data-scope="${scope}" data-product="${product.id}" data-size="${escapeHTML(size)}" aria-pressed="${selectedSize === size}" ${unavailable ? `title="Out of Stock" aria-label="${escapeHTML(size)} — Out of Stock"` : ""}>${escapeHTML(size === "One Size" ? "ONE" : size)}</button>`;
  }).join("")}</div>`;
}

function imageForColor(product, color) {
  const images = product?.colorImages && typeof product.colorImages === "object" ? product.colorImages : {};
  const selected = Object.entries(images).find(([name]) => String(name).trim().toLowerCase() === String(color || "").trim().toLowerCase())?.[1];
  const usable = (value) => typeof value === "string" && (/^https:\/\//i.test(value) || /^\/(?:api\/uploads|assets|manus-storage)\//i.test(value)) && !value.startsWith("//");
  return usable(selected) ? selected : product?.image || "";
}

function hasSelectableSizes(product) {
  return Array.isArray(product?.sizes) && product.sizes.some((size) => !/^one\s*size$/i.test(String(size).trim()));
}

function renderSizeGuideButton(product, scope) {
  if (!hasSelectableSizes(product)) return "";
  return `<button class="size-guide-link size-guide-trigger" type="button" data-action="size-guide" data-scope="${scope}" data-product="${escapeHTML(product.id)}">SIZE GUIDE ↗</button>`;
}

function openSizeGuide(id, trigger) {
  const product = productById(id);
  if (!product || !hasSelectableSizes(product)) return;
  const sizes = product.sizes.filter((size) => String(size).trim().toLowerCase() !== "one size");
  const chart = product.sizeGuideChart && typeof product.sizeGuideChart === "object" ? product.sizeGuideChart : {};
  const columns = Array.isArray(chart.columns) && chart.columns.length ? chart.columns : ["Size", "Measurements"];
  const sourceRows = Array.isArray(chart.rows) ? chart.rows : [];
  const rowsBySize = new Map(sourceRows.filter((row) => Array.isArray(row) && row.length).map((row) => [String(row[0]).trim().toLowerCase(), row]));
  const chartRows = sizes.map((size) => rowsBySize.get(String(size).trim().toLowerCase()) || [size, ...Array(Math.max(1, columns.length - 1)).fill("—")]);
  const sourceUrl = String(chart.sourceUrl || product.sizeGuideUrl || "");
  const guideUrl = sourceUrl.startsWith("https://") ? sourceUrl : "";
  const sourceLink = guideUrl
    ? '<a class="size-guide-source" href="' + escapeHTML(guideUrl) + '" target="_blank" rel="noopener noreferrer">OPEN BRAND SIZE REFERENCE ↗</a>'
    : "";
  const tableRows = chartRows.map((row) => "<tr>" + columns.map((_, index) => "<td>" + escapeHTML(row[index] ?? "—") + "</td>").join("") + "</tr>").join("");
  const table = '<div class="size-guide-chart-wrap" role="region" aria-label="' + escapeHTML(chart.title || "Size chart") + '" tabindex="0">' +
    '<table class="size-guide-chart"><thead><tr>' +
    columns.map((column) => '<th scope="col">' + escapeHTML(column) + "</th>").join("") +
    "</tr></thead><tbody>" + tableRows + "</tbody></table></div>";
  const note = chart.note
    ? '<p class="size-guide-chart-note">' + escapeHTML(chart.note) + "</p>"
    : '<p class="size-guide-chart-note">Measurements are not recorded for this item. Compare it with a similar garment before ordering.</p>';
  const heading = String(chart.title || "SIZE CHART") + (chart.units ? " / " + String(chart.units) : "");
  document.getElementById("size-guide-content").innerHTML =
    '<p class="eyebrow">FIT SUPPORT / ' + escapeHTML(chart.brand || "APPAREL") + '</p>' +
    '<h2 id="size-guide-title">SIZE GUIDE</h2>' +
    '<p class="size-guide-product">' + escapeHTML(product.name) + '</p>' +
    '<section class="size-guide-section"><h3>' + escapeHTML(heading) + "</h3>" + table + note + "</section>" + sourceLink;
  const backdrop = document.getElementById("size-guide-backdrop");
  const modal = document.getElementById("size-guide-modal");
  backdrop.hidden = false;
  modal.hidden = false;
  document.body.classList.add("overlay-open");
  state.sizeGuideTrigger = trigger || document.activeElement;
  document.getElementById("size-guide-close").focus();
}
function closeSizeGuide() {
  document.getElementById("size-guide-backdrop").hidden = true;
  document.getElementById("size-guide-modal").hidden = true;
  const quickViewOpen = !document.getElementById("quick-view").hidden;
  if (!quickViewOpen) document.body.classList.remove("overlay-open");
  if (state.sizeGuideTrigger?.isConnected) state.sizeGuideTrigger.focus();
  state.sizeGuideTrigger = null;
}

function starsHTML(value) {
  const full = Math.round(Number(value) || 0);
  return `<span class="stars" aria-hidden="true">${"★".repeat(full)}${"☆".repeat(5 - full)}</span>`;
}

function reviewDate(value) {
  try { return new Intl.DateTimeFormat("en-PH", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value)); }
  catch { return ""; }
}

async function loadQuickReviews(productId) {
  const holder = document.querySelector(`[data-reviews-for="${productId}"]`);
  if (!holder) return;
  try {
    const data = await window.JacohAPI.request(`/api/products/${encodeURIComponent(productId)}/reviews`);
    if (!holder.isConnected) return;
    if (!data.summary.count) { holder.innerHTML = `<h3 class="reviews-title">CUSTOMER REVIEWS</h3><p class="reviews-empty">No reviews yet. Customers can review this piece after their order is delivered.</p>`; return; }
    holder.innerHTML = `<h3 class="reviews-title">CUSTOMER REVIEWS</h3><div class="reviews-summary">${starsHTML(data.summary.average)} <b>${data.summary.average.toFixed(1)}</b> <span>/ 5 · ${data.summary.count} review${data.summary.count === 1 ? "" : "s"}</span></div>` +
      data.reviews.map((item) => `<article class="review-item"><div class="review-head">${starsHTML(item.rating)}<b>${escapeHTML(item.reviewer)}</b><small>${reviewDate(item.createdAt)} · VERIFIED PURCHASE</small></div>${item.comment ? `<p>${escapeHTML(item.comment)}</p>` : ""}</article>`).join("");
  } catch { if (holder.isConnected) holder.innerHTML = ""; }
}

function renderProductCard(product) {
  const selectedColor = state.selections[product.id]?.color || product.color;
  const stockCount = selectedStock(product);
  const stock = stockCount < 4 ? `<span class="stock-flag">${stockCount ? `ONLY ${stockCount} LEFT` : "OUT OF STOCK"}</span>` : "";
  const outOfStock = selectedVariantOutOfStock(product);
  const addLabel = !state.catalogReady ? "LOADING" : outOfStock ? "OUT OF STOCK" : "ADD TO BAG";
  return `<article class="product-card" data-product-id="${product.id}">
    <div class="product-image-wrap">
      <button class="product-image-button" type="button" data-action="details" data-product="${product.id}" aria-label="View ${escapeHTML(product.name)} details">
        <img class="variant-product-image" data-fallback-src="${escapeHTML(product.image || "")}" src="${escapeHTML(imageForColor(product, selectedColor))}" alt="${escapeHTML(product.name)} — ${escapeHTML(selectedColor)}" loading="lazy" />
        ${stock}<span class="quick-view-label">QUICK VIEW <b>↗</b></span>
      </button>
      <span class="product-index">J / 0${products.indexOf(product) + 1}</span>
    </div>
    <div class="product-info">
      <div class="product-title-line"><div><h3>${escapeHTML(product.name)}</h3><p class="product-color-meta">${escapeHTML(selectedColor)} <span>/</span> UNISEX</p></div><strong>${formatMoney(product.price)}</strong></div>
      <div class="rating-row"><span>${product.ratingCount ? `${starsHTML(product.ratingAverage)} ${Number(product.ratingAverage).toFixed(1)} (${product.ratingCount})` : "JACOH / COLLECTION"}</span><b>DROP 06</b></div>
    </div>
    <div class="product-options">
      <div class="option-row"><span class="option-label color-label">COLOR — ${escapeHTML(selectedColor.toUpperCase())}</span>${renderColorOptions(product, "card")}</div>
      <div class="size-option-row"><div class="size-row-head"><span class="option-label">SIZE</span>${renderSizeGuideButton(product, "card")}</div>${renderSizes(product, "card")}</div>
      <button class="add-bag-btn" type="button" data-action="add" data-scope="card" data-product="${product.id}" ${!state.catalogReady || outOfStock ? "disabled" : ""}><span>+</span> ${addLabel} <i>↗</i></button>
    </div>
  </article>`;
}

function renderProducts() {
  const grid = document.getElementById("product-grid");
  if (!state.catalogReady) {
    grid.innerHTML = `<p class="catalog-status">${state.catalogError ? "The live catalog is unavailable. Refresh to try again." : "Loading the live Drop 06 catalog…"}</p>`;
    grid.hidden = false;
    document.getElementById("empty-results").hidden = true;
    document.querySelector(".collection-count").innerHTML = `<b id="result-count">—</b> live pieces in this collection <span>↘</span>`;
    const loadingCount = document.querySelector('.filter-button[data-filter="All"] span');
    if (loadingCount) loadingCount.textContent = "—";
    document.querySelectorAll(".filter-button").forEach((button) => {
      const active = button.dataset.filter === state.filter;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    return;
  }
  const needle = state.query.trim().toLowerCase();
  const filtered = products.filter((product) => {
    const categoryMatch = state.filter === "All" || product.category === state.filter;
    const searchMatch = !needle || `${product.name} ${product.category} ${product.color}`.toLowerCase().includes(needle);
    return categoryMatch && searchMatch;
  });
  grid.innerHTML = filtered.map(renderProductCard).join("");
  document.getElementById("result-count").textContent = String(filtered.length);
  const allCount = document.querySelector('.filter-button[data-filter="All"] span');
  if (allCount) allCount.textContent = String(products.length);
  document.querySelector(".collection-count").innerHTML = `<b id="result-count">${filtered.length}</b> ${filtered.length === 1 ? "piece" : "pieces"} in this collection <span>↘</span>`;
  document.getElementById("empty-results").hidden = filtered.length > 0;
  grid.hidden = filtered.length === 0;
  document.querySelectorAll(".filter-button").forEach((button) => {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setFilter(filter) {
  state.filter = filter === "New" ? "All" : filter;
  renderProducts();
  document.getElementById("mobile-menu").hidden = true;
  document.getElementById("menu-button").setAttribute("aria-expanded", "false");
}

async function loadCatalog() {
  try {
    const result = await window.JacohAPI.request("/api/products");
    if (!Array.isArray(result.products)) return;
    products = result.products.map((product) => ({
      ...product,
      sellerId: Number(product.sellerId),
      price: Number(product.price),
      stock: Number(product.stock),
      variants: Array.isArray(product.variants) ? product.variants.map((variant) => ({ ...variant, stock: Math.max(0, Number(variant.stock) || 0) })) : []
    }));
    state.catalogReady = true;
    state.catalogError = false;
    state.selections = Object.fromEntries(products.map((product) => {
      const old = state.selections[product.id] || {};
      return [product.id, { color: product.colors.some((item) => item.name === old.color) ? old.color : product.color, size: product.sizes.includes(old.size) ? old.size : (product.sizes.length === 1 ? product.sizes[0] : "") }];
    }));
    pruneCart();
    renderProducts();
    renderCart();
  } catch {
    state.catalogReady = false;
    state.catalogError = true;
    renderProducts();
    showToast("The live catalog could not be loaded. Refresh to try again.");
  }
}

function selectOption(button) {
  const { product: id, action, scope } = button.dataset;
  if (action === "color") state.selections[id].color = button.dataset.color;
  if (action === "size") state.selections[id].size = button.dataset.size;
  const container = scope === "quick" ? document.getElementById("quick-view-content") : document.getElementById("product-grid");
  const card = container.querySelector(`[data-product-id="${id}"]`) || container;
  if (action === "color") {
    card.querySelectorAll(`[data-action="color"][data-product="${id}"]`).forEach((swatch) => {
      const selected = swatch.dataset.color === state.selections[id].color;
      swatch.classList.toggle("selected", selected);
      swatch.setAttribute("aria-pressed", String(selected));
    });
    const label = card.querySelector(".color-label");
    if (label) label.textContent = `COLOR — ${state.selections[id].color.toUpperCase()}`;
    const meta = card.querySelector(".product-color-meta");
    if (meta) meta.innerHTML = `${escapeHTML(state.selections[id].color)} <span>/</span> UNISEX`;
    const image = card.querySelector(".variant-product-image");
    const product = productById(id);
    if (image && product) {
      image.hidden = false;
      image.src = imageForColor(product, state.selections[id].color);
      image.alt = `${product.name} — ${state.selections[id].color}`;
    }
  } else {
    card.querySelectorAll(`[data-action="size"][data-product="${id}"]`).forEach((chip) => {
      const selected = chip.dataset.size === state.selections[id].size;
      chip.classList.toggle("selected", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });
  }
  updateVariantAvailability(card, productById(id));
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("visible"), 2600);
}

function addToCart(id, scope = "card") {
  const product = productById(id);
  if (!state.catalogReady) {
    showToast("The live catalog is still loading. Please try again shortly");
    return false;
  }
  if (!product || product.stock < 1) {
    showToast("Out of Stock");
    return false;
  }
  const cartSellerIds = new Set(state.cart.map((item) => Number(productById(item.id)?.sellerId)).filter(Number.isFinite));
  if (cartSellerIds.size > 1 || (cartSellerIds.size === 1 && !cartSellerIds.has(Number(product.sellerId)))) {
    showToast("Place separate orders for products from different Sellers");
    return false;
  }
  const selection = state.selections[id];
  if (!selection.size) {
    showToast("Choose a size first");
    const card = document.querySelector(`[data-product-id="${id}"]`);
    card?.querySelector(".size-options")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return false;
  }
  const availableVariantStock = stockForVariant(product, selection.color, selection.size);
  if (availableVariantStock < 1) {
    showToast("Out of Stock");
    return false;
  }
  if (scope === "quick") closeQuickView();
  const existing = state.cart.find((item) => item.id === id && item.size === selection.size && item.color === selection.color);
  const variantTotal = state.cart.filter((item) => item.id === id && item.size === selection.size && item.color === selection.color).reduce((sum, item) => sum + item.quantity, 0);
  const productTotal = state.cart.filter((item) => item.id === id).reduce((sum, item) => sum + item.quantity, 0);
  if (variantTotal >= availableVariantStock) {
    showToast("Out of Stock for this size and color");
    return false;
  }
  if (productTotal >= product.stock) {
    showToast("Your bag has reached the available stock for this piece");
    return false;
  }
  if (existing && existing.quantity >= 10) {
    showToast("You can add up to 10 of this size and color");
    return false;
  }
  if (!existing && state.cart.length >= 30) {
    showToast("Your bag is full. Remove a piece before adding another");
    return false;
  }
  if (existing) existing.quantity += 1;
  else state.cart.push({ id, size: selection.size, color: selection.color, quantity: 1 });
  persistCart();
  renderCart();
  showToast(`${product.name} added to your bag`);
  if (window.matchMedia("(max-width: 700px)").matches) openCart();
  return true;
}

function cartCount() {
  return state.cart.reduce((sum, item) => sum + item.quantity, 0);
}

function subtotal() {
  return state.cart.reduce((sum, item) => sum + (productById(item.id)?.price || 0) * item.quantity, 0);
}

function cartLineHTML(item, index) {
  const product = productById(item.id);
  if (!product) return "";
  const variantStock = stockForVariant(product, item.color, item.size);
  const variantQuantity = state.cart.filter((line) => line.id === item.id && line.color === item.color && line.size === item.size).reduce((sum, line) => sum + line.quantity, 0);
  return `<article class="cart-line">
    <img class="variant-product-image" data-fallback-src="${escapeHTML(product.image || "")}" src="${escapeHTML(imageForColor(product, item.color))}" alt="${escapeHTML(product.name)} — ${escapeHTML(item.color)}" />
    <div class="cart-line-copy"><div class="cart-line-top"><div><h3>${escapeHTML(product.name)}</h3><p>${escapeHTML(item.color)} / ${escapeHTML(item.size)}</p></div><strong>${formatMoney(product.price * item.quantity)}</strong></div>
      <div class="cart-line-bottom"><div class="quantity-control" aria-label="Quantity for ${escapeHTML(product.name)}"><button type="button" data-action="quantity" data-index="${index}" data-delta="-1" aria-label="Decrease quantity">−</button><span>${item.quantity}</span><button type="button" data-action="quantity" data-index="${index}" data-delta="1" aria-label="Increase quantity" ${variantQuantity >= Math.min(variantStock, 10) ? "disabled" : ""}>+</button></div><button class="remove-item" type="button" data-action="remove" data-index="${index}">REMOVE</button></div>
    </div>
  </article>`;
}

function renderCart() {
  const count = cartCount();
  const sum = subtotal();
  document.getElementById("bag-count").textContent = String(count);
  document.getElementById("bag-button").setAttribute("aria-label", `Open shopping bag, ${count} ${count === 1 ? "item" : "items"}`);
  document.getElementById("drawer-item-count").textContent = `(${String(count).padStart(2, "0")})`;
  document.getElementById("cart-subtotal").textContent = formatMoney(sum);
  document.getElementById("cart-items").innerHTML = state.cart.map(cartLineHTML).join("");
  document.getElementById("cart-items").hidden = count === 0;
  document.getElementById("empty-bag").hidden = count > 0;
  document.getElementById("cart-summary").hidden = count === 0;
  const checkoutButton = document.getElementById("checkout-button");
  if (checkoutButton) checkoutButton.innerHTML = !state.sessionChecked || isCustomer() ? "GO TO CHECKOUT <span>↗</span>" : state.user ? "CUSTOMER ACCOUNT REQUIRED <span>↗</span>" : "SIGN IN TO CHECK OUT <span>↗</span>";
  document.getElementById("cart-delivery").textContent = sum >= FREE_DELIVERY ? "FREE" : "Calculated at checkout";
  const fineprint = document.getElementById("cart-fineprint");
  if (fineprint) fineprint.textContent = isCustomer()
    ? (state.cartSyncStatus === "offline" ? "Your bag is saved on this device. Account sync will retry." : state.cartSyncStatus === "syncing" ? "Syncing your bag with your customer account…" : "Saved to your customer account and available across devices.")
    : "Taxes and delivery details confirmed at checkout.";
  const remaining = Math.max(0, FREE_DELIVERY - sum);
  const progress = Math.min(100, (sum / FREE_DELIVERY) * 100);
  document.getElementById("shipping-progress").innerHTML = sum >= FREE_DELIVERY
    ? `<p><strong>YOU'RE ON THE LIST.</strong> Free Talisay City delivery unlocked.</p><div class="progress-track"><i style="width:100%"></i></div>`
    : `<p>ADD <strong>${formatMoney(remaining)}</strong> FOR FREE TALISAY CITY DELIVERY</p><div class="progress-track"><i style="width:${progress}%"></i></div>`;
}

function openCart() {
  document.getElementById("drawer-scrim").hidden = false;
  document.getElementById("cart-drawer").hidden = false;
  document.body.classList.add("overlay-open");
  document.querySelector(".close-drawer").focus();
}

function closeCart() {
  document.getElementById("drawer-scrim").hidden = true;
  document.getElementById("cart-drawer").hidden = true;
  document.body.classList.remove("overlay-open");
}

function openQuickView(id) {
  const product = productById(id);
  document.getElementById("quick-view-content").innerHTML = `<div class="quick-product" data-product-id="${product.id}">
    <div class="quick-image"><img class="variant-product-image" data-fallback-src="${escapeHTML(product.image || "")}" src="${escapeHTML(imageForColor(product, state.selections[id].color))}" alt="${escapeHTML(product.name)} — ${escapeHTML(state.selections[id].color)}" /></div>
    <div class="quick-copy"><div class="eyebrow">DROP 06 / ${String(products.indexOf(product) + 1).padStart(2, "0")}</div><div class="rating-row"><span>JACOH / COLLECTION</span><b>DROP 06</b></div>
      <h2>${escapeHTML(product.name)}</h2><p class="quick-color-meta product-color-meta">${escapeHTML(state.selections[id].color)} <span>/</span> UNISEX</p><strong class="quick-price">${formatMoney(product.price)}</strong><p class="quick-description">${escapeHTML(product.description)}</p>
      <div class="quick-option-block"><div class="quick-option-head"><span>COLOR</span><b class="color-label">— ${escapeHTML(state.selections[id].color.toUpperCase())}</b></div>${renderColorOptions(product, "quick")}</div>
      <div class="quick-option-block"><div class="quick-option-head"><span>SIZE</span>${renderSizeGuideButton(product, "quick")}</div>${renderSizes(product, "quick")}</div>
      <button class="solid-button quick-add" type="button" data-action="add" data-scope="quick" data-product="${product.id}" ${!state.catalogReady || selectedVariantOutOfStock(product) ? "disabled" : ""}>${!state.catalogReady ? "LOADING" : selectedVariantOutOfStock(product) ? "OUT OF STOCK" : "ADD TO BAG"} <span>↗</span></button><p class="quick-note">LOCAL DELIVERY AVAILABLE / TALISAY CITY</p>
      <section class="quick-reviews" data-reviews-for="${escapeHTML(product.id)}"><p class="reviews-empty">Loading reviews…</p></section>
    </div>
  </div>`;
  loadQuickReviews(product.id);
  document.getElementById("quick-view-backdrop").hidden = false;
  document.getElementById("quick-view").hidden = false;
  document.body.classList.add("overlay-open");
  document.getElementById("quick-close").focus();
}

function closeQuickView() {
  document.getElementById("quick-view-backdrop").hidden = true;
  document.getElementById("quick-view").hidden = true;
  document.body.classList.remove("overlay-open");
}

// Who is signed in? Checkout is only available to customer accounts.
state.user = null;
state.profile = null;

// One-time hand-off: a guest who clicked "check out" is sent to sign in and comes back to "/?checkout=1".
// It is read (and always deleted) only on the shop home page, so a plain visit or refresh never restores it.
let handoffCart = [];
if (window.location.pathname.replace(/\/+$/, "") === "") {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (raw) {
      sessionStorage.removeItem(HANDOFF_KEY);
      if (new URLSearchParams(window.location.search).get("checkout") === "1") handoffCart = cleanCart(JSON.parse(raw));
    }
  } catch { /* Nothing to hand off. */ }
}

state.sessionPromise = window.JacohAPI.request("/api/auth/me")
  .then(({ user }) => { state.user = user || null; })
  .catch(() => { state.user = null; })
  .then(async () => {
    state.sessionChecked = true;
    if (isCustomer()) await hydrateCustomerCart(handoffCart);
    else cartHydrating = false;
    renderCart();
  });

function isCustomer() { return state.user?.accountType === "customer"; }

async function prefillCheckout() {
  const form = document.getElementById("checkout-form");
  if (!form || !isCustomer()) return;
  const setIfEmpty = (name, value) => { const field = form.elements[name]; if (field && !field.value && value) field.value = value; };
  form.elements.email.value = state.user.email; // the order always belongs to this account
  form.elements.email.readOnly = true;
  const parts = String(state.user.name || "").trim().split(/\s+/);
  setIfEmpty("firstName", parts.slice(0, -1).join(" ") || parts[0] || "");
  setIfEmpty("lastName", parts.length > 1 ? parts[parts.length - 1] : "");
  try {
    if (!state.profile) state.profile = (await window.JacohAPI.request("/api/customer/profile")).profile;
    setIfEmpty("phone", window.JacohCustomer.normalizePhone(state.profile.phone)); setIfEmpty("address", state.profile.address);
    setIfEmpty("postal", state.profile.postalCode);
    await window.JacohCustomer.mountAddress(form, state.profile.addressDetails || {});
  } catch { /* Saved details are a convenience only. */ }
  window.JacohCustomer.mountAddress(form, state.profile?.addressDetails || {});
}

async function openCheckout() {
  if (!state.cart.length) return;
  await state.sessionPromise;
  if (!state.user) {
    showToast("Please sign in to continue to checkout. Your bag will be waiting.");
    try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(state.cart)); } catch { /* Without it the bag starts empty after sign-in. */ }
    setTimeout(() => window.location.assign("/sign-in?next=%2F%3Fcheckout%3D1"), 900);
    return;
  }
  if (!isCustomer()) { showToast("Staff accounts cannot place orders. Sign in with a customer account to check out."); return; }
  if (!await loadOnlinePaymentOptions()) { showToast("Checkout settings could not be loaded. Please try again."); return; }
  closeCart();
  renderCheckout();
  prefillCheckout();
  document.getElementById("checkout-screen").hidden = false;
  document.body.classList.add("overlay-open", "checkout-open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeCheckout() {
  document.getElementById("checkout-screen").hidden = true;
  document.body.classList.remove("overlay-open", "checkout-open");
}

function selectedDeliveryFee() {
  const selected = document.querySelector('#checkout-form input[name="logistics"]:checked');
  const fee = Number(selected?.dataset.shippingFee);
  return Number.isFinite(fee) && fee >= 0 ? fee : DELIVERY_FEE;
}

function renderCheckout() {
  document.getElementById("checkout-items").innerHTML = state.cart.filter((item) => productById(item.id)).map((item) => {
    const product = productById(item.id);
    return `<div class="checkout-line"><div class="checkout-thumb"><img class="variant-product-image" data-fallback-src="${escapeHTML(product.image || "")}" src="${escapeHTML(imageForColor(product, item.color))}" alt="${escapeHTML(product.name)} — ${escapeHTML(item.color)}" /><span>${item.quantity}</span></div><div><strong>${escapeHTML(product.name)}</strong><small>${escapeHTML(item.color)} / ${escapeHTML(item.size)}</small></div><b>${formatMoney(product.price * item.quantity)}</b></div>`;
  }).join("");
  const sum = subtotal();
  const delivery = sum >= FREE_DELIVERY ? 0 : selectedDeliveryFee();
  document.getElementById("checkout-count").textContent = String(cartCount()).padStart(2, "0");
  document.getElementById("checkout-subtotal").textContent = formatMoney(sum);
  document.getElementById("checkout-delivery").textContent = delivery === 0 ? "FREE" : formatMoney(delivery);
  document.getElementById("checkout-total").textContent = formatMoney(sum + delivery);
}

function receiptDate(value) {
  const parsedDate = new Date(value);
  return Number.isNaN(parsedDate.getTime()) ? "—" : new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(parsedDate);
}

function showOrderSuccess(receipt, returnState = "") {
  const success = document.getElementById("order-success");
  const address = [receipt.delivery.address, receipt.delivery.city, receipt.delivery.postalCode].filter(Boolean).join(", ");
  const isPaymongo = receipt.paymentMethod === "paymongo";
  const testPayment = isPaymongo && receipt.paymentTestMode;
  const paid = isPaymongo && receipt.paymentStatus === "paid";
  const pending = isPaymongo && receipt.paymentStatus === "pending";
  const expired = isPaymongo && receipt.paymentStatus === "expired";
  const orderStatus = ({ awaiting_payment: "AWAITING PAYMENT", to_pack: "RECEIVED", processing: "PROCESSING", ready_to_ship: "READY TO SHIP", out_for_delivery: "OUT FOR DELIVERY", completed: "COMPLETED", cancelled: "CANCELLED" })[receipt.status] || "RECEIVED";
  const confirmationLabel = testPayment ? "DEMO ORDER / NO MONEY CHARGED" : pending ? "PAYMENT PENDING" : paid ? "PAYMENT CONFIRMED" : expired ? "PAYMENT EXPIRED" : "ORDER CONFIRMED";
  const headline = pending ? "WE'RE<br /><em>CHECKING.</em>" : expired ? "CHECKOUT<br /><em>EXPIRED.</em>" : "YOU'RE<br /><em>LOCKED IN.</em>";
  const confirmationCopy = testPayment
    ? "This is a test payment on the live website. No real payment was collected. Do not treat this demo order as proof of payment."
    : pending
    ? (returnState === "cancelled" ? "Checkout was not completed. You can continue payment from your account." : "PayMongo is confirming your payment. Your order will move to fulfillment after confirmation.")
    : expired ? "This checkout session expired. Return to the store to place a new order."
      : "Your order is saved and queued for fulfillment.";
  const paymentLabel = testPayment ? (paid ? "TEST PAYMENT CONFIRMED" : "TEST PAYMENT") : isPaymongo ? (paid ? "PAID ONLINE" : expired ? "PAYMENT EXPIRED" : "ONLINE PAYMENT") : "CASH ON DELIVERY";
  const paymentCopy = testPayment ? "PayMongo Test mode — no money charged" : isPaymongo ? (paid ? "Confirmed by PayMongo" : expired ? "Checkout session expired" : "Not confirmed yet") : "Due to the courier upon delivery";
  const totalLabel = isPaymongo ? "TOTAL" : "TOTAL DUE ON DELIVERY";
  const legalCopy = testPayment
    ? "DEMO RECEIPT ONLY — NO REAL PAYMENT COLLECTED. Test orders must not be shipped as paid orders."
    : isPaymongo
    ? (paid ? "PayMongo confirmed this payment. Keep this receipt for your records." : "This order is reserved while payment is pending. Visit My Account to continue checkout.")
    : "ORDER RECEIPT / CONFIRMATION ONLY — THIS IS NOT PROOF OF PAYMENT. Payment is due to the courier when your order is delivered.";
  const items = receipt.items.map((item) => `<tr><td data-label="PIECE"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.sku)} · ${escapeHTML(item.color)} / ${escapeHTML(item.size)}</small></td><td data-label="QTY">${Number(item.quantity)}</td><td data-label="UNIT PRICE">${formatMoney(item.unitPrice)}</td><td data-label="AMOUNT"><strong>${formatMoney(item.lineTotal)}</strong></td></tr>`).join("");
  success.classList.add("order-success--receipt");
  success.innerHTML = `<article class="order-receipt-card"><header class="receipt-header"><a class="wordmark" href="#collection" aria-label="JACOH Apparel"><span class="wordmark-icon" aria-hidden="true">J<span>A</span></span><span class="wordmark-copy"><strong>JACOH</strong><small>APPAREL</small></span></a><div class="receipt-number"><span>ORDER RECEIPT</span><strong>${escapeHTML(receipt.orderId)}</strong></div></header><div class="receipt-confirmation"><span class="success-icon" aria-hidden="true">${paid || !isPaymongo ? "✓" : expired ? "×" : "…"}</span><div><div class="eyebrow">${confirmationLabel}</div><h2 id="success-title">${headline}</h2><p>${confirmationCopy}</p></div><span class="receipt-status">${escapeHTML(orderStatus)}</span></div><div class="receipt-facts"><section><span>ORDER DATE</span><strong>${escapeHTML(receiptDate(receipt.createdAt))}</strong></section><section><span>PAYMENT</span><strong>${paymentLabel}</strong><small>${paymentCopy}</small></section>${receipt.logisticsName ? `<section><span>LOGISTICS PARTNER</span><strong>${escapeHTML(receipt.logisticsName)}</strong><small>Third-party courier</small></section>` : ""}<section><span>SHIP TO</span><strong>${escapeHTML(receipt.customer.name)}</strong><small>${escapeHTML(address)}<br />${escapeHTML(receipt.customer.phone)} · ${escapeHTML(receipt.customer.email)}</small>${receipt.delivery.notes ? `<small>Note: ${escapeHTML(receipt.delivery.notes)}</small>` : ""}</section></div><div class="receipt-items"><table><thead><tr><th>PIECE</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead><tbody>${items}</tbody></table></div><div class="receipt-totals"><div><span>SUBTOTAL</span><strong>${formatMoney(receipt.subtotal)}</strong></div><div><span>DELIVERY</span><strong>${Number(receipt.deliveryFee) === 0 ? "FREE" : formatMoney(receipt.deliveryFee)}</strong></div><div class="receipt-total-due"><span>${totalLabel}</span><strong>${formatMoney(receipt.total)}</strong></div></div><p class="receipt-legal">${legalCopy}</p><footer class="receipt-actions">${pending ? `<a class="solid-button" href="/account">MY ACCOUNT <span>↗</span></a>` : ""}<button class="receipt-print" id="receipt-print" type="button">PRINT / SAVE AS PDF <span>↗</span></button><a class="solid-button" href="#collection" id="success-shop">BACK TO THE DROP <span>↗</span></a></footer></article>`;
  document.getElementById("checkout-screen").hidden = true;
  document.body.classList.remove("checkout-open");
  success.hidden = false;
  document.body.classList.add("overlay-open");
}

function closeOrderSuccess() {
  const success = document.getElementById("order-success");
  success.hidden = true;
  success.classList.remove("order-success--receipt");
  document.body.classList.remove("overlay-open");
  window.location.hash = "collection";
}

function inquiryDate(value) {
  try { return new Intl.DateTimeFormat("en-PH", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value)); }
  catch { return ""; }
}

async function loadCustomerInquiryPage(banner = "") {
  const page = document.getElementById("customer-inquiries-page");
  if (!page) return;
  document.body.classList.add("customer-inquiries-active");
  page.hidden = false;
  document.title = "My inquiries — JACOH Apparel";
  page.innerHTML = `<div class="customer-account-shell"><header class="customer-account-header"><a class="wordmark" href="/" aria-label="JACOH Apparel home"><span class="wordmark-icon" aria-hidden="true">J<span>A</span></span><span class="wordmark-copy"><strong>JACOH</strong><small>APPAREL</small></span></a><span class="customer-header-links">${window.JacohCustomer.menu()}<a class="customer-back-link" href="/">BACK TO THE DROP ↗</a></span></header><div class="customer-account-content"><p class="eyebrow">CUSTOMER CARE / PRIVATE INBOX</p><h1>MY INQUIRIES</h1><p class="customer-account-intro">Keep the conversation here. Email notifications are not configured.</p><div class="customer-inquiry-notice" role="status">${escapeHTML(banner || "Loading your inquiries…")}</div></div></div>`;
  try {
    const session = await window.JacohAPI.request("/api/auth/me");
    if (session.user.accountType !== "customer") { window.location.replace(session.user.accountType === "owner" ? "/owner" : "/seller"); return; }
    const [inquiryData, catalogData] = await Promise.all([
      window.JacohAPI.request("/api/customer/inquiries"),
      window.JacohAPI.request("/api/products")
    ]);
    const inquiries = inquiryData.inquiries || [];
    const productOptions = (catalogData.products || []).map((product) => `<option value="${escapeHTML(product.id)}">${escapeHTML(product.name)}</option>`).join("");
    const inquiryCards = inquiries.length ? inquiries.map((item) => `<article class="customer-inquiry-card"><div class="customer-inquiry-card-top"><div><span class="eyebrow">${escapeHTML(item.subject)}</span><small>SUBMITTED ${inquiryDate(item.createdAt)}</small></div><span class="customer-inquiry-status">${escapeHTML(item.status.toUpperCase())}</span></div><div class="customer-inquiry-contact"><span>YOUR JACOH CONTACT</span><strong>${escapeHTML(item.assignedStaffName || "JACOH Support")}</strong></div><div class="customer-inquiry-message"><span>YOUR MESSAGE</span><p>${escapeHTML(item.message)}</p></div>${item.response ? `<div class="customer-inquiry-reply"><span>REPLY FROM ${escapeHTML(item.responderName || item.assignedStaffName || "JACOH Support")}</span><p>${escapeHTML(item.response)}</p></div>` : `<p class="customer-inquiry-waiting">Your contact will reply here when they update this inquiry.</p>`}</article>`).join("") : `<div class="customer-inquiry-empty"><span class="eyebrow">NO CONVERSATIONS YET</span><p>Send a question using the form and the JACOH team will reply here.</p></div>`;
    page.innerHTML = `<div class="customer-account-shell"><header class="customer-account-header"><a class="wordmark" href="/" aria-label="JACOH Apparel home"><span class="wordmark-icon" aria-hidden="true">J<span>A</span></span><span class="wordmark-copy"><strong>JACOH</strong><small>APPAREL</small></span></a><div class="customer-account-actions">${window.JacohCustomer.menu()}<span>${escapeHTML(session.user.name)}</span><button type="button" data-customer-signout>SIGN OUT</button></div></header><div class="customer-account-content"><p class="eyebrow">CUSTOMER CARE / PRIVATE INBOX</p><h1>MY INQUIRIES</h1><p class="customer-account-intro">Keep the conversation here. Email notifications are not configured.</p><div class="customer-inquiry-notice" role="status">${escapeHTML(banner)}</div><div class="customer-inquiry-layout"><section class="customer-inquiry-list"><div class="customer-inquiry-section-head"><span class="eyebrow">YOUR CONVERSATIONS</span><strong>${inquiries.length}</strong></div>${inquiryCards}</section><section class="customer-inquiry-compose"><span class="eyebrow">NEED A HAND?</span><h2>MESSAGE THE TEAM</h2><p>Choose a product or send a general question. We’ll show you which staff member is handling it.</p><form id="customer-inquiry-form"><input type="hidden" name="name" value="${escapeHTML(session.user.name)}" /><input type="hidden" name="email" value="${escapeHTML(session.user.email)}" /><label>RELATED PRODUCT <select name="productId"><option value="">GENERAL QUESTION</option>${productOptions}</select></label><label>SUBJECT <input name="subject" maxlength="180" required /></label><label>MESSAGE <textarea name="message" maxlength="4000" rows="5" required></textarea></label><button class="customer-inquiry-submit" type="submit">SEND INQUIRY <span>↗</span></button></form></section></div><footer class="customer-account-footer"><a href="/">JACOH APPAREL / BACK TO SHOP ↑</a></footer></div></div>`;
  } catch (error) {
    if (error.status === 401) { window.location.replace("/sign-in?next=%2Fcustomer-inquiries"); return; }
    page.innerHTML = `<div class="customer-account-shell"><header class="customer-account-header"><a class="wordmark" href="/">JACOH APPAREL</a><a href="/">BACK TO SHOP ↗</a></header><div class="customer-account-content"><h1>INBOX UNAVAILABLE</h1><p>${escapeHTML(error.message)}</p><button class="customer-inquiry-submit" type="button" data-retry-customer-inquiries>TRY AGAIN ↗</button></div></div>`;
  }
}

document.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains("variant-product-image")) return;
  const fallback = image.dataset.fallbackSrc;
  if (fallback && image.getAttribute("src") !== fallback) image.src = fallback;
  else image.hidden = true;
}, true);

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, a");
  if (!target) return;
  if (target.classList.contains("filter-button")) setFilter(target.dataset.filter);
  if (target.dataset.navFilter) {
    setFilter(target.dataset.navFilter);
    if (target.dataset.navFilter !== "New") document.getElementById("collection").scrollIntoView({ behavior: "smooth" });
  }
  if (target.id === "bag-button") openCart();
  if (target.id === "search-button") {
    document.getElementById("search-panel").hidden = false;
    document.getElementById("search-input").focus();
  }
  if (target.id === "close-search") {
    document.getElementById("search-panel").hidden = true;
    state.query = "";
    renderProducts();
  }
  if (target.id === "menu-button") {
    const menu = document.getElementById("mobile-menu");
    menu.hidden = !menu.hidden;
    target.setAttribute("aria-expanded", String(!menu.hidden));
  }

  if (target.hasAttribute("data-customer-signout")) {
    target.disabled = true;
    window.JacohAPI.request("/api/auth/logout", { method: "POST", body: "{}" }).then(() => window.location.assign("/")).catch((error) => {
      const notice = document.querySelector(".customer-inquiry-notice");
      if (notice) notice.textContent = error.message;
      target.disabled = false;
    });
  }
  if (target.hasAttribute("data-retry-customer-inquiries")) loadCustomerInquiryPage();
  if (target.dataset.closeCart !== undefined || target.id === "drawer-scrim") closeCart();
  if (target.id === "checkout-button") openCheckout();
  if (target.id === "close-checkout") closeCheckout();
  if (target.id === "quick-close" || target.id === "quick-view-backdrop") closeQuickView();
  if (target.id === "size-guide-close" || target.id === "size-guide-backdrop") closeSizeGuide();
  if (target.dataset.action === "size-guide") openSizeGuide(target.dataset.product, target);
  if (target.id === "receipt-print") { window.print(); return; }
  if (target.id === "clear-filters") {
    state.filter = "All";
    state.query = "";
    document.getElementById("search-input").value = "";
    renderProducts();
  }
  if (target.dataset.action === "details") openQuickView(target.dataset.product);
  if (target.dataset.action === "color" || target.dataset.action === "size") selectOption(target);
  if (target.dataset.action === "add") addToCart(target.dataset.product, target.dataset.scope);
  if (target.dataset.action === "quantity") {
    const item = state.cart[Number(target.dataset.index)];
    if (item) {
      const product = productById(item.id);
      const delta = Number(target.dataset.delta);
      const variantStock = product ? stockForVariant(product, item.color, item.size) : 0;
      const variantTotal = state.cart.filter((cartItem) => cartItem.id === item.id && cartItem.color === item.color && cartItem.size === item.size).reduce((sum, cartItem) => sum + cartItem.quantity, 0);
      if (delta > 0 && item.quantity >= 10) { showToast("You can add up to 10 of this size and color"); return; }
      if (delta > 0 && variantTotal >= variantStock) { showToast("Out of Stock for this size and color"); return; }
      item.quantity += delta;
      if (item.quantity < 1) state.cart.splice(Number(target.dataset.index), 1);
      persistCart();
      renderCart();
      if (!state.cart.length) closeCart();
    }
  }
  if (target.dataset.action === "remove") {
    state.cart.splice(Number(target.dataset.index), 1);
    persistCart();
    renderCart();
    showToast("Piece removed from your bag");
  }
  if (target.id === "success-shop") closeOrderSuccess();
});

document.getElementById("drawer-scrim").addEventListener("click", closeCart);
document.getElementById("quick-view-backdrop").addEventListener("click", closeQuickView);
document.getElementById("size-guide-backdrop").addEventListener("click", closeSizeGuide);

document.getElementById("search-input").addEventListener("input", (event) => {
  state.query = event.target.value;
  state.filter = "All";
  renderProducts();
});

function clearCartAfterOrder() {
  try { sessionStorage.removeItem("jacoh-checkout-reference"); } catch { /* Cart clearing can continue without session storage. */ }
  state.pendingOrderReference = newCheckoutReference();
  state.cart = [];
  persistCart();
  renderCart();
}

async function handlePaymentReturn(returnState) {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get("order") || "";
  if (!orderId || !["success", "cancelled"].includes(returnState)) return false;
  let result;
  for (let attempt = 0; attempt < 6; attempt++) {
    result = await window.JacohAPI.request("/api/customer/orders/" + encodeURIComponent(orderId) + "/payment");
    if (result.paymentStatus !== "pending") break;
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  showOrderSuccess(result.receipt, returnState);
  return true;
}

async function loadOnlinePaymentOptions() {
  const choices = document.getElementById("online-payment-choices");
  const courierChoices = document.getElementById("logistics-options");
  const codChoice = document.getElementById("cash-on-delivery-choice");
  const status = document.getElementById("checkout-options-message");
  if (!choices || !courierChoices) return false;
  choices.hidden = true;
  courierChoices.innerHTML = "";
  if (codChoice) codChoice.hidden = true;
  if (status) { status.hidden = true; status.textContent = ""; }
  try {
    const options = await window.JacohAPI.request("/api/payments/options");
    const couriers = Array.isArray(options.logisticsOptions) ? options.logisticsOptions : [];
    courierChoices.innerHTML = couriers.map((courier, index) => {
      const fee = Number(courier.shippingFee) || 0;
      const days = Number(courier.estimatedDays) || 0;
      const deliveryCopy = fee === 0 ? "Free shipping" : `Shipping ${formatMoney(fee)}`;
      return `<label class="payment-choice"><input type="radio" name="logistics" value="${escapeHTML(courier.id)}" data-shipping-fee="${fee}" ${index === 0 ? "checked" : ""} /><span class="radio-dot"></span><span><strong>${escapeHTML(courier.name)}</strong><small>${escapeHTML(deliveryCopy + " · Estimated " + days + (days === 1 ? " day" : " days"))}</small></span></label>`;
    }).join("");
    FREE_DELIVERY = Math.max(0, Number(options.freeDeliveryMinimum ?? FREE_DELIVERY));
    DELIVERY_FEE = Math.max(0, Number(couriers[0]?.shippingFee ?? DELIVERY_FEE));
    if (codChoice) codChoice.hidden = options.cashOnDeliveryEnabled !== true;
    const methods = options.enabled && Array.isArray(options.methods) ? options.methods : [];
    const descriptions = {
      gcash: "Continue to GCash checkout",
      paymaya: "Continue to Maya checkout",
      card: "Continue to card checkout",
      qrph: "Pay through QR Ph with a participating bank or e-wallet app"
    };
    const note = options.testMode ? "TEST MODE — use the PayMongo simulator; no money charged. " : "";
    choices.innerHTML = methods.map((method) => {
      const label = options.labels?.[method] || method;
      const description = descriptions[method] || "Continue to secure checkout";
      return `<label class="payment-choice"><input type="radio" name="payment" value="paymongo" data-payment-channel="${escapeHTML(method)}" /><span class="radio-dot"></span><span><strong>${escapeHTML(label)}</strong><small>${escapeHTML(note + description)}</small></span><b>↗</b></label>`;
    }).join("");
    choices.hidden = !choices.querySelector('input[name="payment"]');
    const form = document.getElementById("checkout-form");
    const codInput = codChoice?.querySelector('input[name="payment"]');
    const firstOnline = choices.querySelector('input[name="payment"]');
    if (options.cashOnDeliveryEnabled === true && codInput) codInput.checked = true;
    else if (firstOnline) firstOnline.checked = true;
    const codNote = document.getElementById("cod-penalty-note");
    if (codNote) codNote.hidden = !codInput?.checked;
    const hasPayment = options.cashOnDeliveryEnabled === true || Boolean(firstOnline);
    if (status && !couriers.length) {
      status.textContent = "No couriers are currently available. Please contact the store.";
      status.hidden = false;
    } else if (status && !hasPayment) {
      status.textContent = "No payment methods are currently available. Please contact the store.";
      status.hidden = false;
    }
    const submit = form?.querySelector('[type="submit"]');
    if (submit) submit.disabled = !couriers.length || !hasPayment;
    const shippingFoot = document.getElementById("checkout-shipping-foot");
    if (shippingFoot) shippingFoot.textContent = FREE_DELIVERY > 0
      ? `FREE DELIVERY ON ORDERS OVER ${formatMoney(FREE_DELIVERY)}`
      : "FREE DELIVERY ON ALL ORDERS";
    renderCart();
    return true;
  } catch {
    if (status) { status.textContent = "Checkout options could not be loaded. Please try again."; status.hidden = false; }
    const submit = document.getElementById("checkout-form")?.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    return false;
  }
}

document.getElementById("checkout-form").addEventListener("change", (event) => {
  if (event.target.matches('input[name="logistics"]')) { renderCheckout(); return; }
  if (!event.target.matches('input[name="payment"]')) return;
  const online = event.target.value === "paymongo";
  const codNote = document.getElementById("cod-penalty-note");
  if (codNote) codNote.hidden = online;
});

document.getElementById("checkout-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!event.currentTarget.reportValidity()) return;
  const form = event.currentTarget;
  const button = form.querySelector("[type=submit]");
  const message = document.getElementById("checkout-message");
  message.hidden = true;
  button.disabled = true;
  try {
    const values = new FormData(form);
    const result = await window.JacohAPI.request("/api/orders", { method: "POST", body: JSON.stringify({
      name: `${values.get("firstName")} ${values.get("lastName")}`.trim(), email: values.get("email"), phone: values.get("phone"),
      address: values.get("address"), provinceCode: values.get("provinceCode"), cityCode: values.get("cityCode"), barangayCode: values.get("barangayCode"), postalCode: values.get("postal"), notes: values.get("notes"),
      paymentMethod: values.get("payment") || "cash_on_delivery",
      paymentChannel: form.querySelector('input[name="payment"]:checked')?.dataset.paymentChannel || null,
      logisticsProvider: values.get("logistics") || "", idempotencyKey: state.pendingOrderReference,
      items: state.cart.map((item) => ({ id: item.id, size: item.size, color: item.color, quantity: item.quantity }))
    }) });
    if (!result.receipt?.items?.length) throw new Error("Your order was saved, but its receipt could not be loaded. Retry to retrieve the saved order without placing it again.");
    clearCartAfterOrder();
    if (result.paymentMethod === "paymongo" && result.checkoutUrl) {
      window.location.assign(result.checkoutUrl);
      return;
    }
    showOrderSuccess(result.receipt);
    form.reset();
    const codNote = document.getElementById("cod-penalty-note");
    if (codNote) codNote.hidden = false;
  } catch (error) {
    if (error.status && error.status < 500) {
      state.pendingOrderReference = newCheckoutReference();
      try { sessionStorage.setItem("jacoh-checkout-reference", state.pendingOrderReference); } catch { /* Use the in-memory reference. */ }
    }
    message.textContent = error.message;
    message.hidden = false;
  } finally { button.disabled = false; }
});


document.addEventListener("submit", async (event) => {
  const form = event.target.closest("#customer-inquiry-form");
  if (!form) return;
  event.preventDefault();
  if (!form.reportValidity()) return;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const values = new FormData(form);
    const result = await window.JacohAPI.request("/api/inquiries", { method: "POST", body: JSON.stringify({ name: values.get("name"), email: values.get("email"), subject: values.get("subject"), message: values.get("message"), productId: values.get("productId") || undefined }) });
    await loadCustomerInquiryPage(`Sent to ${result.assignedStaffName || "JACOH Support"}. Replies will appear in your inbox.`);
  } catch (error) {
    const notice = document.querySelector(".customer-inquiry-notice");
    if (notice) notice.textContent = error.message;
    button.disabled = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!document.getElementById("size-guide-modal").hidden) { closeSizeGuide(); return; }
    closeCart();
    closeQuickView();
    closeCheckout();
    if (!document.getElementById("order-success").hidden) closeOrderSuccess();
  }
});

if (window.location.pathname.replace(/\/+$/, "") === "/customer-inquiries") loadCustomerInquiryPage();
else {
  renderProducts();
  renderCart();
  const resumeCheckout = new URLSearchParams(window.location.search).get("checkout") === "1";
  loadOnlinePaymentOptions();
  Promise.all([loadCatalog(), state.sessionPromise]).then(async () => {
    if (state.catalogReady) { pruneCart(); renderCart(); }
    const paymentReturn = new URLSearchParams(window.location.search).get("payment");
    if (paymentReturn && await handlePaymentReturn(paymentReturn)) return;
    if (!resumeCheckout) return;
    window.history.replaceState(null, "", "/");
    if (state.cart.length && state.catalogReady) openCheckout();
  }).catch((error) => showToast(error.message || "Could not load your order status."));
}
