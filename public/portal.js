(() => {
  const root = document.getElementById("portal-root");
  const titles = { "/sign-in": "Account access — JACOH Apparel", "/sign-up": "Create account — JACOH Apparel", "/forgot-password": "Reset customer password — JACOH Apparel", "/reset-password": "Choose a new password — JACOH Apparel", "/seller": "Staff Portal — JACOH Apparel", "/staff": "Staff Portal — JACOH Apparel", "/owner": "Admin Portal — JACOH Apparel" };
  const api = window.JacohAPI;
  let dashboardData = null;
  let olapData = null;
  let olapCubeMeta = null;
  let olapCubeData = null;
  let olapCubeSequence = 0;
  let olapCubeState = {
    scope: "all", from: "", to: "", rows: "time", columns: "paymentMethod", measure: "orderValue",
    slice: null, dice: {}, breakdown: "product", timeLevel: "year", rowLevel: "year",
    columnLevel: "paymentMethod", breakdownLevel: "category", drill: [], rowPage: 1, columnPage: 1
  };
  let transactionScope = null;
  try {
    const saved = localStorage.getItem("jacoh-transaction-scope");
    if (saved === "live" || saved === "demo") transactionScope = saved;
  } catch { /* Keep the server default when local storage is unavailable. */ }
  let dashboardSequence = 0;
  let dashboardRequests = 0;
  let workspaceNavigationSequence = 0;
  let olapSequence = 0;
  function dashboardPath() {
    return "/api/dashboard" + (transactionScope ? "?transactions=" + encodeURIComponent(transactionScope) : "");
  }
  function scopeLabel(data) {
    return data.transactionScope === "demo" ? "Demo transactions" : "Live and cash on delivery";
  }
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 }).format(Number(value) || 0).replace("PHP", "₱").replace(/\s/g, "");
  const date = (value) => value ? new Intl.DateTimeFormat("en-PH", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value)) : "—";
  const dateTime = (value) => value ? new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(new Date(value)) : "—";
  const logo = () => `<a class="workspace-logo" href="/" aria-label="JACOH Apparel home"><span class="wordmark-icon" aria-hidden="true">J<span>A</span></span><span class="wordmark-copy"><strong>JACOH</strong><small>OPERATIONS</small></span></a>`;
  function notify(message, id = "portal-message") {
    const node = document.getElementById(id) || document.getElementById("workspace-message");
    if (!node) return;
    node.textContent = message; node.classList.add("visible");
    clearTimeout(notify.timer); notify.timer = setTimeout(() => node.classList.remove("visible"), 5200);
  }

  const workspaceTargets = {
    overview: [".metric-grid"],
    products: ["#product-catalog"],
    inventory: ["#products", "#inventory", "#archived-products"],
    sales: ["#sales"],
    profile: ["#profile"],
    "store-settings": ["#store-settings"],
    orders: ["#orders"],
    customers: ["#customers"],
    staff: ["#team", "#staff"],
    "stock-records": ["#stock-records"],
    inquiries: ["#inquiries"],
    activity: ["#activity"],
    reports: ["#reports", ".quick-panel"],
    analytics: ["#analytics"],
  };
  const workspaceDescriptions = {
    inventory: "Review stock on hand and receive inventory.",
    orders: "Review customer orders and update their fulfillment status.",
    customers: "Review customer history from completed store activity.",
    staff: "Manage Staff accounts and workspace access.",
    products: "Review product listings.",
    sales: "Sales workflow.",
    profile: "Your account details.",
    "store-settings": "Store configuration.",
    "stock-records": "Review inventory receipts and order stock movements.",
    inquiries: "Review customer messages and save a response.",
    activity: "Review the Owner audit trail.",
    reports: "Review confirmed online and cash-on-delivery order value and product performance.",
    analytics: "Explore current transaction totals by date, product, category and seller. The selected Live or Demo view applies.",
  };
  function imageDropField(value) {
    return `<div class="image-drop" data-image-drop><span class="image-drop-label">PRODUCT IMAGE</span>
      <label class="image-drop-zone" data-image-zone><input type="file" accept="image/jpeg,image/png,image/webp" data-image-file /><img src="${esc(value)}" alt="Product image preview" data-image-preview />
        <p><strong>Drag &amp; drop a photo here</strong><br />or click to choose a file<small>JPG, PNG or WebP · resized automatically</small></p></label>
      <input type="hidden" name="image" value="${esc(value)}" /><div class="image-drop-status" data-image-status role="status"></div></div>`;
  }
  async function shrinkImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPG, PNG or WebP image.");
    if (file.size > 15 * 1024 * 1024) throw new Error("That image is over 15 MB. Choose a smaller photo.");
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (file.type !== "image/png") { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = file.type === "image/png" ? "image/png" : "image/webp";
    let blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));
    if (!blob || blob.type !== type) blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size > 1900000) throw new Error("That image is still too large after resizing. Try a smaller photo.");
    return blob;
  }
  async function uploadProductImage(zone, file) {
    const box = zone.closest("[data-image-drop]"); const status = box.querySelector("[data-image-status]");
    const submit = box.closest("form")?.querySelector("[type=submit]");
    status.className = "image-drop-status"; status.textContent = "Uploading…"; if (submit) submit.disabled = true;
    try {
      const blob = await shrinkImage(file);
      const result = await api.request("/api/uploads/product-image", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      box.querySelector("input[name=image]").value = result.path;
      box.querySelector("[data-image-preview]").src = result.path;
      status.textContent = "Image uploaded. Save the product to use it.";
    } catch (error) { status.className = "image-drop-status error"; status.textContent = error.message || "Upload failed."; }
    finally { if (submit) submit.disabled = false; }
  }
  document.addEventListener("dragover", (event) => { const zone = event.target.closest?.("[data-image-zone]"); if (zone) { event.preventDefault(); zone.classList.add("over"); } });
  document.addEventListener("dragleave", (event) => { event.target.closest?.("[data-image-zone]")?.classList.remove("over"); });
  document.addEventListener("drop", (event) => {
    const zone = event.target.closest?.("[data-image-zone]"); if (!zone) return;
    event.preventDefault(); zone.classList.remove("over");
    const file = event.dataTransfer?.files?.[0]; if (file) uploadProductImage(zone, file);
  });
  document.addEventListener("change", (event) => {
    const input = event.target; if (!input.matches?.("[data-image-file]")) return;
    const file = input.files?.[0]; if (file) uploadProductImage(input.closest("[data-image-zone]"), file);
    input.value = "";
  });

  function formField(name, label, options = {}) {
    const { type = "text", value = "", placeholder = "", required = true, min, max, step, minlength, maxlength, autocomplete } = options;
    const attrs = [`type="${esc(type)}"`, `name="${esc(name)}"`, `value="${esc(value)}"`, `placeholder="${esc(placeholder)}"`];
    if (required) attrs.push("required");
    if (min !== undefined) attrs.push(`min="${esc(min)}"`);
    if (max !== undefined) attrs.push(`max="${esc(max)}"`);
    if (step !== undefined) attrs.push(`step="${esc(step)}"`);
    if (minlength !== undefined) attrs.push(`minlength="${esc(minlength)}"`);
    if (maxlength !== undefined) attrs.push(`maxlength="${esc(maxlength)}"`);
    if (autocomplete) attrs.push(`autocomplete="${esc(autocomplete)}"`);
    return `<label class="workspace-form-field"><span>${esc(label)}</span><input ${attrs.join(" ")} /></label>`;
  }
  function textareaField(name, label, value = "", placeholder = "", required = true, maxlength = 4000, minlength = 0) {
    return `<label class="workspace-form-field workspace-form-field-wide"><span>${esc(label)}</span><textarea name="${esc(name)}" placeholder="${esc(placeholder)}" maxlength="${esc(maxlength)}" ${minlength ? `minlength="${esc(minlength)}"` : ""} ${required ? "required" : ""}>${esc(value)}</textarea></label>`;
  }
  function selectField(name, label, options, selected = "", required = true) {
    const items = options.map((item) => `<option value="${esc(item.value)}" ${String(item.value) === String(selected) ? "selected" : ""}>${esc(item.label)}</option>`).join("");
    return `<label class="workspace-form-field"><span>${esc(label)}</span><select name="${esc(name)}" ${required ? "required" : ""}>${items}</select></label>`;
  }
  function openWorkspaceForm(panelId, formType, title, description, fields, submitLabel = "SAVE") {
    const slot = root.querySelector("#workspace-form-slot");
    if (!slot) return;
    selectWorkspacePanel(panelId, true);
    slot.hidden = false;
    slot.dataset.panel = panelId;
    slot.innerHTML = `<section class="workspace-form-card"><div class="workspace-form-heading"><div><div class="eyebrow">JACOH / WORKSPACE FORM</div><h2>${esc(title)}</h2><p>${esc(description)}</p></div><button type="button" class="workspace-form-cancel" data-action="close-form" aria-label="Close form">CLOSE ×</button></div><form data-workspace-form="${esc(formType)}"><div class="workspace-form-grid">${fields}</div><div class="workspace-form-actions"><button type="button" class="workspace-form-cancel" data-action="close-form">CANCEL</button><button type="submit" class="workspace-primary">${esc(submitLabel)} <span>↗</span></button></div></form></section>`;
    slot.querySelector("input,select,textarea")?.focus({ preventScroll: true });
  }
  function closeWorkspaceForm() {
    const slot = root.querySelector("#workspace-form-slot");
    if (slot) { slot.hidden = true; slot.innerHTML = ""; delete slot.dataset.panel; }
  }
  function openStockForm(productId = "") {
    const products = dashboardData?.products || [];
    const choices = products.flatMap(product => product.variants.map(variant => ({
      value: variant.id, productId: product.id,
      label: product.name + " · " + variant.color + " / " + variant.size + " · " + variant.sku + " · " + variant.stock + " on hand"
    })));
    const selected = choices.find(choice => choice.productId === productId)?.value || choices[0]?.value || "";
    const fields = choices.length
      ? selectField("variantId", "PRODUCT / VARIANT", choices, selected) +
        formField("quantity", "QUANTITY TO RECEIVE", { type: "number", min: 1, max: 100000, step: 1, value: "1" }) +
        formField("reference", "REFERENCE / SUPPLIER (OPTIONAL)", { required: false, maxlength: 64, placeholder: "Supplier delivery" })
      : '<p class="workspace-form-empty">Add an active product with variants on the Product page first.</p>';
    openWorkspaceForm("stock-records", "stock", "RECEIVE STOCK", "Select the exact size and color receiving stock. Existing stock records are retained.", fields, "SAVE RECEIPT");
    if (!choices.length) root.querySelector('[data-workspace-form] [type="submit"]').disabled = true;
  }
  function openProductForm(productId = "") {
    const item = productId ? [...dashboardData.products, ...(dashboardData.archivedProducts || [])].find(product => product.id === productId) : null;
    if (productId && !item) return notify("That product could not be found.");
    const options = dashboardData.productOptions;
    const defaults = options.defaults;
    const variants = item ? item.variants.map(variant => ({ ...variant, hex: item.colors.find(color => color.name === variant.color)?.hex || defaults.variant.hex })) : [defaults.variant];
    const fields = formField("name", "PRODUCT NAME", { value: item?.name || "", maxlength: 160 }) +
      selectField("category", "CATEGORY", dashboardData.productCategories.map(value => ({ value, label: value })), item?.category || defaults.category) +
      formField("price", "PRICE (₱)", { type: "number", min: 0, max: 10000000, step: 1, value: item?.price ?? "" }) +
      formField("costPrice", "COST PRICE (₱)", { type: "number", min: 0, max: 10000000, step: "0.01", value: item?.costPrice ?? "" }) +
      selectField("status", "STATUS", options.statuses.map(value => ({ value, label: value })), item?.status || defaults.status) +
      imageDropField(item?.image || defaults.image) +
      textareaField("description", "DESCRIPTION", item?.description || "", "Product description", false) +
      '<div class="product-variants-editor"><div class="panel-heading"><h3>VARIANTS</h3><button class="table-action" type="button" data-add-product-variant>ADD VARIANT ↗</button></div><p>Each color and size needs its own SKU and stock quantity. Keep existing color/size combinations to preserve order history.</p><div data-product-variant-list>' +
      variants.map(value => variantEditorRow(value, defaults.variant)).join("") +
      '</div><p>TOTAL STOCK: <strong data-product-total-stock></strong></p></div>';
    openWorkspaceForm("products", item ? "product-edit" : "product-create", item ? "EDIT PRODUCT" : "ADD PRODUCT", "Manage product details, Active/Inactive status, and stock by color and size.", fields, "SAVE PRODUCT");
    const form = root.querySelector("[data-workspace-form]");
    if (item && form) { form.dataset.recordId = item.id; form.dataset.updatedAt = item.updatedAt; }
    updateProductStockTotal();
  }
  function openPasswordForm() {
    const fields = `${formField("currentPassword", "CURRENT PASSWORD", { type: "password", autocomplete: "current-password", maxlength: 72 })}${formField("newPassword", "NEW PASSWORD (AT LEAST 8 CHARACTERS)", { type: "password", autocomplete: "new-password", minlength: 8, maxlength: 72 })}${formField("confirmPassword", "CONFIRM NEW PASSWORD", { type: "password", autocomplete: "new-password", minlength: 8, maxlength: 72 })}`;
    openWorkspaceForm(root.dataset.activeWorkspacePanel || "overview", "password", "CHANGE PASSWORD", "After saving, you will be signed out and can sign in with the new password.", fields, "UPDATE PASSWORD");
  }
  function openInviteForm() {
    const fields = `${formField("name", "STAFF FULL NAME", { maxlength: 120, autocomplete: "name" })}${formField("email", "STAFF EMAIL", { type: "email", maxlength: 254, autocomplete: "email", placeholder: "staff@example.com" })}`;
    openWorkspaceForm("staff", "invite", "CREATE STAFF", "A one-time password will be shown here after the new Staff account is created.", fields, "CREATE STAFF");
  }
  function openInquiryForm(inquiryId = "") {
    const item = inquiryId ? dashboardData?.inquiries.find((row) => String(row.id) === String(inquiryId)) : null;
    if (inquiryId && !item) return notify("That inquiry could not be found.");
    if (item) {
      const statuses = ["open", "processing", "resolved"].map((value) => ({ value, label: value.toUpperCase() }));
      openWorkspaceForm("inquiries", "inquiry-reply", `REPLY TO ${item.name}`, "Save a response and choose the inquiry status. Email delivery is not configured.", `${textareaField("response", "RESPONSE", item.response || "", "Write a response to keep with this inquiry.", false)}${selectField("status", "STATUS", statuses, item.status)}`, "SAVE RESPONSE");
      root.querySelector("[data-workspace-form]").dataset.recordId = item.id;
      return;
    }
    const productOptions = [{ value: "", label: "General / unassigned" }, ...(dashboardData?.products || []).map((product) => ({ value: product.id, label: product.name }))];
    const fields = `${formField("name", "CUSTOMER NAME", { maxlength: 120 })}${formField("email", "CUSTOMER EMAIL", { type: "email", maxlength: 254 })}${selectField("productId", "RELATED PRODUCT (OPTIONAL)", productOptions, "", false)}${formField("subject", "SUBJECT", { maxlength: 180 })}${textareaField("message", "MESSAGE", "", "Inquiry details")}`;
    openWorkspaceForm("inquiries", "inquiry-create", "NEW INQUIRY", "Save an inquiry record in this workspace. Email delivery is not configured.", fields, "SAVE INQUIRY");
  }
  function openCustomerSuspension(accountId) {
    const item = dashboardData?.customerAccounts?.find((row) => String(row.id) === String(accountId));
    if (!item) return notify("That customer account could not be found.");
    const remainingDays = item.suspensionUntil ? Math.ceil((new Date(item.suspensionUntil).getTime() - Date.now()) / 86400000) : 7;
    const durationDays = Number.isInteger(remainingDays) && remainingDays >= 1 && remainingDays <= 3650 ? remainingDays : 7;
    const durationType = item.suspensionStatus === "permanent" ? "permanent" : "temporary";
    const fields = `${selectField("suspensionType", "ACCESS RESTRICTION", [{ value: "temporary", label: "Temporary suspension" }, { value: "permanent", label: "Permanent until Owner re-enables" }], durationType)}<label class="workspace-form-field" data-suspension-duration><span>TEMPORARY DURATION (DAYS)</span><input type="number" name="durationDays" min="1" max="3650" step="1" value="${durationDays}" required /></label>${textareaField("reason", "REPORTED VIOLATION / REASON", item.suspensionReason || "", "Record the reported violation and reason for restricting this account.", true, 500, 5)}`;
    openWorkspaceForm("customers", "customer-suspension", "RESTRICT CUSTOMER ACCESS", "A suspension revokes active sessions. Temporary access returns after the selected UTC duration; permanent access remains disabled until re-enabled here.", fields, "APPLY SUSPENSION");
    const form = root.querySelector('[data-workspace-form="customer-suspension"]');
    if (form) {
      form.dataset.recordId = String(item.id);
      const durationField = form.querySelector("[data-suspension-duration]");
      const isPermanent = form.elements.suspensionType.value === "permanent";
      durationField.hidden = isPermanent;
      durationField.querySelector("input").required = !isPermanent;
    }
  }
  function showOneTimeCredentials(result, title = "STAFF ACCOUNT CREATED") {
    const slot = root.querySelector("#workspace-form-slot");
    if (!slot) return;
    slot.hidden = false;
    slot.dataset.panel = root.dataset.activeWorkspacePanel || "staff";
    slot.innerHTML = `<section class="workspace-result-card"><div><div class="eyebrow">ONE-TIME ACCOUNT DETAILS</div><h2>${esc(title)}</h2><p>Save this password securely now. It will not be shown again after leaving this screen.</p><dl><div><dt>EMAIL</dt><dd>${esc(result.email)}</dd></div><div><dt>TEMPORARY PASSWORD</dt><dd><code>${esc(result.temporaryPassword)}</code></dd></div></dl><div class="workspace-form-actions"><button type="button" class="workspace-form-cancel" data-action="close-form">DISMISS</button><button type="button" class="workspace-primary" data-action="copy-credentials" data-email="${esc(result.email)}" data-password="${esc(result.temporaryPassword)}">COPY DETAILS ↗</button></div></div></section>`;
  }
  function csvCell(value) {
    let text = String(value ?? "");
    if (typeof value !== "number" && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function reportDate(value, withTime = false) {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value ?? "");
    const iso = parsed.toISOString();
    return withTime ? iso.slice(0, 19).replace("T", " ") : iso.slice(0, 10);
  }
  function downloadReport() {
    if (!dashboardData) return notify("Report data is not ready yet.");
    const data = dashboardData;
    const rows = [
      ["JACOH OPERATIONS REPORT"], ["Generated", new Date().toISOString()], ["Scope", data.user.accountType === "owner" ? "Owner / store-wide" : `Staff / ${data.user.name}`], ["Transactions", scopeLabel(data)],
      [], ["SUMMARY"], ["Metric", "Value"], [data.transactionScope === "demo" ? "Demo order value (PHP, no real payment)" : "Confirmed online / COD order value (PHP)", data.metrics.grossSales], ["Orders", data.metrics.orders], ["Customers", data.metrics.customers], ["Open inquiries", data.metrics.inquiries],
      [], ["DAILY ORDER VALUE - LAST 30 DAYS"], ["Date", "Order value (PHP)"], ...data.dailyRevenue.map((item) => [reportDate(item.day), item.revenue]),
      [], ["TOP PRODUCTS"], ["Product", "Units ordered"], ...data.topProducts.map((item) => [item.name, item.unitsOrdered]),
      [], ["RECENT ORDERS"], ["Order ID", "Items", "Total due (PHP)", "Status", "Created"], ...data.orders.map((item) => [item.id, item.items, item.total, item.status, reportDate(item.created_at, true)])
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `jacoh-${data.user.accountType}-${data.transactionScope}-report-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("Your account-scoped CSV report has been downloaded.");
  }
  function renderOlap(data) {
    const panel = root.querySelector("#analytics");
    if (!panel) return;
    const labels = { day: "Day", month: "Month", category: "Category", product: "Product", seller: "Staff", status: "Order status" };
    panel.querySelector("[data-olap-group-heading]").textContent = labels[data.groupBy] || "Group";
    panel.querySelector("[data-olap-metrics]").innerHTML = `${statCard("ACTIVE ORDERS", data.totals.activeOrders, "Non-cancelled", "↗")}${statCard("CANCELLED", data.totals.cancelledOrders, "In selected period", "×")}${statCard("UNITS", data.totals.units, "Non-cancelled order lines", "▤")}${statCard("GROSS ITEM VALUE", money(data.totals.grossItemValue), "Excludes delivery / cancellations", "₱")}`;
    const rows = data.rows.length ? data.rows.map((item) => `<tr data-olap-row><td data-label="${esc(labels[data.groupBy] || "GROUP")}"><strong>${esc(item.groupLabel)}</strong></td><td data-label="ORDERS">${Number(item.activeOrders)}</td><td data-label="CANCELLED">${Number(item.cancelledOrders)}</td><td data-label="UNITS">${Number(item.units)}</td><td data-label="GROSS ITEM VALUE"><strong>${money(item.grossItemValue)}</strong></td></tr>`).join("") : `<tr><td colspan="5" class="empty-table">No saved order lines fall within this date range.</td></tr>`;
    panel.querySelector("[data-olap-rows]").innerHTML = rows;
    const refreshed = data.live ? `Live transaction data updated ${dateTime(data.generatedAt)}.` : data.lastRefresh ? `Last refreshed ${dateTime(data.lastRefresh.refreshedAt)} · ${Number(data.lastRefresh.factRowCount).toLocaleString()} order lines in the mart.` : "No previous refresh is recorded.";
    panel.querySelector("[data-olap-refresh-status]").textContent = `${refreshed} ${data.measureNote}`;
    panel.querySelector('[data-action="download-olap-report"]').disabled = !data.rows.length;
  }
  function cubeDimension(id) { return olapCubeMeta?.dimensions?.find((item) => item.id === id) || null; }
  function cubeLevelLabel(dimensionId, levelId) {
    return cubeDimension(dimensionId)?.levels?.find((item) => item.id === levelId)?.label || "All";
  }
  function cubeValue(value) {
    if (olapCubeMeta?.measures?.[olapCubeState.measure]?.format === "currency") {
      return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 }).format(Number(value) || 0).replace("PHP", "₱").replace(/\s/g, "");
    }
    return Number(value || 0).toLocaleString("en-PH", { maximumFractionDigits: 2 });
  }
  function cubeOptionsMarkup(options, selected) {
    return options.map((item) => '<option value="' + esc(item.value) + '"' + (String(item.value) === String(selected) ? " selected" : "") + ">" + esc(item.label) + "</option>").join("");
  }
  function fillCubeSelect(select, options, selected) {
    if (!select) return;
    select.innerHTML = cubeOptionsMarkup(options, selected);
    if (selected != null) select.value = selected;
  }
  function renderCubeMeta(meta) {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    if (!form) return;
    const dims = meta.dimensions || [];
    const dimensionOptions = dims.map((item) => ({ value: item.id, label: item.label }));
    const rowOptions = [{ value: "none", label: "None" }, ...dimensionOptions];
    const columnOptions = [{ value: "none", label: "None" }, ...dimensionOptions];
    if (!["none", ...dims.map((item) => item.id)].includes(olapCubeState.rows)) olapCubeState.rows = "time";
    if (!["none", ...dims.map((item) => item.id)].includes(olapCubeState.columns)) olapCubeState.columns = "paymentMethod";
    fillCubeSelect(form.elements.namedItem("cubeRows"), rowOptions, olapCubeState.rows);
    fillCubeSelect(form.elements.namedItem("cubeColumns"), columnOptions, olapCubeState.columns);
    fillCubeSelect(form.elements.namedItem("cubeMeasure"), Object.entries(meta.measures || {}).map(([value, item]) => ({ value, label: item.label })), olapCubeState.measure);
    fillCubeSelect(form.elements.namedItem("cubeBreakdown"), dimensionOptions, olapCubeState.breakdown);
    fillCubeSelect(form.elements.namedItem("cubeTimeLevel"), (cubeDimension("time")?.levels || []).map((item) => ({ value: item.id, label: item.label })), olapCubeState.timeLevel);
    fillCubeSelect(form.elements.namedItem("cubeScope"), [
      { value: "all", label: "All eligible orders" }, { value: "live", label: "Live orders" }, { value: "demo", label: "Demo orders" }
    ], olapCubeState.scope);
    if (!olapCubeState.from && meta.range?.earliest) olapCubeState.from = meta.range.earliest;
    if (!olapCubeState.to && meta.range?.latest) olapCubeState.to = meta.range.latest;
    if (meta.range?.earliest && olapCubeState.from && olapCubeState.from < meta.range.earliest) olapCubeState.from = meta.range.earliest;
    if (meta.range?.latest && olapCubeState.to && olapCubeState.to > meta.range.latest) olapCubeState.to = meta.range.latest;
    form.elements.namedItem("from").value = olapCubeState.from || "";
    form.elements.namedItem("to").value = olapCubeState.to || "";

    const sliceDimension = form.elements.namedItem("sliceDimension");
    fillCubeSelect(sliceDimension, [{ value: "", label: "No slice" }, ...dimensionOptions], olapCubeState.slice?.dimension || "");
    const sliceLevel = form.elements.namedItem("sliceLevel");
    const sliceLevels = cubeDimension(sliceDimension.value)?.levels || [];
    const selectedSliceLevel = olapCubeState.slice?.level || sliceLevels[0]?.id || "";
    fillCubeSelect(sliceLevel, sliceLevels.map((item) => ({ value: item.id, label: item.label })), selectedSliceLevel);
    olapCubeState.slice = olapCubeState.slice && sliceDimension.value
      ? { ...olapCubeState.slice, dimension: sliceDimension.value, level: sliceLevel.value }
      : null;
    const diceRoot = panel.querySelector("[data-cube-dice]");
    if (diceRoot) diceRoot.innerHTML = dims.map((dimension) => {
      const values = meta.diceOptions?.[dimension.id] || [];
      const selected = olapCubeState.dice[dimension.id] || [];
      const levelLabel = cubeLevelLabel(dimension.id, dimension.filterLevel);
      return '<div class="cube-dice-item"><label><span>' + esc(dimension.label) + " · " + esc(levelLabel) +
        ' <small data-cube-dice-count="' + esc(dimension.id) + '">' + selected.length + "</small></span><select multiple size=\"3\" data-cube-dice-dimension=\"" + esc(dimension.id) + "\">" +
        values.map((item) => '<option value="' + esc(item.key) + '"' + (selected.includes(item.key) ? " selected" : "") + ">" + esc(item.label) + "</option>").join("") +
        "</select></label><button type=\"button\" class=\"table-action\" data-cube-action=\"select-all\" data-dimension=\"" + esc(dimension.id) + '">SELECT ALL</button></div>';
    }).join("");
    const years = meta.yearCounts || [];
    const yearsTable = panel.querySelector("[data-cube-years]");
    if (yearsTable) yearsTable.innerHTML = years.length
      ? years.map((item) => '<span class="cube-year-stat"><strong>' + esc(item.year) + "</strong><small>" + Number(item.transactions).toLocaleString("en-PH") + " transactions · " + cubeValue(item.orderValue) + "</small></span>").join("")
      : '<span class="cube-year-stat">No facts in this sub-cube.</span>';
    const unavailable = panel.querySelector("[data-cube-unavailable]");
    if (unavailable) unavailable.innerHTML = (meta.unavailable || []).map((item) =>
      "<li><strong>" + esc(item.label) + ":</strong> " + esc(item.reason) + "</li>").join("");
    panel.querySelector("[data-cube-range]").textContent = meta.range?.earliest && meta.range?.latest
      ? "Data dates: " + meta.range.earliest + " to " + meta.range.latest + ". " + years.length + " year groups found."
      : "No facts in this sub-cube.";
    renderCubeBreadcrumbs();
    updateCubeDiceCount();
    if (olapCubeState.slice) void loadCubeSliceOptions();
  }
  function renderCubeBreadcrumbs() {
    const panel = root.querySelector("#analytics");
    const container = panel?.querySelector("[data-cube-breadcrumbs]");
    if (!container) return;
    container.innerHTML = ["rows", "columns"].map((axis) => {
      const dimensionId = olapCubeState[axis];
      const dimension = cubeDimension(dimensionId);
      const path = olapCubeState.drill.filter((item) => item.axis === axis);
      if (!dimension) return '<div class="cube-breadcrumb"><span>DRILL-DOWN / ' + (axis === "rows" ? "ROWS" : "COLUMNS") + '</span><strong>All</strong></div>';
      const crumbs = ['<strong>All ' + esc(dimension.label) + "</strong>", ...path.map((item) => "<span>›</span><strong>" + esc(item.label) + "</strong>")].join("");
      return '<div class="cube-breadcrumb"><span>DRILL-DOWN / ' + (axis === "rows" ? "ROWS" : "COLUMNS") + "</span>" + crumbs +
        (path.length ? '<button type="button" class="table-action" data-cube-action="roll-up" data-axis="' + axis + '">ROLL-UP</button>' : "") + "</div>";
    }).join("");
  }
  function updateCubeDiceCount() {
    const panel = root.querySelector("#analytics");
    if (!panel) return;
    let count = 0;
    panel.querySelectorAll("[data-cube-dice-dimension]").forEach((select) => {
      const selectedCount = [...select.selectedOptions].length;
      count += selectedCount;
      const badge = panel.querySelector('[data-cube-dice-count="' + CSS.escape(select.dataset.cubeDiceDimension) + '"]');
      if (badge) badge.textContent = selectedCount;
    });
    const badge = panel.querySelector("[data-cube-filter-count]");
    if (badge) badge.textContent = String(count);
  }
  function syncCubeControlsFromState() {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    if (!form) return;
    const set = (name, value) => { const field = form.elements.namedItem(name); if (field && value != null) field.value = value; };
    set("cubeRows", olapCubeState.rows);
    set("cubeColumns", olapCubeState.columns);
    set("cubeScope", olapCubeState.scope);
    renderCubeBreadcrumbs();
  }
  function readCubeControls() {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    if (!form) return;
    const value = (name) => form.elements.namedItem(name)?.value || "";
    olapCubeState.scope = value("cubeScope") || "all";
    olapCubeState.from = value("from");
    olapCubeState.to = value("to");
    olapCubeState.rows = value("cubeRows") || "time";
    olapCubeState.columns = value("cubeColumns") || "none";
    olapCubeState.measure = value("cubeMeasure") || "orderValue";
    olapCubeState.breakdown = value("cubeBreakdown") || "product";
    olapCubeState.timeLevel = value("cubeTimeLevel") || "year";
    olapCubeState.breakdownLevel = cubeDimension(olapCubeState.breakdown)?.levels?.[0]?.id || "";
    const sliceDimension = value("sliceDimension");
    olapCubeState.slice = sliceDimension && value("sliceValue")
      ? { dimension: sliceDimension, level: value("sliceLevel"), value: value("sliceValue") }
      : null;
    olapCubeState.dice = Object.fromEntries([...panel.querySelectorAll("[data-cube-dice-dimension]")]
      .map((select) => [select.dataset.cubeDiceDimension, [...select.selectedOptions].map((option) => option.value)])
      .filter(([, selected]) => selected.length));
    olapCubeState.rowPage = Math.max(1, olapCubeState.rowPage || 1);
    olapCubeState.columnPage = Math.max(1, olapCubeState.columnPage || 1);
    updateCubeDiceCount();
  }
  async function loadCubeSliceOptions() {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    const dimensionId = form?.elements.namedItem("sliceDimension")?.value;
    const levelId = form?.elements.namedItem("sliceLevel")?.value;
    const valueSelect = form?.elements.namedItem("sliceValue");
    if (!dimensionId || !levelId || !valueSelect) {
      if (valueSelect) valueSelect.innerHTML = '<option value="">Choose a slice value</option>';
      return;
    }
    const params = new URLSearchParams({ mode: "options", scope: olapCubeState.scope, dimension: dimensionId, level: levelId });
    try {
      const result = await api.request("/api/olap/cube?" + params.toString());
      if (panel !== root.querySelector("#analytics") || form.elements.namedItem("sliceDimension").value !== dimensionId) return;
      const selected = olapCubeState.slice?.dimension === dimensionId && olapCubeState.slice?.level === levelId ? olapCubeState.slice.value : "";
      valueSelect.innerHTML = '<option value="">Choose a slice value</option>' + result.options.map((item) =>
        '<option value="' + esc(item.key) + '"' + (item.key === selected ? " selected" : "") + ">" + esc(item.label) + "</option>").join("");
    } catch (error) {
      valueSelect.innerHTML = '<option value="">Values unavailable</option>';
      panel.querySelector("[data-cube-status]").textContent = error.message;
    }
  }
  async function loadOlapCubeMeta() {
    const panel = root.querySelector("#analytics");
    if (!panel || root.dataset.workspaceRole !== "owner") return;
    const version = ++olapCubeSequence;
    const status = panel.querySelector("[data-cube-status]");
    status.textContent = "Loading database dimensions and date range…";
    try {
      const params = new URLSearchParams({ mode: "meta", scope: olapCubeState.scope });
      const meta = await api.request("/api/olap/cube?" + params.toString());
      if (version !== olapCubeSequence || panel !== root.querySelector("#analytics")) return;
      olapCubeMeta = meta;
      if (meta.range?.earliest && (!olapCubeState.from || olapCubeState.from < meta.range.earliest || olapCubeState.from > meta.range.latest)) olapCubeState.from = meta.range.earliest;
      if (meta.range?.latest && (!olapCubeState.to || olapCubeState.to > meta.range.latest || olapCubeState.to < meta.range.earliest)) olapCubeState.to = meta.range.latest;
      renderCubeMeta(meta);
      if (meta.range?.earliest && meta.range?.latest) await loadOlapCube();
      else renderCube({ empty: true, message: "No facts in this sub-cube.", totals: {}, rows: [], columns: [], cells: [], charts: { trend: [], breakdown: [], heatmap: { rows: [], columns: [], cells: [] } } });
    } catch (error) {
      root.dataset.olapCubeInitialized = "false";
      status.textContent = error.message;
    }
  }
  function cubeDrillPath() {
    return olapCubeState.drill.map((item) => ({ axis: item.axis, dimension: item.dimension, level: item.level, value: item.value }));
  }
  async function loadOlapCube(refresh = false) {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    if (!panel || !form || root.dataset.workspaceRole !== "owner") return;
    readCubeControls();
    const version = ++olapCubeSequence;
    const status = panel.querySelector("[data-cube-status]");
    const button = panel.querySelector('[data-cube-action="run"]');
    if (button) button.disabled = true;
    status.textContent = refresh ? "Refreshing the current database cube…" : "Building the pivot from current database rows…";
    const level = {
      rows: olapCubeState.rowLevel, columns: olapCubeState.columnLevel, time: olapCubeState.timeLevel,
      breakdown: olapCubeState.breakdownLevel, drill: cubeDrillPath()
    };
    const params = new URLSearchParams({
      rows: olapCubeState.rows, columns: olapCubeState.columns, measure: olapCubeState.measure,
      breakdown: olapCubeState.breakdown, scope: olapCubeState.scope,
      from: olapCubeState.from, to: olapCubeState.to, level: JSON.stringify(level),
      slice: JSON.stringify(olapCubeState.slice), dice: JSON.stringify(olapCubeState.dice),
      rowPage: String(olapCubeState.rowPage), columnPage: String(olapCubeState.columnPage)
    });
    if (refresh) params.set("_", String(Date.now()));
    try {
      const data = await api.request("/api/olap/cube?" + params.toString());
      if (version !== olapCubeSequence || panel !== root.querySelector("#analytics")) return;
      olapCubeData = data;
      renderCube(data);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }
  function renderCubeChart(points, kind) {
    if (!points?.length) return '<p class="cube-chart-empty">No facts in this sub-cube.</p>';
    const max = Math.max(1, ...points.map((item) => Math.abs(Number(item.value) || 0)));
    return '<div class="cube-chart-bars">' + points.map((item) => {
      const width = Math.max(1, Math.min(100, Math.abs(Number(item.value) || 0) / max * 100));
      const action = kind === "trend" ? "drill-time" : "drill-breakdown";
      return '<button type="button" class="cube-chart-bar" data-cube-action="' + action + '" data-key="' + esc(item.key) + '" data-label="' + esc(item.label) + '" title="' + esc(item.label) + " · " + esc(cubeValue(item.value)) + '">' +
        '<span class="cube-chart-label">' + esc(item.label) + '</span><span class="cube-chart-track"><i style="width:' + width + '%"></i></span><strong>' + esc(cubeValue(item.value)) + "</strong></button>";
    }).join("") + "</div>";
  }
  function renderCubeHeatmap(heatmap) {
    if (!heatmap?.cells?.length) return '<p class="cube-chart-empty">A heatmap appears when both selected dimensions have enough data.</p>';
    const max = Math.max(1, ...heatmap.cells.map((item) => Math.abs(Number(item.value) || 0)));
    const columns = heatmap.columns || [];
    return '<div class="cube-heatmap-scroll"><table class="cube-heatmap"><thead><tr><th></th>' + columns.map((item) => "<th>" + esc(item.label) + "</th>").join("") +
      '</tr></thead><tbody>' + (heatmap.rows || []).map((row) => '<tr><th>' + esc(row.label) + "</th>" + columns.map((column) => {
        const cell = heatmap.cells.find((item) => item.rowKey === row.key && item.columnKey === column.key);
        const strength = cell ? Math.max(0.04, Math.min(0.45, Math.abs(Number(cell.value) || 0) / max * 0.45)) : 0;
        return '<td style="--cube-heat:' + strength + '">' + (cell ? esc(cubeValue(cell.value)) : "—") + "</td>";
      }).join("") + "</tr>").join("") + "</tbody></table></div>";
  }
  function renderCube(data) {
    const panel = root.querySelector("#analytics");
    if (!panel) return;
    const totals = data.totals || {};
    const metrics = panel.querySelector("[data-cube-metrics]");
    if (metrics) metrics.innerHTML = [
      statCard("ORDER VALUE", cubeValue(totals.orderValue), "Same eligible total as Owner Reports", "₱"),
      statCard("TRANSACTIONS", Number(totals.transactions || 0).toLocaleString("en-PH"), "Distinct orders in this sub-cube", "↗"),
      statCard("ITEMS SOLD", Number(totals.itemsSold || 0).toLocaleString("en-PH"), "Quantity from order lines", "▤"),
      statCard("CUSTOMERS", Number(totals.customers || 0).toLocaleString("en-PH"), "Distinct customer accounts", "♙")
    ].join("");
    const rowMap = new Map((data.rows || []).map((item) => [item.key, item]));
    const columnMap = new Map((data.columns || []).map((item) => [item.key, item]));
    const cellMap = new Map((data.cells || []).map((item) => [JSON.stringify([item.rowKey, item.columnKey]), item]));
    const maxCell = Math.max(1, ...(data.cells || []).map((item) => Math.abs(Number(item.value) || 0)));
    const columns = data.columns || [];
    const rowItems = data.rows || [];
    const rowLabel = cubeDimension(data.rowsDimension)?.label || "All";
    const columnLabel = cubeDimension(data.columnsDimension)?.label || "All";
    const heading = panel.querySelector("[data-cube-row-heading]");
    if (heading) heading.textContent = rowLabel + " / " + cubeLevelLabel(data.rowsDimension, data.rowLevel);
    const columnHeading = panel.querySelector("[data-cube-column-heading]");
    if (columnHeading) columnHeading.textContent = columnLabel + " / " + cubeLevelLabel(data.columnsDimension, data.columnLevel);
    const head = panel.querySelector("[data-cube-matrix-head]");
    if (head) head.innerHTML = "<tr><th>" + esc(rowLabel) + "</th>" + columns.map((item) =>
      '<th><button type="button" data-cube-action="drill-column" data-key="' + esc(item.key) + '" data-label="' + esc(item.label) + '">' + esc(item.label) + "</button></th>").join("") +
      "<th>Grand total</th></tr>";
    const body = panel.querySelector("[data-cube-matrix-body]");
    if (body) {
      const rowsHtml = rowItems.map((row) => {
        const rowValue = Number(row.value) || 0;
        const cells = columns.map((column) => {
          const cell = cellMap.get(JSON.stringify([row.key, column.key]));
          if (!cell) return '<td class="cube-empty-cell" data-label="' + esc(column.label) + '">—</td>';
          const value = Number(cell.value) || 0;
          const strength = Math.max(0.03, Math.min(0.42, Math.abs(value) / maxCell * 0.42));
          const share = data.grandTotal ? (value / Number(data.grandTotal) * 100) : 0;
          return '<td data-label="' + esc(column.label) + '" style="--cube-heat:' + strength + '"><button type="button" class="cube-cell-value" data-cube-action="drill-cell" data-row-key="' +
            esc(row.key) + '" data-row-label="' + esc(row.label) + '" data-column-key="' + esc(column.key) + '" data-column-label="' + esc(column.label) + '">' +
            "<strong>" + esc(cubeValue(value)) + "</strong><small>" + share.toFixed(1) + "%</small></button></td>";
        }).join("");
        return '<tr><th><button type="button" data-cube-action="drill-row" data-key="' + esc(row.key) + '" data-label="' + esc(row.label) + '">' +
          esc(row.label) + "</button></th>" + cells + '<td data-label="Grand total"><strong>' + esc(cubeValue(rowValue)) + "</strong></td></tr>";
      }).join("");
      const columnTotals = columns.map((column) => {
        const item = columnMap.get(column.key);
        return '<td data-label="' + esc(column.label) + '"><strong>' + esc(cubeValue(item?.value || 0)) + "</strong></td>";
      }).join("");
      const grand = data.grandTotal || 0;
      const grandRow = '<tr class="cube-grand-row"><th>Grand total</th>' + columnTotals + '<td data-label="Grand total"><strong>' + esc(cubeValue(grand)) + "</strong></td></tr>";
      body.innerHTML = data.empty
        ? '<tr><td class="empty-table" colspan="' + (columns.length + 2) + '">No facts in this sub-cube.</td></tr>'
        : rowsHtml + grandRow;
    }
    const rowPage = data.rowPage || { page: 1, pageCount: 1, totalGroups: rowItems.length };
    const columnPage = data.columnPage || { page: 1, pageCount: 1, totalGroups: columns.length };
    panel.querySelector("[data-cube-row-pages]").textContent = "Rows " + rowPage.page + " / " + rowPage.pageCount + " · " + rowPage.totalGroups + " groups";
    panel.querySelector("[data-cube-column-pages]").textContent = "Columns " + columnPage.page + " / " + columnPage.pageCount + " · " + columnPage.totalGroups + " groups";
    panel.querySelector('[data-cube-action="previous-rows"]').disabled = rowPage.page <= 1;
    panel.querySelector('[data-cube-action="next-rows"]').disabled = rowPage.page >= rowPage.pageCount;
    panel.querySelector('[data-cube-action="previous-columns"]').disabled = columnPage.page <= 1;
    panel.querySelector('[data-cube-action="next-columns"]').disabled = columnPage.page >= columnPage.pageCount;
    const charts = data.charts || {};
    panel.querySelector("[data-cube-trend]").innerHTML = renderCubeChart(charts.trend, "trend");
    panel.querySelector("[data-cube-breakdown]").innerHTML = renderCubeChart(charts.breakdown, "breakdown");
    panel.querySelector("[data-cube-heatmap]").innerHTML = renderCubeHeatmap(charts.heatmap);
    panel.querySelector("[data-cube-breakdown-title]").textContent = cubeDimension(charts.breakdownDimension)?.label || "Breakdown";
    panel.querySelector("[data-cube-status]").textContent = data.empty
      ? "No facts in this sub-cube."
      : "Updated " + dateTime(data.generatedAt) + " · " + data.from + " to " + data.to + " · " + data.scope + " transaction scope.";
    panel.querySelector('[data-cube-action="export"]').disabled = Boolean(data.empty);
    renderCubeBreadcrumbs();
  }
  function cubeCsvCell(value) {
    const text = String(value ?? "");
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function downloadCubeCsv() {
    if (!olapCubeData || olapCubeData.empty) return notify("There are no cube facts to export.", "workspace-message");
    const data = olapCubeData;
    const columns = data.columns || [];
    const cellMap = new Map((data.cells || []).map((item) => [JSON.stringify([item.rowKey, item.columnKey]), item.value]));
    const lines = [
      ["JACOH OLAP CUBE EXPLORER"], ["Generated", data.generatedAt], ["Scope", data.scope],
      ["Date range", data.from + " to " + data.to], ["Measure", olapCubeMeta?.measures?.[data.measure]?.label || data.measure], [],
      [cubeDimension(data.rowsDimension)?.label || "All", ...columns.map((item) => item.label), "Grand total"]
    ];
    for (const row of data.rows || []) {
      lines.push([row.label, ...columns.map((column) => {
        const value = cellMap.get(JSON.stringify([row.key, column.key]));
        return value == null ? "" : value;
      }), row.value]);
    }
    lines.push(["Grand total", ...columns.map((column) => column.value), data.grandTotal]);
    const blob = new Blob(["\uFEFF" + lines.map((line) => line.map(cubeCsvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "jacoh-olap-" + data.scope + "-" + data.from + "-to-" + data.to + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function drillCube(axis, dimensionId, levelId, key, label) {
    if (!dimensionId || key === "__all__") return;
    const dimension = cubeDimension(dimensionId);
    const levelIndex = dimension?.levels?.findIndex((item) => item.id === levelId) ?? -1;
    if (levelIndex < 0) return;
    const nextLevel = dimension.levels[levelIndex + 1]?.id || levelId;
    const axisDimension = olapCubeState[axis];
    if (axisDimension !== dimensionId) {
      olapCubeState.drill = olapCubeState.drill.filter((item) => item.axis !== axis);
      olapCubeState[axis] = dimensionId;
      olapCubeState[axis === "rows" ? "rowLevel" : "columnLevel"] = levelId;
    }
    olapCubeState.drill.push({ axis, dimension: dimensionId, level: levelId, value: String(key), label: String(label), nextLevel });
    olapCubeState[axis === "rows" ? "rowLevel" : "columnLevel"] = nextLevel;
    olapCubeState.rowPage = 1;
    olapCubeState.columnPage = 1;
    syncCubeControlsFromState();
    void loadOlapCube();
  }
  function rollUpCube(axis) {
    const index = olapCubeState.drill.map((item) => item.axis).lastIndexOf(axis);
    if (index < 0) return;
    const [removed] = olapCubeState.drill.splice(index, 1);
    olapCubeState[axis === "rows" ? "rowLevel" : "columnLevel"] = removed.level;
    olapCubeState.rowPage = 1;
    olapCubeState.columnPage = 1;
    void loadOlapCube();
  }
  function swapCubeAxesState(state) {
    return {
      ...state,
      rows: state.columns,
      columns: state.rows,
      rowLevel: state.columnLevel,
      columnLevel: state.rowLevel,
      rowPage: state.columnPage,
      columnPage: state.rowPage,
      drill: (state.drill || []).map((item) => ({
        ...item, axis: item.axis === "rows" ? "columns" : "rows"
      }))
    };
  }
  function clearCubeFilters() {
    olapCubeState.slice = null;
    olapCubeState.dice = {};
    olapCubeState.drill = [];
    olapCubeState.rowLevel = cubeDimension(olapCubeState.rows)?.levels?.[0]?.id || "year";
    olapCubeState.columnLevel = cubeDimension(olapCubeState.columns)?.levels?.[0]?.id || "";
    olapCubeState.rowPage = 1;
    olapCubeState.columnPage = 1;
    const panel = root.querySelector("#analytics");
    if (panel) {
      const form = panel.querySelector("[data-cube-form]");
      form.elements.namedItem("sliceDimension").value = "";
      form.elements.namedItem("sliceValue").innerHTML = '<option value="">Choose a slice value</option>';
      panel.querySelectorAll("[data-cube-dice-dimension]").forEach((select) => { [...select.options].forEach((option) => { option.selected = false; }); });
    }
    updateCubeDiceCount();
    syncCubeControlsFromState();
    void loadOlapCube();
  }
  function resetCube() {
    olapCubeState = {
      scope: "all", from: olapCubeMeta?.range?.earliest || "", to: olapCubeMeta?.range?.latest || "",
      rows: "time", columns: "paymentMethod", measure: "orderValue", slice: null, dice: {},
      breakdown: "product", timeLevel: "year", rowLevel: "year", columnLevel: "paymentMethod",
      breakdownLevel: "category", drill: [], rowPage: 1, columnPage: 1
    };
    renderCubeMeta(olapCubeMeta || { dimensions: [], measures: {}, diceOptions: {}, yearCounts: [] });
    syncCubeControlsFromState();
    void loadOlapCube();
  }
  async function handleCubeAction(button) {
    const action = button.dataset.cubeAction;
    if (action === "run") { readCubeControls(); olapCubeState.rowPage = 1; olapCubeState.columnPage = 1; await loadOlapCube(); return true; }
    if (action === "refresh") {
      if (!olapCubeMeta) await loadOlapCubeMeta();
      else await loadOlapCube(true);
      return true;
    }
    if (action === "export") { downloadCubeCsv(); return true; }
    if (action === "reset") { resetCube(); return true; }
    if (action === "clear-filters") { clearCubeFilters(); return true; }
    if (action === "roll-up") { rollUpCube(button.dataset.axis); return true; }
    if (action === "swap-axes") {
      olapCubeState = swapCubeAxesState(olapCubeState);
      syncCubeControlsFromState();
      renderCubeBreadcrumbs();
      void loadOlapCube();
      return true;
    }
    if (action === "select-all") {
      const select = root.querySelector('[data-cube-dice-dimension="' + CSS.escape(button.dataset.dimension) + '"]');
      if (select) [...select.options].forEach((option) => { option.selected = true; });
      readCubeControls(); updateCubeDiceCount(); return true;
    }
    if (action === "previous-rows" || action === "next-rows" || action === "previous-columns" || action === "next-columns") {
      const axis = action.includes("rows") ? "row" : "column";
      olapCubeState[axis + "Page"] = Math.max(1, olapCubeState[axis + "Page"] + (action.startsWith("next") ? 1 : -1));
      await loadOlapCube(); return true;
    }
    if (action === "drill-row" || action === "drill-column") {
      const axis = action === "drill-row" ? "rows" : "columns";
      drillCube(axis, olapCubeState[axis], olapCubeState[axis === "rows" ? "rowLevel" : "columnLevel"], button.dataset.key, button.dataset.label);
      return true;
    }
    if (action === "drill-cell") {
      const currentRows = olapCubeState.rows;
      const currentColumns = olapCubeState.columns;
      const rowLevel = olapCubeState.rowLevel;
      const columnLevel = olapCubeState.columnLevel;
      const rowDimension = cubeDimension(currentRows);
      const columnDimension = cubeDimension(currentColumns);
      const changes = [];
      if (rowDimension && button.dataset.rowKey !== "__all__") {
        const index = rowDimension.levels.findIndex((item) => item.id === rowLevel);
        changes.push({ axis: "rows", dimension: currentRows, level: rowLevel, value: button.dataset.rowKey, label: button.dataset.rowLabel, nextLevel: rowDimension.levels[index + 1]?.id || rowLevel });
      }
      if (columnDimension && button.dataset.columnKey !== "__all__") {
        const index = columnDimension.levels.findIndex((item) => item.id === columnLevel);
        changes.push({ axis: "columns", dimension: currentColumns, level: columnLevel, value: button.dataset.columnKey, label: button.dataset.columnLabel, nextLevel: columnDimension.levels[index + 1]?.id || columnLevel });
      }
      for (const item of changes) {
        olapCubeState.drill.push(item);
        olapCubeState[item.axis === "rows" ? "rowLevel" : "columnLevel"] = item.nextLevel;
      }
      olapCubeState.rowPage = 1; olapCubeState.columnPage = 1;
      renderCubeBreadcrumbs(); void loadOlapCube(); return true;
    }
    if (action === "drill-time") {
      const level = olapCubeData?.charts?.timeLevel || "year";
      const axis = olapCubeState.rows === "time" ? "rows" : olapCubeState.columns === "time" ? "columns" : "rows";
      drillCube(axis, "time", level, button.dataset.key, button.dataset.label); return true;
    }
    if (action === "drill-breakdown") {
      const dimension = olapCubeData?.charts?.breakdownDimension || olapCubeState.breakdown;
      const level = olapCubeData?.charts?.breakdownLevel || cubeDimension(dimension)?.levels?.[0]?.id;
      const axis = olapCubeState.rows === dimension ? "rows" : olapCubeState.columns === dimension ? "columns" : "rows";
      drillCube(axis, dimension, level, button.dataset.key, button.dataset.label); return true;
    }
    return false;
  }
  async function loadOlap(refreshData = false) {
    const panel = root.querySelector("#analytics");
    if (!panel || root.dataset.workspaceRole !== "owner") return;
    const requestVersion = ++olapSequence;
    const requestedScope = transactionScope;
    const form = panel.querySelector("[data-olap-filter-form]");
    const status = panel.querySelector("[data-olap-refresh-status]");
    const runButton = form.querySelector('[type="submit"]');
    const refreshButton = panel.querySelector('[data-action="refresh-olap"]');
    runButton.disabled = true; refreshButton.disabled = true;
    status.textContent = "Loading current transaction totals…";
    try {
      // Analytics reads current order data; no snapshot refresh is needed.
      const params = new URLSearchParams(Object.fromEntries(new FormData(form).entries()));
      if (transactionScope) params.set("transactions", transactionScope);
      const data = await api.request(`/api/olap/summary?${params.toString()}`);
      if (requestVersion !== olapSequence || panel !== root.querySelector("#analytics") || requestedScope !== transactionScope) return;
      olapData = data;
      renderOlap(data);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      runButton.disabled = false; refreshButton.disabled = false;
    }
  }
  function downloadOlapReport() {
    if (!olapData) return notify("Run an OLAP analysis before downloading a report.");
    const labels = { day: "Day", month: "Month", category: "Category", product: "Product", seller: "Staff", status: "Order status" };
    const rows = [["JACOH OWNER OLAP REPORT"],["Generated",new Date().toISOString()],["Transactions",scopeLabel(olapData)],["Date range",`${olapData.from} to ${olapData.to}`],["Grouped by",labels[olapData.groupBy] || olapData.groupBy],["Measure",olapData.measureNote],[],[labels[olapData.groupBy] || "Group","Active orders","Cancelled orders","Units","Gross item value (PHP)"],...olapData.rows.map((item) => [item.groupLabel,item.activeOrders,item.cancelledOrders,item.units,item.grossItemValue])];
    const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `jacoh-owner-${olapData.transactionScope}-olap-${olapData.from}-to-${olapData.to}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("The Owner-only OLAP aggregation has been downloaded.", "workspace-message");
  }
  function selectWorkspacePanel(requestedId, updateUrl = false, preserveScroll = false) {
    const access = dashboardData?.access;
    if (!access) return;
    requestedId = access.aliases[requestedId] || requestedId;
    const denied = !access.panels.includes(requestedId);
    if (denied) {
      requestedId = "overview";
      history.replaceState(null, "", access.home + "#overview");
    }
    const links = [...root.querySelectorAll("[data-workspace-nav]")];
    const activeLink = links.find((link) => link.dataset.workspaceNav === requestedId);
    const panelId = (activeLink || requestedId === "profile") && Object.prototype.hasOwnProperty.call(workspaceTargets, requestedId) ? requestedId : "overview";
    const formSlot = root.querySelector("#workspace-form-slot");
    if (formSlot?.dataset.panel && formSlot.dataset.panel !== panelId) closeWorkspaceForm();
    if (root.dataset.activeWorkspacePanel !== panelId) ++workspaceNavigationSequence;
    root.dataset.activeWorkspacePanel = panelId;
    const visibleNodes = new Set((workspaceTargets[panelId] || []).flatMap((selector) => [...root.querySelectorAll(selector)]));
    const managedNodes = new Set(Object.values(workspaceTargets).flat().flatMap((selector) => [...root.querySelectorAll(selector)]));
    managedNodes.forEach((node) => { node.hidden = !visibleNodes.has(node); });
    root.querySelectorAll(".dashboard-grid").forEach((grid) => {
      grid.hidden = !grid.querySelector(".dashboard-panel:not([hidden])");
    });

    links.forEach((link) => {
      const active = link === activeLink;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const heading = root.querySelector(".workspace-heading");
    if (heading) {
      heading.querySelector("h1").textContent = (requestedId === "profile" ? "My Profile" : activeLink?.dataset.workspaceLabel || "Dashboard").toUpperCase();
      const description = panelId === "overview"
        ? root.dataset.workspaceRole === "owner" ? "Your store activity at a glance." : `${root.dataset.workspaceName || "Staff"} · your staff workspace.`
        : panelId === "customers" && root.dataset.workspaceRole === "owner"
          ? "Review customer purchase history and manage registered account access."
          : workspaceDescriptions[panelId];
      if (description) heading.querySelector("p").textContent = description;
    }
    const ordersShortcut = root.querySelector('[data-action="jump-orders"]');
    if (ordersShortcut) ordersShortcut.hidden = panelId !== "overview";
    if (updateUrl && location.hash !== `#${panelId}`) {
      history.pushState({ workspacePanel: panelId }, "", `${access.home}${location.search}#${panelId}`);
    }
    const main = root.querySelector(".workspace-main");
    if (!preserveScroll) {
      if (main) main.scrollTop = 0;
      window.scrollTo(0, 0);
    }
    if (panelId === "products") applyProductFilters();
    if (denied) notify("Access denied", "workspace-message");
    if (panelId === "analytics" && root.dataset.workspaceRole === "owner" && root.dataset.olapInitialized !== "true") {
      root.dataset.olapInitialized = "true";
      void loadOlap(true);
    }
    if (panelId === "analytics" && root.dataset.workspaceRole === "owner" && root.dataset.olapCubeInitialized !== "true") {
      root.dataset.olapCubeInitialized = "true";
      void loadOlapCubeMeta();
    }
  }

  function authPage(signUp) {
    const title = signUp ? "MAKE IT<br><em>YOURS.</em>" : "GOOD TO<br><em>SEE YOU.</em>";
    const nextParam = new URLSearchParams(location.search).get("next");
    const inquiryNext = ["/customer-inquiries", "/account", "/account?tab=settings", "/account?tab=orders", "/?checkout=1"].includes(nextParam) ? `?next=${encodeURIComponent(nextParam)}` : "";
    const accountSwitchPath = `${signUp ? "/sign-in" : "/sign-up"}${inquiryNext}`;
    return `<main class="auth-layout">
      <section class="auth-story">${logo()}<div class="auth-story-copy"><div class="portal-kicker"><span></span> JACOH / ACCOUNT ACCESS</div><h1>${title}</h1><p>Heavy layers. Muted tones. Your rotation, all in one place.</p><div class="auth-edition"><strong>06</strong><span>AFTER DARK<br />MEMBER ACCESS</span></div></div><div class="auth-story-footer"><span>BUILT FOR THE STREETS.</span><span>ALWAYS IN MOTION.</span></div></section>
      <section class="auth-panel"><a class="auth-back" href="/">← BACK TO THE DROP</a><div class="auth-card"><div class="eyebrow">ACCOUNT / 0${signUp ? "2" : "1"}</div><h2>${signUp ? "CREATE ACCOUNT" : "SIGN IN"}</h2><p class="auth-intro">${signUp ? "Create a customer account for your JACOH rotation." : "Sign in with your JACOH account."}</p>
        <form class="auth-form" data-auth-form="${signUp ? "signup" : "login"}">
          ${signUp ? `<label class="auth-field">FULL NAME<input name="name" autocomplete="name" maxlength="120" placeholder="Your name" required /></label>` : ""}
          <label class="auth-field">EMAIL ADDRESS<input name="email" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com" required /></label>
          <label class="auth-field">PASSWORD<input name="password" type="password" autocomplete="${signUp ? "new-password" : "current-password"}" minlength="8" maxlength="128" placeholder="${signUp ? "At least 8 characters" : "Your password"}" required /></label>
          ${signUp ? `<label class="auth-field">CONFIRM PASSWORD<input name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" placeholder="Repeat your password" required /></label>` : `<div class="auth-remember"><label><input type="checkbox" name="remember" /> <span>Keep me signed in</span></label><a href="/forgot-password">FORGOT PASSWORD?</a></div>`}
          <button class="auth-submit" type="submit">${signUp ? "CREATE CUSTOMER ACCOUNT" : "SIGN IN"} <span>↗</span></button>
        </form><div class="portal-message" id="portal-message" role="status" aria-live="polite"></div>
        <p class="auth-switch">${signUp ? "Already have an account?" : "New to JACOH?"} <a href="${accountSwitchPath}">${signUp ? "SIGN IN" : "CREATE AN ACCOUNT"}</a></p>
        <p class="auth-panel-foot">${signUp ? "CUSTOMER ACCOUNT · SELLER ACCESS IS INVITE-ONLY" : "YOUR ACCOUNT OPENS ITS OWN WORKSPACE AFTER SIGN-IN"}</p></div></section></main>`;
  }


  function passwordRecoveryPage(isReset) {
    const token = isReset
      ? (new URLSearchParams(location.hash.replace(/^#/, "")).get("token") || new URLSearchParams(location.search).get("token") || "")
      : "";
    const storyTitle = isReset ? "NEW<br><em>START.</em>" : "RESET<br><em>ACCESS.</em>";
    const heading = isReset ? "SET A NEW PASSWORD" : "RESET CUSTOMER PASSWORD";
    const intro = isReset
      ? "Choose a new password for your JACOH customer account."
      : "Enter the email address on your customer account. We will send a secure reset link if an account matches.";
    const form = isReset
      ? (token
        ? '<form class="auth-form" data-password-reset-confirm><input type="hidden" name="token" value="' + esc(token) + '" /><label class="auth-field">NEW PASSWORD<input name="newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" placeholder="At least 8 characters" required /></label><label class="auth-field">CONFIRM NEW PASSWORD<input name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" placeholder="Repeat your password" required /></label><button class="auth-submit" type="submit">UPDATE PASSWORD <span>↗</span></button></form>'
        : '<div class="auth-reset-note">This reset link is missing or incomplete. Request a new one to continue.</div>')
      : '<form class="auth-form" data-password-reset-request><label class="auth-field">EMAIL ADDRESS<input name="email" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com" required /></label><button class="auth-submit" type="submit">SEND RESET LINK <span>↗</span></button></form>';
    const switchLink = isReset
      ? '<p class="auth-switch">Need another link? <a href="/forgot-password">REQUEST A NEW ONE</a></p>'
      : '<p class="auth-switch">Remember your password? <a href="/sign-in">SIGN IN</a></p>';
    const foot = isReset ? "CUSTOMER ACCOUNT · LINK EXPIRES IN 1 HOUR" : "CUSTOMER ACCOUNT RECOVERY · EMAIL DELIVERY";
    return '<main class="auth-layout"><section class="auth-story">' + logo() + '<div class="auth-story-copy"><div class="portal-kicker"><span></span> JACOH / ACCOUNT RECOVERY</div><h1>' + storyTitle + '</h1><p>Heavy layers. Muted tones. Your rotation, all in one place.</p><div class="auth-edition"><strong>06</strong><span>AFTER DARK<br />MEMBER ACCESS</span></div></div><div class="auth-story-footer"><span>BUILT FOR THE STREETS.</span><span>ALWAYS IN MOTION.</span></div></section><section class="auth-panel"><a class="auth-back" href="/">← BACK TO THE DROP</a><div class="auth-card"><div class="eyebrow">ACCOUNT / RECOVERY</div><h2>' + heading + '</h2><p class="auth-intro">' + intro + '</p>' + form + '<div class="portal-message" id="portal-message" role="status" aria-live="polite"></div>' + switchLink + '<p class="auth-panel-foot">' + foot + '</p></div></section></main>';
  }

  function icon(mark) { return `<span class="workspace-icon" aria-hidden="true">${mark}</span>`; }
  function statusName(status) { return ({ awaiting_payment: "Awaiting payment", to_pack: "To pack", processing: "Processing", ready_to_ship: "Ready to ship", out_for_delivery: "Out for delivery", completed: "Completed", cancelled: "Cancelled" })[status] || status; }
  function statCard(label, value, caption, mark) { return `<article class="metric-card">${icon(mark)}<span class="metric-label">${label}</span><strong>${value}</strong><small>${caption}</small></article>`; }
  function chartMarkup(values) {
    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(); d.setUTCDate(d.getUTCDate() - offset); const key = d.toISOString().slice(0, 10);
      days.push({ key, label: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(d).slice(0, 1), amount: values.find((item) => String(item.day).slice(0, 10) === key)?.revenue || 0 });
    }
    const max = Math.max(1, ...days.map((item) => item.amount));
    return `<div class="sales-chart" role="img" aria-label="Daily revenue for the last seven days">${days.map((item) => `<div class="chart-column" title="${esc(item.key)} · ${money(item.amount)}"><span style="height:${Math.max(2, item.amount / max * 100)}%"></span><small>${item.label}</small></div>`).join("")}</div>`;
  }
  function orderRows(orders) {
    if (!orders.length) return `<tr><td colspan="6" class="empty-table">No orders yet. New customer checkouts will appear here.</td></tr>`;
    return orders.map((order) => {
      const paymentLabel = order.id.startsWith("JH-TEST-") ? "DEMO PAYMENT · NO MONEY CHARGED" : order.paymentMethod === "cash_on_delivery"
        ? "COD · DUE ON DELIVERY"
        : order.paymentStatus === "paid" ? "PAID ONLINE" : "PAYMENT PENDING";
      const statusControl = order.status === "awaiting_payment" || order.status === "completed" || order.status === "cancelled"
        ? "—"
        : `<select aria-label="Update ${esc(order.id)} status" data-order-status="${esc(order.id)}"><option value="">UPDATE</option>${({
            to_pack: [["processing","Processing"],["cancelled","Cancel"]],
            processing: [["ready_to_ship","Ready to ship"],["cancelled","Cancel"]],
            ready_to_ship: [["out_for_delivery","Out for delivery"],["completed","Completed"]],
            out_for_delivery: [["completed","Delivered / Completed"],["cancelled:customer","Cancel: customer cancelled or refused (3-month suspension)"],["cancelled:store","Cancel: store or courier issue (no penalty)"]]
          })[order.status]?.map(([value,label]) => `<option value="${value}">${label}</option>`).join("") || ""}</select>`;
      return `<tr data-order-row data-status="${esc(order.status)}" data-search-row="${esc(`${order.id} ${order.customer_name} ${order.items}`)}">
        <td><strong class="table-id">${esc(order.id)}</strong><small>${date(order.created_at)}</small></td><td><span class="order-item">${esc(order.items)}</span><small>${Number(order.itemQuantity)} item(s)</small></td><td>${esc(order.customer_name)}${order.logisticsName ? `<small>Courier: ${esc(order.logisticsName)}</small>` : ""}</td><td><strong>${money(order.total)}</strong><small>${paymentLabel}</small></td><td><span class="status-pill status-${esc(order.status)}">${esc(statusName(order.status))}</span></td><td>${statusControl}</td></tr>`;
    }).join("");
  }
  function variantEditorRow(variant, defaults) {
    const value = { ...defaults, ...variant };
    const colorField = formField("variantColor", "COLOR", { value: value.color, maxlength: 64 });
    const sizeField = formField("variantSize", "SIZE", { value: value.size, maxlength: 24 });
    return '<div class="product-variant-row" data-product-variant data-variant-id="' + esc(value.id || "") + '" data-original-stock="' + esc(value.id ? value.stock : "") + '">' +
      (value.id ? colorField.replace("<input ", "<input readonly ") : colorField) +
      (value.id ? sizeField.replace("<input ", "<input readonly ") : sizeField) +
      formField("variantHex", "COLOR SWATCH", { type: "color", value: value.hex }) +
      formField("variantSku", "VARIANT SKU", { value: value.sku, maxlength: 64 }) +
      formField("variantStock", "STOCK", { type: "number", min: 0, max: 100000, step: 1, value: value.stock }) +
      '<button class="workspace-form-cancel" type="button" data-remove-product-variant>REMOVE</button></div>';
  }
  function productCatalogRows(products) {
    const canManage = dashboardData?.access.canManageProducts;
    if (!products.length) return '<tr><td colspan="8" class="empty-table">No products match these filters.</td></tr>';
    return products.map(item => '<tr><td><div class="product-cell"><img src="' + esc(item.image) + '" alt="" /><div><strong>' + esc(item.name) + '</strong><small>' + esc(item.sku) + '</small></div></div></td><td>' + esc(item.category) + '</td><td>' + money(item.price) + '</td><td>' + new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(item.costPrice) + '</td><td>' + item.variantCount + '</td><td>' + item.stock + '</td><td><span class="status-pill ' + (item.active ? "status-done" : "status-new") + '">' + esc(item.status) + '</span></td><td>' + (canManage ? '<button class="table-action" type="button" data-action="edit-product" data-id="' + esc(item.id) + '">EDIT ↗</button>' : 'VIEW ONLY') + '</td></tr>').join("");
  }
  function productCatalogPanel(data) {
    return '<section class="dashboard-panel table-panel module-panel" id="product-catalog"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">CATALOG</div><h2>PRODUCT</h2></div>' +
      (data.access.canManageProducts ? '<button class="panel-link" type="button" data-action="add-product">ADD PRODUCT ↗</button>' : "") +
      '</div><div class="product-catalog-filters">' +
      formField("productSearch", "SEARCH NAME OR SKU", { required: false, placeholder: "Search products or variant SKUs" }) +
      selectField("productCategory", "CATEGORY", [{ value: "", label: "All categories" }, ...data.productCategories.map(value => ({ value, label: value }))], "", false) +
      selectField("productStatus", "STATUS", [{ value: "", label: "All statuses" }, ...data.productOptions.statuses.map(value => ({ value, label: value }))], "", false) +
      selectField("productSort", "SORT", data.productOptions.sorts, data.productOptions.sorts[0].value) +
      '</div><div class="table-scroll"><table><thead><tr><th>PRODUCT</th><th>CATEGORY</th><th>PRICE</th><th>COST PRICE</th><th>VARIANTS</th><th>TOTAL STOCK</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody data-product-catalog-rows></tbody></table></div><div class="panel-footnote">INACTIVE PRODUCTS ARE HIDDEN FROM THE SHOP. TOTAL STOCK IS THE SUM OF VARIANT STOCK.</div></section>';
  }
  function applyProductFilters() {
    const panel = root.querySelector("#product-catalog");
    if (!panel || !dashboardData) return;
    const term = panel.querySelector('[name="productSearch"]').value.trim().toLowerCase();
    const category = panel.querySelector('[name="productCategory"]').value;
    const status = panel.querySelector('[name="productStatus"]').value;
    const sort = panel.querySelector('[name="productSort"]').value;
    const products = [...dashboardData.products, ...(dashboardData.archivedProducts || [])].filter(item => (!category || item.category === category) && (!status || item.status === status) && (!term || [item.name, item.sku, ...item.variants.map(v => v.sku)].join(" ").toLowerCase().includes(term)));
    products.sort((a,b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "oldest" ? new Date(a.createdAt) - new Date(b.createdAt) || a.id.localeCompare(b.id) : new Date(b.createdAt) - new Date(a.createdAt) || a.id.localeCompare(b.id));
    panel.querySelector("[data-product-catalog-rows]").innerHTML = productCatalogRows(products);
  }
  function updateProductStockTotal() {
    const form = root.querySelector('[data-workspace-form="product-create"],[data-workspace-form="product-edit"]');
    if (!form) return;
    const total = [...form.querySelectorAll('[name="variantStock"]')].reduce((sum,field) => sum + (Number(field.value) || 0), 0);
    form.querySelector("[data-product-total-stock]").textContent = total;
  }
  function productRows(products, canManage = false) {
    if (!products.length) return '<tr><td colspan="5" class="empty-table">No active products.</td></tr>';
    return products.map(item => {
      const low = item.stock <= dashboardData.lowStockThreshold;
      const status = item.stock === 0 ? "OUT OF STOCK" : low ? "LOW STOCK" : "IN STOCK";
      return '<tr><td><div class="product-cell"><img src="' + esc(item.image) + '" alt="" /><div><strong>' + esc(item.name) + '</strong><small>' + esc(item.sku) + '</small></div></div></td><td>' + money(item.price) + '</td><td>' + item.stock + ' units</td><td><span class="status-pill ' + (low ? "status-new" : "status-done") + '">' + status + '</span></td><td>' + (canManage ? '<button class="table-action" type="button" data-action="restock" data-id="' + esc(item.id) + '">STOCK +</button>' : 'VIEW ONLY') + '</td></tr>';
    }).join("");
  }
  function archivedProductRows(products) {
    if (!products.length) return '<tr><td colspan="5" class="empty-table">No inactive products.</td></tr>';
    return products.map(item => '<tr><td><div class="product-cell"><img src="' + esc(item.image) + '" alt="" /><div><strong>' + esc(item.name) + '</strong><small>' + esc(item.sku) + '</small></div></div></td><td>' + money(item.price) + '</td><td>' + item.stock + ' units</td><td><span class="status-pill status-new">INACTIVE</span></td><td>VIEW ONLY</td></tr>').join("");
  }
  function customerAccessRows(accounts) {
    if (!accounts.length) return `<tr><td class="empty-table" colspan="4">No registered customer accounts.</td></tr>`;
    return accounts.map((item) => {
      const state = item.suspensionStatus;
      const label = state === "permanent" ? "PERMANENTLY SUSPENDED" : state === "temporary" ? `SUSPENDED UNTIL ${dateTime(item.suspensionUntil)}` : state === "expired" ? "TEMPORARY SUSPENSION EXPIRED · ENABLED" : "ENABLED";
      const stateClass = state === "temporary" || state === "permanent" ? "status-new" : "status-done";
      const violation = item.suspensionReason ? `${esc(item.suspensionReason)}<small>${esc(item.suspendedBy || "Owner")} · ${date(item.suspensionChangedAt)}</small>` : "—";
      const accessAction = state === "temporary" || state === "permanent"
        ? `<button class="table-action" type="button" data-action="enable-customer" data-id="${esc(item.id)}">ENABLE</button>`
        : state === "expired" ? `<button class="table-action" type="button" data-action="clear-expired-suspension" data-id="${esc(item.id)}">CLEAR EXPIRED RECORD</button>` : "";
      const suspendLabel = state === "temporary" || state === "permanent" ? "UPDATE SUSPENSION" : "SUSPEND";
      return `<tr data-customer-account-row data-search-row="${esc(`${item.name} ${item.email}`)}"><td data-label="CUSTOMER ACCOUNT"><strong>${esc(item.name)}</strong><small>${esc(item.email)} · joined ${date(item.createdAt)}</small></td><td data-label="ACCESS STATE"><span class="status-pill ${stateClass}">${label}</span></td><td data-label="REPORTED VIOLATION / REASON" class="customer-violation-cell">${violation}</td><td data-label="ACTIONS"><button class="table-action" type="button" data-action="suspend-customer" data-id="${esc(item.id)}">${suspendLabel}</button>${accessAction}</td></tr>`;
    }).join("");
  }
  function customersPanel(customers, customerAccounts = null, transactionScope = "live") {
    const rows = customers.length ? customers.map((item) => `<tr><td><strong>${esc(item.name)}</strong><small>${esc(item.email)}</small></td><td>${item.orderCount}</td><td>${money(item.lifetimeSpend)}</td><td>${date(item.lastOrder)}</td></tr>`).join("") : `<tr><td class="empty-table" colspan="4">Customer order history will appear here after the first order.</td></tr>`;
    const accountSection = customerAccounts ? `<section class="customer-access-panel"><div class="customer-access-heading"><div><div class="eyebrow">OWNER / ACCOUNT ACCESS</div><h3>REGISTERED CUSTOMER ACCOUNTS</h3><p>Record reported violations when applying restrictions. Temporary suspensions expire automatically; email notifications are not configured.</p></div><div class="customer-access-tools"><input type="search" data-customer-account-search aria-label="Search registered customer accounts" placeholder="Search name or email" /><span class="customer-account-count">${customerAccounts.length} ACCOUNTS</span></div></div><div class="table-scroll customer-access-table"><table><thead><tr><th>CUSTOMER ACCOUNT</th><th>ACCESS STATE</th><th>REPORTED VIOLATION / REASON</th><th>ACTIONS</th></tr></thead><tbody>${customerAccessRows(customerAccounts)}</tbody></table></div><p class="customer-search-empty" data-customer-search-empty hidden>No registered customer accounts match that search.</p><div class="panel-footnote">SUSPENDED CUSTOMERS CANNOT SIGN IN, SEND INQUIRIES OR PLACE GUEST ORDERS USING THEIR ACCOUNT EMAIL.</div></section>` : "";
    return `<section class="dashboard-panel table-panel module-panel" id="customers"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER DIRECTORY</div><h2>CUSTOMER</h2></div></div><div class="table-scroll"><table><thead><tr><th>CUSTOMER</th><th>ORDERS</th><th>${transactionScope === "demo" ? "DEMO ORDER VALUE" : "ORDER VALUE"}</th><th>LAST ORDER</th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">CUSTOMER DATA FROM NON-CANCELLED STORE ORDERS</div>${accountSection}</section>`;
  }
  function stockPanel(movements) {
    const rows = movements.length ? movements.map((item) => `<tr><td>ST-${String(item.id).padStart(5,"0")}</td><td>${esc(item.productName)}<small>${esc(item.sku)}</small></td><td>${esc(item.movementType)}</td><td>${Number(item.quantityDelta) > 0 ? "+" : ""}${Number(item.quantityDelta)}</td><td>${date(item.createdAt)}</td></tr>`).join("") : `<tr><td class="empty-table" colspan="5">Stock receipts and sales will appear here.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="stock-records"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INVENTORY / MOVEMENTS</div><h2>STOCK RECORDS</h2></div><button class="panel-link" type="button" data-action="restock-pick">RECEIVE STOCK ↗</button></div><div class="table-scroll"><table><thead><tr><th>REFERENCE</th><th>PIECE</th><th>MOVEMENT</th><th>QUANTITY</th><th>DATE</th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">EVERY RECEIPT AND ORDER MOVEMENT IS RECORDED</div></section>`;
  }
  function inquiryPanel(inquiries) {
    const rows = inquiries.length ? inquiries.map((item) => `<tr><td>${esc(item.name)}<small>${esc(item.email)}</small></td><td>${esc(item.subject)}<small>${esc(item.message)}</small></td><td>${date(item.createdAt)}</td><td><span class="status-pill status-${esc(item.status)}">${esc(item.status.toUpperCase())}</span></td><td><button class="table-action" type="button" data-action="reply-inquiry" data-id="${item.id}">REPLY ↗</button></td></tr>`).join("") : `<tr><td class="empty-table" colspan="5">No customer inquiries yet.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="inquiries"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER CARE</div><h2>CUSTOMER FEEDBACK</h2></div><button class="panel-link" type="button" data-action="new-inquiry">NEW INQUIRY ↗</button></div><div class="table-scroll"><table><thead><tr><th>FROM</th><th>SUBJECT / MESSAGE</th><th>RECEIVED</th><th>STATUS</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">REPLIES ARE SAVED TO THE INQUIRY RECORD; EMAIL DELIVERY IS NOT CONFIGURED</div></section>`;
  }
  function analyticsPanel() {
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    return `<section class="dashboard-panel table-panel module-panel olap-module" id="analytics"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">OWNER / SALES DATA MART</div><h2>OLAP ANALYTICS</h2></div><div class="olap-actions"><button class="panel-link" type="button" data-action="refresh-olap">REFRESH DATA ↻</button><button class="panel-link" type="button" data-action="download-olap-report" disabled>DOWNLOAD CSV ↗</button></div></div><p class="olap-explainer">Explore the existing order-line summary by date, product, category, staff or order status. This report keeps its current Live or Demo scope.</p><form class="olap-filter-form" data-olap-filter-form><label>FROM<input type="date" name="from" value="${from}" required /></label><label>TO<input type="date" name="to" value="${to}" required /></label><label>GROUP BY<select name="groupBy"><option value="month" selected>Month</option><option value="day">Day</option><option value="category">Category</option><option value="product">Product</option><option value="seller">Staff</option><option value="status">Order status</option></select></label><button type="submit" class="workspace-primary">RUN ANALYSIS <span>↗</span></button></form><p class="olap-refresh-status" data-olap-refresh-status role="status" aria-live="polite">Open this panel to load current transaction totals.</p><div class="olap-metrics" data-olap-metrics><p class="empty-table">OLAP metrics will appear after refresh.</p></div><div class="table-scroll olap-table-scroll"><table><thead><tr><th data-olap-group-heading>GROUP</th><th>ORDERS</th><th>CANCELLED</th><th>UNITS</th><th>GROSS ITEM VALUE</th></tr></thead><tbody data-olap-rows><tr><td colspan="5" class="empty-table">No analytics data loaded yet.</td></tr></tbody></table></div><div class="panel-footnote">GROSS MERCHANDISE VALUE EXCLUDES CANCELLED ORDERS AND DELIVERY FEES · COD IS DUE ON DELIVERY, NOT PAID ONLINE</div>${olapCubePanel()}</section>`;
  }
  function olapCubePanel() {
    return `<section class="cube-explorer" aria-labelledby="cube-title">
      <div class="cube-heading"><div><div class="eyebrow">READ-ONLY / LIVE DATABASE</div><h2 id="cube-title">OLAP Cube Explorer</h2><p>Aggregate eligible online orders with the same total and status rules as Owner Reports.</p></div><div class="cube-heading-actions"><span class="cube-rolap-badge">DATABASE ROLAP</span><button type="button" class="panel-link" data-cube-action="refresh">REFRESH ↻</button><button type="button" class="panel-link" data-cube-action="reset">RESET CUBE</button><button type="button" class="panel-link" data-cube-action="export" disabled>EXPORT CSV ↗</button></div></div>
      <form class="cube-controls" data-cube-form>
        <label>FROM<input type="date" name="from" required /></label>
        <label>TO<input type="date" name="to" required /></label>
        <label>TRANSACTIONS<select name="cubeScope"><option value="all">All eligible orders</option><option value="live">Live orders</option><option value="demo">Demo orders</option></select></label>
        <label>ROWS<select name="cubeRows"></select></label>
        <label>COLUMNS<select name="cubeColumns"></select></label>
        <label>MEASURE<select name="cubeMeasure"></select></label>
        <label>SLICE DIMENSION<select name="sliceDimension"><option value="">No slice</option></select></label>
        <label>SLICE LEVEL<select name="sliceLevel"></select></label>
        <label>SLICE VALUE<select name="sliceValue"><option value="">Choose a slice value</option></select></label>
        <label>TREND GRANULARITY<select name="cubeTimeLevel"></select></label>
        <label>BREAKDOWN BY<select name="cubeBreakdown"></select></label>
        <button type="submit" class="workspace-primary" data-cube-action="run">RUN CUBE <span>↗</span></button>
        <details class="cube-dice-details"><summary>DICE <span class="cube-filter-badge" data-cube-filter-count>0</span><small>Multi-select values across dimensions</small></summary><div class="cube-dice-grid" data-cube-dice></div><div class="cube-dice-actions"><button type="button" class="table-action" data-cube-action="clear-filters">CLEAR FILTERS</button></div></details>
      </form>
      <p class="cube-status" data-cube-status role="status" aria-live="polite">Open this panel to inspect the database facts.</p>
      <div class="cube-data-range" data-cube-range></div><div class="cube-year-stats" data-cube-years></div>
      <details class="cube-unavailable"><summary>Unavailable fields</summary><ul data-cube-unavailable></ul></details>
      <div class="cube-breadcrumbs" data-cube-breadcrumbs></div>
      <div class="olap-metrics cube-metrics" data-cube-metrics><p class="empty-table">Cube metrics appear after loading.</p></div>
      <div class="cube-charts">
        <section class="cube-chart-panel"><div class="eyebrow">TREND / TIME HIERARCHY</div><h3>Time trend</h3><div data-cube-trend><p class="cube-chart-empty">Loading trend…</p></div></section>
        <section class="cube-chart-panel"><div class="eyebrow">BREAKDOWN / SELECTED DIMENSION</div><h3 data-cube-breakdown-title>Product</h3><div data-cube-breakdown><p class="cube-chart-empty">Loading breakdown…</p></div></section>
        <section class="cube-chart-panel cube-heatmap-panel"><div class="eyebrow">TOP DIMENSION PAIRS</div><h3>Top 3 heatmap</h3><div data-cube-heatmap><p class="cube-chart-empty">Loading heatmap…</p></div></section>
      </div>
      <div class="cube-matrix-heading"><div><div class="eyebrow">PIVOT MATRIX</div><h3>Pivot</h3><p><span data-cube-row-heading>Time / Year</span> × <span data-cube-column-heading>Payment method</span> · cell shades compare values; each cell shows its share of the filtered grand total.</p></div><button type="button" class="table-action" data-cube-action="swap-axes">SWAP ROWS / COLUMNS</button></div>
      <div class="cube-table-scroll table-scroll"><table><thead data-cube-matrix-head><tr><th>Rows</th><th>Columns</th><th>Grand total</th></tr></thead><tbody data-cube-matrix-body><tr><td class="empty-table" colspan="3">No facts in this sub-cube.</td></tr></tbody></table></div>
      <div class="cube-pagination"><div><button type="button" class="table-action" data-cube-action="previous-rows" disabled>PREVIOUS ROWS</button><span data-cube-row-pages>Rows 1 / 1</span><button type="button" class="table-action" data-cube-action="next-rows" disabled>NEXT ROWS</button></div><div><button type="button" class="table-action" data-cube-action="previous-columns" disabled>PREVIOUS COLUMNS</button><span data-cube-column-pages>Columns 1 / 1</span><button type="button" class="table-action" data-cube-action="next-columns" disabled>NEXT COLUMNS</button></div></div>
      <div class="panel-footnote">PIVOT · SLICE · DICE · DRILL-DOWN · ROLL-UP · order value follows the Owner Reports total; all values are aggregated in PostgreSQL.</div>
    </section>`;
  }
  function staffPanel(data) {
    const rows = data.staff.length ? data.staff.map((item) => `<tr><td><strong>${esc(item.name)}</strong></td><td>${esc(item.email)}</td><td>${esc(item.accountType)}</td><td><span class="status-pill ${item.active ? "status-done" : "status-new"}">${item.active ? "ACTIVE" : "DISABLED"}</span></td><td>${item.accountType === "staff" ? `<button class="table-action" type="button" data-action="reset-staff-password" data-id="${item.id}">RESET PASSWORD</button><button class="table-action" type="button" data-action="toggle-staff" data-id="${item.id}" data-active="${item.active}">${item.active ? "DISABLE" : "ENABLE"}</button>` : "—"}</td></tr>`).join("") : `<tr><td class="empty-table" colspan="5">No staff accounts.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="staff"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">JACOH ACCESS</div><h2>USERS</h2></div></div><div class="table-scroll"><table><thead><tr><th>NAME</th><th>EMAIL</th><th>ACCOUNT</th><th>ACCESS</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">CREATE STAFF FROM THE STAFF ACCOUNTS SECTION ABOVE. STAFF ACCESS CAN BE DISABLED HERE.</div></section>`;
  }
  function activityPanel(entries) {
    const rows = entries.length ? entries.map((item) => `<tr><td>${esc(item.event)}</td><td>${esc(item.actor || "System")}</td><td>${esc(item.details)}</td><td>${date(item.createdAt)}</td></tr>`).join("") : `<tr><td colspan="4" class="empty-table">Account, product, stock and order events will appear here.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="activity"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">AUDIT TRAIL</div><h2>ACTIVITY</h2></div></div><div class="table-scroll"><table><thead><tr><th>EVENT</th><th>ACTOR</th><th>DETAIL</th><th>TIME</th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">PERSISTENT OWNER AUDIT RECORDS</div></section>`;
  }
  function sellerPanel(sellers) {
    const rows = sellers.length ? sellers.map((item) => `<tr><td><div class="seller-cell"><span class="seller-monogram">${esc(item.name.slice(0,2).toUpperCase())}</span><div><strong>${esc(item.name)}</strong><small>${esc(item.email)}</small></div></div></td><td>${item.products}</td><td>${item.orders}</td><td><strong>${money(item.sales)}</strong></td><td><span class="status-pill ${item.active ? "status-done" : "status-new"}">${item.active ? "ACTIVE" : "DISABLED"}</span></td></tr>`).join("") : `<tr><td colspan="5" class="empty-table">No staff accounts.</td></tr>`;
    return `<section class="dashboard-panel table-panel" id="team"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">THE PEOPLE BEHIND THE PIECES</div><h2>STAFF ACCOUNTS</h2></div><button class="panel-link" type="button" data-action="invite-staff">CREATE STAFF ↗</button></div><div class="table-scroll"><table><thead><tr><th>STAFF</th><th>PIECES</th><th>ORDERS</th><th>SALES</th><th>STATE</th></tr></thead><tbody>${rows}</tbody></table></div><div class="panel-footnote">USE USERS BELOW TO RESET PASSWORDS OR CHANGE ACCESS.</div></section>`;
  }

  function placeholderPanels(access) {
    return access.menu.filter(item => item.placeholder && item.id !== "store-settings").map(item => `<section class="dashboard-panel table-panel module-panel" id="${esc(item.id)}"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">JACOH / OPERATIONS</div><h2>${esc(item.label)}</h2></div></div><p class="empty-table">${esc(item.placeholder)}</p></section>`).join("");
  }
  const paymentNames = { cash: "Cash", cash_on_delivery: "Cash on Delivery", gcash: "GCash", maya: "Maya", card: "Card", bank_transfer: "Bank Transfer" };
  const settingsFields = (name, value, options = "") => `<label class="auth-field">${name}<input name="${value[0]}" value="${esc(value[1])}" ${options} /></label>`;
  function storeSettingsPanel(settings) {
    const profile = settings.profile, receipt = settings.receipt;
    const tabs = [["profile","Store Profile"],["payments","Payments"],["delivery","Delivery"],["receipt","Receipt"]];
    return `<section class="dashboard-panel table-panel module-panel" id="store-settings">
      <div class="panel-heading panel-heading-table"><div><div class="eyebrow">OWNER / STORE</div><h2>STORE SETTINGS</h2></div></div>
      <div class="order-filters" role="tablist" aria-label="Store settings">${tabs.map(([key,label],index) => `<button type="button" role="tab" data-settings-tab="${key}" aria-selected="${index === 0}" class="${index === 0 ? "active" : ""}">${label.toUpperCase()}</button>`).join("")}</div>
      <div data-settings-section="profile"><form data-settings-form="profile" class="auth-form">
        ${settingsFields("BUSINESS NAME",["businessName",profile.businessName],"required maxlength=\"160\" readonly")}
        ${settingsFields("TAGLINE",["tagline",profile.tagline],"maxlength=\"250\" readonly")}
        ${settingsFields("ADDRESS",["address",profile.address],"required maxlength=\"500\" readonly")}
        ${settingsFields("PHONE",["phone",profile.phone],"required maxlength=\"40\" readonly")}
        ${settingsFields("EMAIL",["email",profile.email],"type=\"email\" maxlength=\"254\" readonly")}
        <label class="auth-field">STATUS<select name="status" disabled><option value="Active" ${profile.status === "Active" ? "selected" : ""}>Active</option><option value="Inactive" ${profile.status === "Inactive" ? "selected" : ""}>Inactive</option></select></label>
        <button class="panel-link" type="button" data-settings-edit>EDIT STORE INFO ↗</button><button class="panel-link" type="submit" data-settings-save hidden>SAVE CHANGES ↗</button>
      </form></div>
      <div data-settings-section="payments" hidden><form data-settings-form="payments" class="auth-form">
        ${Object.entries(paymentNames).map(([key,label]) => `<label class="auth-field"><input type="checkbox" name="${key}" ${settings.payments[key] ? "checked" : ""} /> ${label}</label>`).join("")}
        <button class="panel-link" type="submit">SAVE CHANGES ↗</button>
      </form></div>
      <div data-settings-section="delivery" hidden><form data-settings-form="delivery" class="auth-form">
        <div data-courier-list>${settings.couriers.map((courier,index) => `<div class="table-scroll" data-courier-row><label class="auth-field">COURIER<input name="name" value="${esc(courier.name)}" required maxlength="100" /></label><label class="auth-field">SHIPPING FEE (₱)<input name="shippingFee" type="number" value="${esc(courier.shippingFee)}" min="0" step="0.01" required /></label><label class="auth-field">ESTIMATED DAYS<input name="estimatedDays" type="number" value="${esc(courier.estimatedDays)}" min="0" step="1" required /></label><button type="button" class="panel-link" data-remove-courier aria-label="Remove ${esc(courier.name)}">REMOVE ↗</button></div>`).join("")}</div>
        <button class="panel-link" type="button" data-add-courier>ADD COURIER ↗</button><button class="panel-link" type="submit">SAVE CHANGES ↗</button>
      </form></div>
      <div data-settings-section="receipt" hidden><form data-settings-form="receipt" class="auth-form">
        ${settingsFields("LOW-STOCK THRESHOLD",["lowStockThreshold",receipt.lowStockThreshold],"type=\"number\" min=\"0\" step=\"1\" required")}
        ${settingsFields("FREE SHIPPING MINIMUM (₱)",["freeShippingMinimum",receipt.freeShippingMinimum],"type=\"number\" min=\"0\" step=\"0.01\" required")}
        ${settingsFields("CURRENCY",["currency",receipt.currency],"readonly required")}
        ${settingsFields("RECEIPT HEADER",["header",receipt.header],"required maxlength=\"250\"")}
        ${settingsFields("RECEIPT FOOTER",["footer",receipt.footer],"required maxlength=\"500\"")}
        ${settingsFields("DAILY SYNC TIME",["dailySyncTime",receipt.dailySyncTime],"type=\"time\" required")}
        <p class="panel-footnote">The sales summary is sent to the company system automatically at this time every day.</p>
        <button class="panel-link" type="submit">SAVE CHANGES ↗</button>
      </form></div>
    </section>`;
  }
  function profilePanel(profile) {
    return `<section class="dashboard-panel table-panel module-panel" id="profile"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">MY ACCOUNT</div><h2>MY PROFILE</h2></div><button class="panel-link" type="button" data-action="change-password">PASSWORD ↗</button></div><div class="table-scroll"><table><tbody><tr><th>NAME</th><td>${esc(profile.name)}</td></tr><tr><th>EMAIL</th><td>${esc(profile.email)}</td></tr><tr><th>ROLE</th><td>${esc(profile.role)}</td></tr></tbody></table></div></section>`;
  }

  function dashboard(data) {
    const isOwner = data.user.accountType === "owner";
    root.dataset.workspaceRole = data.user.accountType;
    root.dataset.workspaceName = data.user.name;
    const nav = data.access.menu;
    const metric = data.metrics;
    const isDemo = data.transactionScope === "demo";
    const low = data.lowStock;
    const navLinks = nav.map(({id,label,mark},index) => `<a class="workspace-nav-link ${index===0?"active":""}" href="#${id}" data-workspace-nav="${id}" data-workspace-label="${label}" ${index===0?'aria-current="page"':""}>${icon(mark)}<span>${label}</span></a>`).join("");
    const topProducts = data.topProducts.length ? data.topProducts.map((item,index) => `<div class="stock-alert"><span class="alert-number">${String(index+1).padStart(2,"0")}</span><div><strong>${esc(item.name)}</strong><small>${item.unitsOrdered} units ordered</small></div></div>`).join("") : `<p class="empty-table">Top products appear after the first orders.</p>`;
    const lowStockRows = low.length ? low.slice(0,8).map((item) => `<div class="inventory-item"><img src="${esc(item.image)}" alt=""/><div><strong>${esc(item.name)}</strong><small>${esc(item.sku)} · ${item.stock} units left</small></div><span class="inventory-level"><i style="width:${Math.max(12,Math.min(100,item.stock*6))}%"></i></span></div>`).join("") : `<p class="empty-table">All active products are above the low-stock threshold.</p>`;
    const ownerModules = isOwner ? `${sellerPanel(data.sellers)}${staffPanel(data)}${activityPanel(data.activity)}${analyticsPanel()}` : "";
    return `<div class="workspace-layout"><aside class="workspace-sidebar">${logo()}<div class="workspace-role-label">${isOwner?"ADMIN PORTAL":"STAFF PORTAL"}<span class="preview-tag">LIVE</span></div><div class="workspace-nav-label">${isOwner?"ADMIN TOOLS":"STAFF TOOLS"}</div><nav class="workspace-nav" aria-label="${isOwner?"Admin":"Staff"} navigation">${navLinks}</nav><div class="sidebar-spacer"></div><div class="workspace-help"><span>J</span><div><strong>${esc(data.user.name)}</strong><small>${esc(data.user.email)}</small></div><b>↗</b></div><button class="sidebar-store-link" type="button" data-action="logout">← SIGN OUT</button></aside>
      <div class="workspace-main"><header class="workspace-topbar"><div class="workspace-crumb"><span>JACOH /</span> ${isOwner?"ADMIN PORTAL":"STAFF PORTAL"}</div><div class="workspace-top-actions"><span class="sample-data-label"><i></i> LIVE DATABASE CONNECTION</span><button class="workspace-account-link" type="button" data-action="change-password">PASSWORD</button><button class="workspace-avatar" type="button" data-action="profile" aria-label="My profile" title="My profile">${esc(data.user.name.split(/\s+/).map((x)=>x[0]).join("").slice(0,2).toUpperCase())}</button></div></header>
      <main class="workspace-content"><div class="workspace-heading" id="overview"><div><div class="portal-kicker"><span></span> JACOH APPAREL — ${isOwner?"OWNER":"STAFF"}</div><h1>DASHBOARD</h1><p>${isOwner?"Your store activity at a glance.":`${esc(data.user.name)} · your staff workspace.`}</p></div><button class="workspace-primary" type="button" data-action="jump-orders">VIEW ORDERS <span>↗</span></button></div><div class="transaction-sync-tools"><label>TRANSACTIONS <select data-transaction-scope aria-label="Choose live or demo transactions"><option value="live"${isDemo ? "" : " selected"}>Live &amp; cash on delivery</option><option value="demo"${isDemo ? " selected" : ""}>Demo / test payments</option></select></label><button class="panel-link" type="button" data-action="refresh-dashboard">REFRESH ↻</button><span data-sync-status role="status">Updated ${esc(dateTime(data.generatedAt))} · auto refresh every 15 seconds</span><p>${isDemo ? "DEMO DATA — simulated payments only. No real money collected." : "LIVE DATA — confirmed online payments and cash-on-delivery orders. Test payments are shown in the Demo view."}</p></div><div id="workspace-message" class="portal-message" role="status" aria-live="polite"></div><div id="workspace-form-slot" class="workspace-form-slot" hidden></div>
      <section class="metric-grid" aria-label="Live business metrics">${statCard(isDemo ? "DEMO ORDER VALUE" : "ORDER VALUE",money(metric.grossSales),isDemo ? "Simulated payments · not revenue" : "Confirmed online payments / COD due","₱")}${statCard("ORDERS",metric.orders,isDemo ? "Confirmed demo orders" : "Confirmed online / COD orders","↗")}${statCard("CUSTOMERS",metric.customers,"Customers with orders","♙")}${isOwner ? statCard("INQUIRIES",metric.inquiries,"Awaiting resolution","!") : statCard("PRODUCTS",data.products.length,"Active listings","⬡")}</section>
      ${isOwner ? `<div class="dashboard-grid dashboard-grid-main"><section class="dashboard-panel sales-panel" id="reports"><div class="panel-heading"><div><div class="eyebrow">ORDER VALUE OVERVIEW</div><h2>${isDemo ? "Demo transactions" : "Online &amp; COD performance"}</h2></div><button type="button" class="panel-link" data-action="download-report">DOWNLOAD CSV ↗</button></div><div class="sales-total"><strong>${money(metric.grossSales)}</strong></div>${chartMarkup(data.dailyRevenue)}<div class="chart-foot"><span>LAST 30 DAYS AVAILABLE IN CSV</span><span>${isDemo ? "DEMO VALUE · NO REAL PAYMENT" : "ONLINE PAID / COD DUE"}</span><span>PHP</span></div></section><section class="dashboard-panel quick-panel"><div class="panel-heading"><div><div class="eyebrow">TOP ORDERED PRODUCTS</div><h2>By order quantity</h2></div><a href="#orders" class="panel-link">VIEW ORDERS ↗</a></div>${topProducts}</section></div>` : ""}
      <section class="dashboard-panel table-panel" id="orders"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">${isOwner?"ADMIN / STORE ACTIVITY":"STAFF / STORE ACTIVITY"}</div><h2>RECENT ORDERS</h2></div><div class="table-tools"><input type="search" data-dashboard-search placeholder="Search orders" aria-label="Search orders" /></div></div><div class="order-filters" role="group" aria-label="Filter orders"><button class="active" type="button" data-order-filter="all">ALL</button><button type="button" data-order-filter="to_pack">TO PACK</button><button type="button" data-order-filter="processing">PROCESSING</button><button type="button" data-order-filter="completed">COMPLETED</button></div><div class="table-scroll"><table><thead><tr><th>ORDER</th><th>PIECE</th><th>CUSTOMER</th><th>TOTAL</th><th>STATUS</th><th>UPDATE</th></tr></thead><tbody>${orderRows(data.orders)}</tbody></table></div><div class="panel-footnote">ORDERS AND INVENTORY UPDATE LIVE</div></section>
      ${productCatalogPanel(data)}
      <div class="dashboard-grid dashboard-grid-secondary"><section class="dashboard-panel table-panel active-products-panel" id="products"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">ACTIVE LISTINGS</div><h2>PRODUCTS</h2></div></div><div class="table-scroll"><table><thead><tr><th>PIECE</th><th>PRICE</th><th>ON HAND</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${productRows(data.products, data.access.canManageProducts)}</tbody></table></div><div class="panel-footnote">PRODUCT RECORDS AND STOCK ARE SAVED IN THE DATABASE</div></section></div>
      ${`<section class="dashboard-panel table-panel owner-inventory" id="inventory"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">NETWORK-WIDE STOCK</div><h2>INVENTORY WATCH</h2></div>${data.access.canManageProducts ? `<button class="panel-link" type="button" data-action="restock-pick">RECEIVE STOCK ↗</button>` : ""}</div><div class="inventory-list">${lowStockRows}</div></section>`}
      <section class="dashboard-panel table-panel module-panel" id="archived-products"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INVENTORY / ARCHIVE</div><h2>INACTIVE PRODUCTS</h2></div></div><div class="table-scroll"><table><thead><tr><th>PIECE</th><th>PRICE</th><th>ON HAND</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${archivedProductRows(data.archivedProducts || [], data.access.canManageProducts)}</tbody></table></div><div class="panel-footnote">MANAGE ACTIVE / INACTIVE STATUS FROM THE PRODUCT PAGE.</div></section>
      ${isOwner ? `${customersPanel(data.customers, data.customerAccounts || [], data.transactionScope)}${stockPanel(data.stockMovements)}${inquiryPanel(data.inquiries)}` : ""}${ownerModules}${isOwner ? storeSettingsPanel(data.storeSettings) : ""}${placeholderPanels(data.access)}${profilePanel(data.access.profile)}
      <footer class="workspace-footer"><span>JACOH / OPERATIONS</span><span>LIVE DATABASE · ${esc(data.user.accountType.toUpperCase())} ACCOUNT</span><a href="/">BACK TO SHOP ↑</a></footer></main></div></div>`;
  }

  async function route() {
    const rawPath = window.location.pathname.replace(/\/+$/, "") || "/";
    const adminPath = rawPath.match(/^\/(owner|seller|staff)(?:\/(.*))?$/);
    const pathname = adminPath ? "/" + adminPath[1] : rawPath;
    const title = titles[pathname];
    if (!title) { document.body.classList.remove("portal-active"); root.hidden = true; return; }
    document.body.classList.add("portal-active"); root.hidden = false; document.title = title;
    if (pathname === "/sign-in" || pathname === "/sign-up") {
      root.innerHTML = authPage(pathname === "/sign-up");
      try {
        await api.csrf();
        const session = await api.request("/api/auth/me");
        if (session.user.accountType === "owner") window.location.replace("/owner");
        else if (session.user.accountType === "seller") window.location.replace("/seller");
        else window.location.replace("/");
      } catch (error) { if (error.status !== 401) notify(error.message); }
      if (pathname === "/sign-in" && new URLSearchParams(location.search).get("reset") === "complete") notify("Password updated. Sign in with your new password.");
      return;
    }
    if (pathname === "/forgot-password" || pathname === "/reset-password") {
      root.innerHTML = passwordRecoveryPage(pathname === "/reset-password");
      return;
    }
    root.innerHTML = `<main class="auth-layout"><section class="auth-panel"><div class="auth-card"><h2>LOADING WORKSPACE</h2><p>Checking your account…</p></div></section></main>`;
    try {
      const { access } = await api.request("/api/admin/access");
      if (pathname !== access.home && pathname !== "/seller") { window.location.replace(access.home + "?access=denied#overview"); return; }
      const data = await api.request(dashboardPath());
      transactionScope = data.transactionScope;
      dashboardData = data;
      root.innerHTML = dashboard(data);
      selectWorkspacePanel(location.hash.slice(1) || adminPath?.[2] || "overview");
      if (new URLSearchParams(location.search).get("access") === "denied") {
        history.replaceState(null, "", data.access.home + "#overview");
        notify("Access denied", "workspace-message");
      }
    } catch (error) {
      if (error.status === 401) { window.location.replace("/sign-in"); return; }
      root.innerHTML = `<main class="auth-layout"><section class="auth-panel"><div class="auth-card"><h2>WORKSPACE UNAVAILABLE</h2><p>${esc(error.message)}</p><a class="auth-submit" href="/sign-in">RETURN TO SIGN IN</a></div></section></main>`;
    }
  }

  root.addEventListener("submit", async (event) => {
    const requestReset = event.target.closest("[data-password-reset-request]");
    if (requestReset) {
      event.preventDefault(); if (!requestReset.reportValidity()) return;
      const submit = requestReset.querySelector("[type=submit]"); submit.disabled = true;
      try {
        const result = await api.request("/api/auth/password-reset", { method: "POST", body: JSON.stringify({ email: requestReset.elements.email.value }) });
        notify(result.message || "If a customer account exists for that email, reset instructions are on the way.");
        requestReset.reset();
      } catch (error) { notify(error.message); }
      finally { submit.disabled = false; }
      return;
    }
    const confirmReset = event.target.closest("[data-password-reset-confirm]");
    if (confirmReset) {
      event.preventDefault(); if (!confirmReset.reportValidity()) return;
      if (confirmReset.elements.newPassword.value !== confirmReset.elements.confirmPassword.value) {
        notify("Those passwords do not match."); confirmReset.elements.confirmPassword.focus(); return;
      }
      const submit = confirmReset.querySelector("[type=submit]"); submit.disabled = true;
      try {
        await api.request("/api/auth/password-reset/confirm", { method: "POST", body: JSON.stringify({ token: confirmReset.elements.token.value, newPassword: confirmReset.elements.newPassword.value }) });
        window.location.assign("/sign-in?reset=complete");
      } catch (error) { notify(error.message); submit.disabled = false; }
      return;
    }
    const form = event.target.closest("[data-auth-form]");
    if (!form) return;
    event.preventDefault(); if (!form.reportValidity()) return;
    if (form.dataset.authForm === "signup" && form.elements.password.value !== form.elements.confirmPassword.value) { notify("Those passwords do not match."); form.elements.confirmPassword.focus(); return; }
    const submit = form.querySelector("[type=submit]"); submit.disabled = true;
    try {
      const data = form.dataset.authForm === "login"
        ? await api.request("/api/auth/login", { method: "POST", body: JSON.stringify({ email: form.elements.email.value, password: form.elements.password.value, remember: form.elements.remember.checked }) })
        : await api.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ name: form.elements.name.value, email: form.elements.email.value, password: form.elements.password.value }) });
      const next = new URLSearchParams(location.search).get("next");
      window.location.assign(data.user?.accountType === "customer" && ["/customer-inquiries", "/account", "/account?tab=settings", "/account?tab=orders", "/?checkout=1"].includes(next) ? next : data.redirect);
    } catch (error) { form.elements.password.value = ""; notify(error.message); submit.disabled = false; }
  });

  function applyWorkspaceFilters() {
    const term = (root.querySelector("[data-dashboard-search]")?.value || "").trim().toLowerCase();
    const status = root.querySelector("[data-order-filter].active")?.dataset.orderFilter || "all";
    root.querySelectorAll("[data-order-row]").forEach((row) => {
      row.hidden = (status !== "all" && row.dataset.status !== status) || !row.dataset.searchRow.toLowerCase().includes(term);
    });
    const accountTerm = (root.querySelector("[data-customer-account-search]")?.value || "").trim().toLowerCase();
    const accounts = [...root.querySelectorAll("[data-customer-account-row]")];
    accounts.forEach((row) => { row.hidden = !row.dataset.searchRow.toLowerCase().includes(accountTerm); });
    const empty = root.querySelector("[data-customer-search-empty]");
    if (empty) empty.hidden = !accounts.length || accounts.some((row) => !row.hidden);
  }

  async function refreshDashboard(message, selectedPanel, { background = false } = {}) {
    if (!dashboardData) return;
    const openForm = root.querySelector("#workspace-form-slot");
    if (background && (document.hidden || dashboardRequests || root.dataset.activeWorkspacePanel === "store-settings" || (openForm && !openForm.hidden) || root.querySelector("input:focus,select:focus,textarea:focus"))) return;
    const version = ++dashboardSequence;
    const navigationVersion = workspaceNavigationSequence;
    dashboardRequests++;
    try {
      const data = await api.request(dashboardPath());
      if (version !== dashboardSequence) return;
      // Navigation and view state may change while the data request is in flight.
      const currentPanel = (navigationVersion === workspaceNavigationSequence && selectedPanel) || root.dataset.activeWorkspacePanel || "overview";
      const state = {
        productFilters: Object.fromEntries(["productSearch","productCategory","productStatus","productSort"].map(name => [name, root.querySelector('#product-catalog [name="' + name + '"]')?.value || ""])),
        settingsTab: root.querySelector("[data-settings-tab].active")?.dataset.settingsTab || "profile",
        search: root.querySelector("[data-dashboard-search]")?.value || "",
        accountSearch: root.querySelector("[data-customer-account-search]")?.value || "",
        filter: root.querySelector("[data-order-filter].active")?.dataset.orderFilter || "all",
        olap: [...(root.querySelector("[data-olap-filter-form]")?.elements || [])].filter((field) => field.name).map((field) => [field.name, field.value]),
        scroll: root.querySelector(".workspace-main")?.scrollTop || 0,
        windowScroll: window.scrollY,
        tables: [...root.querySelectorAll(".table-scroll")].map((table) => table.scrollLeft)
      };
      transactionScope = data.transactionScope;
      dashboardData = data;
      ++olapSequence;
      ++olapCubeSequence;
      olapData = null;
      olapCubeData = null;
      root.innerHTML = dashboard(data);
      root.dataset.olapInitialized = "false";
      root.dataset.olapCubeInitialized = "false";
      for (const [name, value] of state.olap) {
        const field = root.querySelector("[data-olap-filter-form]")?.elements.namedItem(name);
        if (field) field.value = value;
      }
      const search = root.querySelector("[data-dashboard-search]");
      if (search) search.value = state.search;
      const accountSearch = root.querySelector("[data-customer-account-search]");
      if (accountSearch) accountSearch.value = state.accountSearch;
      root.querySelectorAll("[data-order-filter]").forEach((button) => { button.classList.toggle("active", button.dataset.orderFilter === state.filter); });
      for (const [name,value] of Object.entries(state.productFilters)) {
        const field = root.querySelector('#product-catalog [name="' + name + '"]');
        if (field && value) field.value = value;
      }
      selectWorkspacePanel(currentPanel, false, true);
      root.querySelector('[data-settings-tab="' + state.settingsTab + '"]')?.click();
      applyWorkspaceFilters();
      const main = root.querySelector(".workspace-main");
      if (main) main.scrollTop = state.scroll;
      window.scrollTo(0, state.windowScroll);
      root.querySelectorAll(".table-scroll").forEach((table, index) => { table.scrollLeft = state.tables[index] || 0; });
      if (message) notify(message, "workspace-message");
    } catch (error) {
      if (version !== dashboardSequence) return;
      if (error.status === 401) { window.location.replace("/sign-in"); return; }
      const sync = root.querySelector("[data-sync-status]");
      if (sync) sync.textContent = "Refresh failed. Retrying automatically.";
      if (!background) throw error;
    } finally { dashboardRequests--; }
  }

  root.addEventListener("submit", async (event) => {
    const settingsForm = event.target.closest("[data-settings-form]");
    if (settingsForm) {
      event.preventDefault();
      if (dashboardData?.access.role !== "owner" || !settingsForm.reportValidity()) return;
      const section = settingsForm.dataset.settingsForm;
      const settings = structuredClone(dashboardData.storeSettings);
      settings._section = section;
      const values = Object.fromEntries(new FormData(settingsForm).entries());
      if (section === "profile") settings.profile = { ...values };
      if (section === "payments") settings.payments = Object.fromEntries(Object.keys(paymentNames).map(key => [key, settingsForm.elements.namedItem(key).checked]));
      if (section === "delivery") settings.couriers = [...settingsForm.querySelectorAll("[data-courier-row]")].map(row => ({
        name: row.querySelector('[name="name"]').value, shippingFee: Number(row.querySelector('[name="shippingFee"]').value), estimatedDays: Number(row.querySelector('[name="estimatedDays"]').value)
      }));
      if (section === "receipt") settings.receipt = { ...values, lowStockThreshold: Number(values.lowStockThreshold), freeShippingMinimum: Number(values.freeShippingMinimum) };
      const button = settingsForm.querySelector('[type="submit"]'); button.disabled = true;
      try {
        const result = await api.request("/api/admin/store-settings", { method: "PUT", body: JSON.stringify(settings) });
        dashboardData.storeSettings = result.settings;
        await refreshDashboard("Store settings saved.", "store-settings");
        root.querySelector('[data-settings-tab="' + section + '"]')?.click();
      } catch (error) { notify(error.message, "workspace-message"); }
      finally { if (button.isConnected) button.disabled = false; }
      return;
    }
    const cubeForm = event.target.closest("[data-cube-form]");
    if (cubeForm) {
      event.preventDefault();
      if (!cubeForm.reportValidity()) return;
      readCubeControls();
      olapCubeState.rowPage = 1;
      olapCubeState.columnPage = 1;
      await loadOlapCube();
      return;
    }
    const olapForm = event.target.closest("[data-olap-filter-form]");
    if (olapForm) { event.preventDefault(); if (olapForm.reportValidity()) await loadOlap(false); return; }
    const form = event.target.closest("[data-workspace-form]");
    if (!form) return;
    event.preventDefault(); if (!form.reportValidity()) return;
    if (!dashboardData?.access.forms.includes(form.dataset.workspaceForm)) { selectWorkspacePanel("overview", true); notify("Access denied", "workspace-message"); return; }
    const submit = form.querySelector('[type="submit"]'); if (submit) submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      if (form.dataset.workspaceForm === "stock") {
        const product = dashboardData.products.find(item => item.variants.some(variant => variant.id === values.variantId));
        if (!product) throw new Error("Choose a product variant.");
        await api.request("/api/products/" + encodeURIComponent(product.id) + "/stock", { method: "POST", body: JSON.stringify({ variantId: values.variantId, quantity: Number(values.quantity), reference: values.reference }) });
        await refreshDashboard("Stock received and recorded.", "stock-records"); return;
      }
      if (form.dataset.workspaceForm === "product-create" || form.dataset.workspaceForm === "product-edit") {
        const variants = [...form.querySelectorAll("[data-product-variant]")].map(row => ({
          id: row.dataset.variantId || undefined,
          color: row.querySelector('[name="variantColor"]').value,
          size: row.querySelector('[name="variantSize"]').value,
          hex: row.querySelector('[name="variantHex"]').value,
          sku: row.querySelector('[name="variantSku"]').value,
          stock: Number(row.querySelector('[name="variantStock"]').value),
          expectedStock: row.dataset.variantId ? Number(row.dataset.originalStock) : undefined
        }));
        const product = { name: values.name, category: values.category, price: Number(values.price), costPrice: Number(values.costPrice), image: values.image, description: values.description, status: values.status, variants, expectedUpdatedAt: form.dataset.updatedAt };
        const editing = form.dataset.workspaceForm === "product-edit";
        await api.request(editing ? "/api/products/" + encodeURIComponent(form.dataset.recordId) : "/api/products", { method: editing ? "PUT" : "POST", body: JSON.stringify(product) });
        await refreshDashboard("Product saved.", "products");
        return;
      }
      if (form.dataset.workspaceForm === "password") {
        if (values.newPassword !== values.confirmPassword) { notify("Those passwords do not match.", "workspace-message"); form.elements.confirmPassword.focus(); return; }
        await api.request("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword: values.currentPassword, newPassword: values.newPassword }) });
        window.location.assign("/sign-in"); return;
      }
      if (form.dataset.workspaceForm === "invite") {
        const created = await api.request("/api/staff", { method: "POST", body: JSON.stringify({ name: values.name, email: values.email }) });
        showOneTimeCredentials(created);
        await refreshDashboard("Staff account created.", "staff"); showOneTimeCredentials(created); return;
      }
      if (form.dataset.workspaceForm === "inquiry-reply") {
        await api.request(`/api/inquiries/${encodeURIComponent(form.dataset.recordId)}`, { method: "PATCH", body: JSON.stringify({ response: values.response, status: values.status }) });
        await refreshDashboard("Inquiry update saved.", "inquiries"); return;
      }
      if (form.dataset.workspaceForm === "inquiry-create") {
        await api.request("/api/inquiries", { method: "POST", body: JSON.stringify({ name: values.name, email: values.email, subject: values.subject, message: values.message, productId: values.productId || undefined }) });
        await refreshDashboard("Inquiry saved.", "inquiries"); return;
      }
      if (form.dataset.workspaceForm === "customer-suspension") {
        const permanent = values.suspensionType === "permanent";
        await api.request(`/api/customer-accounts/${encodeURIComponent(form.dataset.recordId)}`, { method: "PATCH", body: JSON.stringify({ action: "suspend", permanent, durationDays: permanent ? undefined : Number(values.durationDays), reason: values.reason }) });
        await refreshDashboard(permanent ? "Customer account permanently suspended." : "Customer account temporarily suspended.", "customers"); return;
      }
    } catch (error) { notify(error.message, "workspace-message"); }
    finally { if (submit?.isConnected) submit.disabled = false; }
  });

  root.addEventListener("change", (event) => {
    const field = event.target;
    if (!field.closest("[data-cube-form]")) return;
    const name = field.name;
    if (name === "cubeScope") {
      olapCubeState.scope = field.value;
      olapCubeState.from = "";
      olapCubeState.to = "";
      olapCubeState.slice = null;
      olapCubeState.dice = {};
      olapCubeState.drill = [];
      olapCubeState.rowPage = 1;
      olapCubeState.columnPage = 1;
      void loadOlapCubeMeta();
      return;
    }
    if (name === "cubeRows" || name === "cubeColumns") {
      const axis = name === "cubeRows" ? "rows" : "columns";
      const levelKey = axis === "rows" ? "rowLevel" : "columnLevel";
      olapCubeState[axis] = field.value;
      olapCubeState[levelKey] = cubeDimension(field.value)?.levels?.[0]?.id || "";
      olapCubeState.drill = olapCubeState.drill.filter((item) => item.axis !== axis);
      olapCubeState.rowPage = 1;
      olapCubeState.columnPage = 1;
      renderCubeBreadcrumbs();
      return;
    }
    if (name === "cubeTimeLevel") olapCubeState.timeLevel = field.value;
    if (name === "cubeMeasure") olapCubeState.measure = field.value;
    if (name === "cubeBreakdown") {
      olapCubeState.breakdown = field.value;
      olapCubeState.breakdownLevel = cubeDimension(field.value)?.levels?.[0]?.id || "";
    }
    if (name === "sliceDimension" || name === "sliceLevel") {
      olapCubeState.slice = null;
      const form = field.closest("[data-cube-form]");
      const dimensionId = form.elements.namedItem("sliceDimension").value;
      const levelSelect = form.elements.namedItem("sliceLevel");
      const levels = cubeDimension(dimensionId)?.levels || [];
      const selectedLevel = name === "sliceLevel" ? levelSelect.value : levels[0]?.id || "";
      fillCubeSelect(levelSelect, levels.map((item) => ({ value: item.id, label: item.label })), selectedLevel);
      form.elements.namedItem("sliceValue").innerHTML = '<option value="">Choose a slice value</option>';
      void loadCubeSliceOptions();
      return;
    }
    if (field.matches("[data-cube-dice-dimension]")) updateCubeDiceCount();
  });

  root.addEventListener("click", async (event) => {
    const cubeButton = event.target.closest("[data-cube-action]");
    if (cubeButton && cubeButton.dataset.cubeAction !== "run") {
      event.preventDefault();
      try { await handleCubeAction(cubeButton); }
      catch (error) { const status = root.querySelector("[data-cube-status]"); if (status) status.textContent = error.message; }
      return;
    }
    const button = event.target.closest("[data-action]"); if (!button) return;
    const action = button.dataset.action;
    if (dashboardData && !dashboardData.access.actions.includes(action)) { selectWorkspacePanel("overview", true); notify("Access denied", "workspace-message"); return; }
    try {
      if (action === "profile") { selectWorkspacePanel("profile", true); return; }
      if (action === "logout") { await api.request("/api/auth/logout", { method: "POST", body: "{}" }); window.location.assign("/"); return; }
      if (action === "refresh-dashboard") { await refreshDashboard("Transaction data refreshed."); return; }
      if (action === "jump-orders") { selectWorkspacePanel("orders", true); return; }
      if (action === "close-form") { closeWorkspaceForm(); return; }
      if (action === "copy-credentials") {
        const text = `Email: ${button.dataset.email}\nTemporary password: ${button.dataset.password}`;
        if (!navigator.clipboard?.writeText) return notify("Clipboard access is unavailable. Copy the details from this one-time card.", "workspace-message");
        await navigator.clipboard.writeText(text); notify("One-time account details copied.", "workspace-message"); return;
      }
      if (action === "download-report") { await refreshDashboard(); downloadReport(); return; }
      if (action === "refresh-olap") { await loadOlap(true); return; }
      if (action === "download-olap-report") { downloadOlapReport(); return; }
      if (action === "restock-pick" || action === "restock") { openStockForm(button.dataset.id || ""); return; }
      if (action === "edit-product") { openProductForm(button.dataset.id); return; }
      if (action === "archive-product") {
        if (!window.confirm("Archive this product from the storefront? Past order records will remain.")) return;
        await api.request(`/api/products/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE", body: "{}" }); await refreshDashboard("Product archived.", "inventory"); return;
      }
      if (action === "restore-product") {
        await api.request(`/api/products/${encodeURIComponent(button.dataset.id)}/restore`, { method: "POST", body: "{}" }); await refreshDashboard("Product restored to the active catalog.", "inventory"); return;
      }
      if (action === "add-product") { openProductForm(); return; }
      if (action === "change-password") { openPasswordForm(); return; }
      if (action === "invite-staff") { openInviteForm(); return; }
      if (action === "reset-staff-password") {
        if (!window.confirm("Replace this staff member's password and revoke their active sessions? Their current access will stop immediately.")) return;
        const reset = await api.request(`/api/staff/${button.dataset.id}/reset-password`, { method: "POST", body: "{}" });
        showOneTimeCredentials(reset, "STAFF PASSWORD RESET");
        await refreshDashboard("Staff password reset. Save the one-time password securely.", "staff"); showOneTimeCredentials(reset, "STAFF PASSWORD RESET"); return;
      }
      if (action === "toggle-staff") {
        const enabled = button.dataset.active !== "true";
        if (!window.confirm(`${enabled ? "Enable" : "Disable"} this staff account? ${enabled ? "" : "Their active sessions will be revoked."}`)) return;
        await api.request(`/api/staff/${button.dataset.id}`, { method: "PATCH", body: JSON.stringify({ active: enabled }) }); await refreshDashboard(enabled ? "Staff account enabled." : "Staff account disabled."); return;
      }
      if (action === "suspend-customer") { openCustomerSuspension(button.dataset.id); return; }
      if (action === "enable-customer" || action === "clear-expired-suspension") {
        await api.request(`/api/customer-accounts/${encodeURIComponent(button.dataset.id)}`, { method: "PATCH", body: JSON.stringify({ action: "enable" }) });
        await refreshDashboard(action === "enable-customer" ? "Customer account re-enabled." : "Expired suspension record cleared; account remains enabled.", "customers"); return;
      }
      if (action === "reply-inquiry") { openInquiryForm(button.dataset.id); return; }
      if (action === "new-inquiry") { openInquiryForm(); return; }
    } catch (error) { notify(error.message, "workspace-message"); }
  });

  root.addEventListener("change", async (event) => {
    if (event.target.closest("#product-catalog")) applyProductFilters();
    const scope = event.target.closest("[data-transaction-scope]");
    if (scope) {
      const previous = transactionScope;
      transactionScope = scope.value;
      try {
        await refreshDashboard("Showing " + (scope.value === "demo" ? "demo transactions." : "live and cash-on-delivery transactions."));
        try { localStorage.setItem("jacoh-transaction-scope", transactionScope); } catch { /* Session preference still works. */ }
      } catch (error) {
        transactionScope = previous;
        const current = root.querySelector("[data-transaction-scope]");
        if (current) current.value = previous;
        notify(error.message, "workspace-message");
      }
      return;
    }
    const suspensionType = event.target.closest('[name="suspensionType"]');
    if (suspensionType) {
      const durationField = root.querySelector("[data-suspension-duration]");
      if (durationField) { const temporary = suspensionType.value === "temporary"; durationField.hidden = !temporary; durationField.querySelector("input").required = temporary; }
      return;
    }
    const status = event.target.closest("[data-order-status]");
    if (status && status.value) {
      const [nextStatus, cancelledBy] = status.value.split(":");
      if (cancelledBy === "customer" && !window.confirm("The customer's account will be suspended for 3 months. Continue?")) { status.value = ""; return; }
      try {
        const result = await api.request(`/api/orders/${encodeURIComponent(status.dataset.orderStatus)}/status`, { method: "PATCH", body: JSON.stringify({ status: nextStatus, ...(cancelledBy ? { cancelledBy } : {}) }) });
        await refreshDashboard(result.customerSuspended ? "Order cancelled. The customer's account is suspended for 3 months." : "Order status updated.");
      }
      catch (error) { notify(error.message, "workspace-message"); }
    }
  });
  root.addEventListener("click", (event) => {
    if (event.target.closest("[data-add-product-variant]")) {
      if (!dashboardData?.access.canManageProducts) return;
      const list = root.querySelector("[data-product-variant-list]");
      if (list) list.insertAdjacentHTML("beforeend", variantEditorRow(dashboardData.productOptions.defaults.variant, dashboardData.productOptions.defaults.variant));
      updateProductStockTotal(); return;
    }
    const removeVariant = event.target.closest("[data-remove-product-variant]");
    if (removeVariant) {
      if (!dashboardData?.access.canManageProducts) return;
      removeVariant.closest("[data-product-variant]").remove(); updateProductStockTotal(); return;
    }
    const settingsTab = event.target.closest("[data-settings-tab]");
    if (settingsTab) {
      const selected = settingsTab.dataset.settingsTab;
      root.querySelectorAll("[data-settings-tab]").forEach(button => { button.classList.toggle("active", button === settingsTab); button.setAttribute("aria-selected", String(button === settingsTab)); });
      root.querySelectorAll("[data-settings-section]").forEach(section => { section.hidden = section.dataset.settingsSection !== selected; });
      return;
    }
    if (event.target.closest("[data-settings-edit]")) {
      const form = root.querySelector('[data-settings-form="profile"]');
      form.querySelectorAll("input,select").forEach(field => { field.readOnly = false; field.disabled = false; });
      form.querySelector("[data-settings-edit]").hidden = true;
      form.querySelector("[data-settings-save]").hidden = false;
      return;
    }
    if (event.target.closest("[data-add-courier]")) {
      const list = root.querySelector("[data-courier-list]");
      const row = document.createElement("div");
      row.className = "table-scroll"; row.dataset.courierRow = "";
      row.innerHTML = '<label class="auth-field">COURIER<input name="name" required maxlength="100" /></label><label class="auth-field">SHIPPING FEE (₱)<input name="shippingFee" type="number" min="0" step="0.01" required /></label><label class="auth-field">ESTIMATED DAYS<input name="estimatedDays" type="number" min="0" step="1" required /></label><button type="button" class="panel-link" data-remove-courier>REMOVE ↗</button>';
      list.append(row); return;
    }
    const removeCourier = event.target.closest("[data-remove-courier]");
    if (removeCourier) { removeCourier.closest("[data-courier-row]").remove(); return; }
    const filter = event.target.closest("[data-order-filter]");
    if (filter) {
      root.querySelectorAll("[data-order-filter]").forEach((item) => item.classList.toggle("active", item === filter));
      applyWorkspaceFilters();
    }
    const navLink = event.target.closest("[data-workspace-nav]");
    const panelLink = event.target.closest('a[href^="#"]');
    if (navLink || (panelLink && root.contains(panelLink))) {
      event.preventDefault();
      selectWorkspacePanel(navLink?.dataset.workspaceNav || panelLink.hash.slice(1), true);
    }
  });
  root.addEventListener("input", (event) => {
    if (event.target.closest("#product-catalog")) applyProductFilters();
    if (event.target.matches('[name="variantStock"]')) updateProductStockTotal();
    if (event.target.matches("[data-dashboard-search],[data-customer-account-search]")) applyWorkspaceFilters();
  });
  setInterval(() => { void refreshDashboard(null, null, { background: true }); }, 15000);
  window.addEventListener("focus", () => { void refreshDashboard(null, null, { background: true }); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refreshDashboard(null, null, { background: true });
  });
  window.addEventListener("hashchange", () => { if (dashboardData) selectWorkspacePanel(location.hash.slice(1) || "overview"); });
  window.addEventListener("popstate", route);
  route();
})();
