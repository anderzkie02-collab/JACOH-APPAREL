(() => {
  const root = document.getElementById("portal-root");
  const titles = { "/sign-in": "Account access — JACOH Apparel", "/sign-up": "Create account — JACOH Apparel", "/forgot-password": "Reset customer password — JACOH Apparel", "/reset-password": "Choose a new password — JACOH Apparel", "/seller": "Staff Portal — JACOH Apparel", "/staff": "Staff Portal — JACOH Apparel", "/owner": "Admin Portal — JACOH Apparel" };
  // Label every dynamically rendered table so narrow panels can stack fields accessibly.
  // Attribute updates do not retrigger this child-list observer.
  function fitWorkspaceTables() {
    root.querySelectorAll(".workspace-content .table-scroll table").forEach((table) => {
      if (table.closest("#analytics")) return;
      table.classList.add("portal-fit-table");
      const headers = Array.from(table.tHead?.rows[0]?.cells || [], (cell) => cell.textContent.trim());
      Array.from(table.tBodies).forEach((body) => Array.from(body.rows).forEach((row) => {
        let column = 0;
        Array.from(row.cells).forEach((cell) => {
          if (!cell.hasAttribute("data-label") && cell.colSpan === 1) cell.dataset.label = headers[column] || "";
          column += cell.colSpan;
        });
      }));
    });
  }
  if (root) new MutationObserver(fitWorkspaceTables).observe(root, { childList: true, subtree: true });
  const api = window.JacohAPI;
  let dashboardData = null;
  let orderHistoryPage = 1;
  let salesHistoryPage = 1;
  let activityData = null;
  let activityFilters = { page: 1, search: "", module: "", role: "" };
  let activityRequestSequence = 0;
  let ownerReportData = null;
  let reportRequestSequence = 0;
  let reportFilters = { period: "all", value: "", breakdown: "date", yearOptions: [], currentMonth: "", currentYear: "", from: "", to: "" };
  let pendingWalkInSaleDraft = null;
  let olapCubeMeta = null;
  let olapCubeData = null;
  let olapCubeSequence = 0;
  let olapCubeState = {
    from: "", to: "", rows: "time", columns: "channel", measure: "orderValue",
    slice: null, dice: {}, breakdown: "product", timeLevel: "year", rowLevel: "year",
    columnLevel: "channel", breakdownLevel: "category", drill: [], rowPage: 1, columnPage: 1
  };
  let transactionScope = null;
  let activeInventoryTab = "inventory-list";
  try {
    const saved = localStorage.getItem("jacoh-transaction-scope");
    if (saved === "live" || saved === "demo") transactionScope = saved;
  } catch { /* Keep the server default when local storage is unavailable. */ }
  let dashboardSequence = 0;
  let dashboardRequests = 0;
  let dashboardChangeCheckInFlight = false;
  let dashboardPeriodSequence = 0;
  let workspaceNavigationSequence = 0;
  let dashboardPeriod = "today";
  let globalSearchTimer = 0;
  let globalSearchSequence = 0;
  function dashboardPath() {
    return "/api/dashboard?" + new URLSearchParams({ period: dashboardPeriod }).toString();
  }
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 }).format(Number(value) || 0).replace("PHP", "₱").replace(/\s/g, "");
  const date = (value) => value ? new Intl.DateTimeFormat("en-PH", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Manila" }).format(new Date(value)) : "—";
  const dateTime = (value) => value ? new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(new Date(value)) : "—";
  const logo = () => `<a class="workspace-logo" href="/" aria-label="JACOH Apparel home"><span class="wordmark-icon" aria-hidden="true">J<span>A</span></span><span class="wordmark-copy"><strong>JACOH</strong><small>OPERATIONS</small></span></a>`;
  function notify(message, id = "portal-message") {
    const node = document.getElementById(id) || document.getElementById("workspace-message");
    if (!node) return;
    node.textContent = message; node.classList.add("visible");
    clearTimeout(notify.timer); notify.timer = setTimeout(() => node.classList.remove("visible"), 5200);
  }

  const workspaceTargets = {
    overview: ["#owner-dashboard", "#staff-dashboard"],
    products: ["#product-catalog"],
    inventory: ["#inventory"],
    sales: ["#sales"],
    profile: ["#profile"],
    "store-settings": ["#store-settings"],
    orders: ["#orders"],
    customers: ["#customers"],
    staff: ["#staff"],
    inquiries: ["#inquiries"],
    activity: ["#activity"],
    reports: ["#reports", "#analytics"],
  };
  const workspaceDescriptions = {
    inventory: "Review stock on hand and receive inventory.",
    orders: "Review customer orders and update their fulfillment status.",
    customers: "Review customer history from completed store activity.",
    staff: "Manage Portal Users and Staff access.",
    products: "Review product listings.",
    sales: "Review online and in-store transactions.",
    profile: "Your account details.",
    "store-settings": "Store configuration.",
    inquiries: "Review customer messages and save a response.",
    activity: "Review the Owner audit trail.",
    reports: "Review completed sales, gross profit, inventory health and staff performance.",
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
  async function uploadProfilePhoto(file) {
    const status = root.querySelector("[data-profile-photo-status]");
    const form = root.querySelector('#profile form[data-workspace-form="profile-update"]');
    const submit = form?.querySelector("[type=submit]");
    if (status) { status.className = "image-drop-status"; status.textContent = "Uploading…"; }
    if (submit) submit.disabled = true;
    try {
      const blob = await shrinkImage(file);
      const result = await api.request("/api/admin/profile/photo", { method: "PUT", headers: { "Content-Type": blob.type }, body: blob });
      const preview = root.querySelector("[data-profile-photo-preview]");
      const placeholder = root.querySelector("[data-profile-photo-placeholder]");
      if (preview) { preview.src = result.path; preview.hidden = false; }
      if (placeholder) placeholder.hidden = true;
      if (status) status.textContent = "Profile photo saved.";
      if (dashboardData?.access?.profile) dashboardData.access.profile.photoUrl = result.path;
    } catch (error) {
      if (status) { status.className = "image-drop-status error"; status.textContent = error.message || "Photo upload failed."; }
    } finally { if (submit) submit.disabled = false; }
  }
  document.addEventListener("dragover", (event) => { const zone = event.target.closest?.("[data-image-zone]"); if (zone) { event.preventDefault(); zone.classList.add("over"); } });
  document.addEventListener("dragleave", (event) => { event.target.closest?.("[data-image-zone]")?.classList.remove("over"); });
  document.addEventListener("drop", (event) => {
    const zone = event.target.closest?.("[data-image-zone]"); if (!zone) return;
    event.preventDefault(); zone.classList.remove("over");
    const file = event.dataTransfer?.files?.[0]; if (file) uploadProductImage(zone, file);
  });
  document.addEventListener("change", (event) => {
    const input = event.target;
    if (input.matches?.("[data-profile-photo-file]")) {
      const file = input.files?.[0]; if (file) uploadProfilePhoto(file);
      input.value = "";
      return;
    }
    if (!input.matches?.("[data-image-file]")) return;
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
  const supplierAddressCache = { indexPromise: null, areas: new Map() };
  function loadSupplierLocations() {
    if (!supplierAddressCache.indexPromise) supplierAddressCache.indexPromise = fetch("/locations/index.json", { cache: "force-cache" }).then((response) => {
      if (!response.ok) throw new Error("Address list is unavailable.");
      return response.json();
    });
    return supplierAddressCache.indexPromise;
  }
  function supplierProvinceOptions(index) {
    const options = [];
    for (const region of index.regions) {
      for (const province of region.provinces) options.push(province);
      if (region.name === "National Capital Region (NCR)") options.push({ code: region.code, name: "Metro Manila", metro: true });
      else options.push(...region.independent);
    }
    return options;
  }
  async function loadSupplierArea(code) {
    if (!supplierAddressCache.areas.has(code)) {
      supplierAddressCache.areas.set(code, fetch("/locations/areas/" + encodeURIComponent(code) + ".json", { cache: "force-cache" }).then((response) => {
        if (!response.ok) throw new Error("Address area is unavailable.");
        return response.json();
      }));
    }
    return supplierAddressCache.areas.get(code);
  }
  function supplierAddressField(name, label, listId, value = "", disabled = false) {
    return `<label class="workspace-form-field"><span>${esc(label)}</span><input type="text" name="${name}" data-supplier-location="${name}" list="${listId}" value="${esc(value)}" autocomplete="off" required ${disabled ? "disabled" : ""} /><datalist id="${listId}"></datalist></label>`;
  }
  function setSupplierDatalist(list, rows, valueOf, labelOf) {
    list.innerHTML = rows.map((row) => `<option value="${esc(labelOf(row))}" data-code="${esc(valueOf(row))}"></option>`).join("");
  }
  async function initializeSupplierAddress(form, supplier) {
    const province = form.elements.province, city = form.elements.city, barangay = form.elements.barangay;
    const provinceCode = form.elements.provinceCode, cityCode = form.elements.cityCode, barangayCode = form.elements.barangayCode;
    const provinceList = form.querySelector("#supplier-provinces"), cityList = form.querySelector("#supplier-cities"), barangayList = form.querySelector("#supplier-barangays");
    const status = form.querySelector("[data-supplier-address-status]");
    let currentBarangays = [];
    let provinceRequest = 0, cityRequest = 0;
    let index, options;
    const enableManualAddress = () => {
      form.dataset.addressFallback = "true";
      provinceCode.value = ""; cityCode.value = ""; barangayCode.value = "";
      [province, city, barangay].forEach((field) => { field.disabled = false; });
      provinceList.replaceChildren(); cityList.replaceChildren(); barangayList.replaceChildren();
      status.textContent = "The PSA address list could not be loaded. Enter the province, city or municipality, and barangay manually.";
    };
    try {
      index = await loadSupplierLocations();
      options = supplierProvinceOptions(index);
      setSupplierDatalist(provinceList, options, (row) => row.code, (row) => row.name);
      if (supplier?.province || supplier?.provinceCode) {
        const selectedProvince = options.find((row) => (supplier.provinceCode && row.code === supplier.provinceCode) || (!supplier.provinceCode && row.name === supplier.province));
        if (selectedProvince) {
          province.value = selectedProvince.name;
          provinceCode.value = selectedProvince.code;
          const region = index.regions.find((row) => row.code === selectedProvince.code && row.name === "National Capital Region (NCR)");
          const area = region ? { cities: region.independent } : await loadSupplierArea(selectedProvince.code);
          const cities = area.cities || [];
          setSupplierDatalist(cityList, cities, (row) => row.code, (row) => row.name);
          city.disabled = false;
          const selectedCity = cities.find((row) => (supplier.cityCode && row.code === supplier.cityCode) || (!supplier.cityCode && row.name === supplier.city));
          if (selectedCity) {
            city.value = selectedCity.name;
            cityCode.value = selectedCity.code;
            const cityArea = region ? await loadSupplierArea(selectedCity.code) : area;
            const cityRecord = cityArea.cities.find((row) => row.code === selectedCity.code);
            const barangays = cityRecord?.barangays || [];
            currentBarangays = barangays;
            setSupplierDatalist(barangayList, barangays, (row) => row[0], (row) => row[1]);
            barangay.disabled = false;
            const selectedBarangay = barangays.find((row) => (supplier.barangayCode && row[0] === supplier.barangayCode) || (!supplier.barangayCode && row[1] === supplier.barangay));
            if (selectedBarangay) { barangay.value = selectedBarangay[1]; barangayCode.value = selectedBarangay[0]; }
          }
        }
      }
      status.textContent = "Locations: Philippine Statistics Authority PSGC, June 2026.";
    } catch {
      enableManualAddress();
      return;
    }
    province.addEventListener("input", async () => {
      const request = ++provinceRequest;
      ++cityRequest;
      provinceCode.value = ""; city.value = ""; cityCode.value = ""; city.disabled = true;
      barangay.value = ""; barangayCode.value = ""; barangay.disabled = true; currentBarangays = [];
      cityList.replaceChildren(); barangayList.replaceChildren();
      const selected = options.find((row) => row.name.toLocaleLowerCase() === province.value.trim().toLocaleLowerCase());
      if (!selected) return;
      province.value = selected.name; provinceCode.value = selected.code;
      try {
        const region = index.regions.find((row) => row.code === selected.code && row.name === "National Capital Region (NCR)");
        const area = region ? { cities: region.independent } : await loadSupplierArea(selected.code);
        if (request !== provinceRequest || provinceCode.value !== selected.code) return;
        setSupplierDatalist(cityList, area.cities || [], (row) => row.code, (row) => row.name);
        city.disabled = false;
      } catch { enableManualAddress(); }
    });
    city.addEventListener("input", async () => {
      const request = ++cityRequest;
      cityCode.value = ""; barangay.value = ""; barangayCode.value = ""; barangay.disabled = true; barangayList.replaceChildren();
      const selectedProvince = options.find((row) => row.code === provinceCode.value);
      if (!selectedProvince) return;
      try {
        const region = index.regions.find((row) => row.code === selectedProvince.code && row.name === "National Capital Region (NCR)");
        const area = region ? { cities: region.independent } : await loadSupplierArea(selectedProvince.code);
        if (request !== cityRequest || provinceCode.value !== selectedProvince.code) return;
        const selectedCity = (area.cities || []).find((row) => row.name.toLocaleLowerCase() === city.value.trim().toLocaleLowerCase());
        if (!selectedCity) return;
        city.value = selectedCity.name; cityCode.value = selectedCity.code;
        const cityArea = region ? await loadSupplierArea(selectedCity.code) : area;
        if (request !== cityRequest || cityCode.value !== selectedCity.code) return;
        const cityRecord = cityArea.cities.find((row) => row.code === selectedCity.code);
        currentBarangays = cityRecord?.barangays || [];
        setSupplierDatalist(barangayList, currentBarangays, (row) => row[0], (row) => row[1]);
        barangay.disabled = false;
      } catch { enableManualAddress(); }
    });
    barangay.addEventListener("input", () => {
      barangayCode.value = "";
      const selected = currentBarangays.find((row) => row[1].toLocaleLowerCase() === barangay.value.trim().toLocaleLowerCase());
      if (selected) { barangay.value = selected[1]; barangayCode.value = selected[0]; }
    });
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
  function openOrderDeliveryForm(orderId, nextStatus = "", requiresTracking = false) {
    const order = (dashboardData?.orders || []).find(item => item.id === orderId);
    if (!order) return notify("That online order could not be found.", "workspace-message");
    const couriers = [...(dashboardData.orderCourierOptions || [])];
    const currentCourier = order.courierName || order.logisticsName || "";
    if (currentCourier && !couriers.some(item => item.value === currentCourier)) couriers.unshift({ value: currentCourier, label: currentCourier + " · current" });
    const fields = selectField("courierName", "COURIER", couriers, currentCourier, true) +
      formField("trackingNumber", "TRACKING NUMBER", { value: order.trackingNumber || "", maxlength: dashboardData.orderTrackingNumberMaxLength, required: requiresTracking });
    openWorkspaceForm(
      "orders", "order-delivery",
      requiresTracking ? "MARK ORDER SHIPPED" : "CHANGE ORDER COURIER",
      requiresTracking ? "Choose the configured courier and enter its tracking number before shipping." : "Courier choices come from Store Settings > Delivery. Courier details lock when the order is shipped.",
      fields,
      requiresTracking ? "MARK SHIPPED" : "SAVE COURIER"
    );
    const form = root.querySelector('[data-workspace-form="order-delivery"]');
    if (form) { form.dataset.recordId = orderId; form.dataset.nextStatus = nextStatus; }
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
    openWorkspaceForm("inventory", "stock", "RECEIVE STOCK", "Select the exact size and color receiving stock. Existing stock records are retained.", fields, "SAVE RECEIPT");
    if (!choices.length) root.querySelector('[data-workspace-form] [type="submit"]').disabled = true;
  }
  function openProductForm(productId = "") {
    const item = productId ? [...dashboardData.products, ...(dashboardData.archivedProducts || [])].find(product => product.id === productId) : null;
    if (productId && !item) return notify("That product could not be found.");
    const options = dashboardData.productOptions;
    const defaults = options.defaults;
    const variants = item ? item.variants.map(variant => ({ ...variant, hex: item.colors.find(color => color.name === variant.color)?.hex || defaults.variant.hex })) : [defaults.variant];
    const supplierChoices = [{ value: "", label: "Select supplier" }, ...(dashboardData.suppliers || []).filter((supplier) => supplier.active).map((supplier) => ({ value: supplier.id, label: supplier.name }))];
    const fields = formField("name", "PRODUCT NAME", { value: item?.name || "", maxlength: 160 }) +
      selectField("supplierId", "SUPPLIER", supplierChoices, item?.supplierId || "") +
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
    if (!supplierChoices.some((supplier) => supplier.value)) root.querySelector('#workspace-form-slot [type="submit"]').disabled = true;
    updateProductStockTotal();
  }
  function openPasswordForm() {
    selectWorkspacePanel("profile", true);
    root.querySelector('#profile [name="currentPassword"]')?.focus({ preventScroll: true });
  }
  function openInviteForm() {
    const fields = `${formField("name", "FULL NAME", { maxlength: 120, autocomplete: "name" })}${formField("email", "EMAIL", { type: "email", maxlength: 254, autocomplete: "email", placeholder: "staff@example.com" })}${formField("phone", "PHONE NUMBER", { type: "tel", maxlength: 16, autocomplete: "tel", placeholder: "09XXXXXXXXX" })}`;
    openWorkspaceForm("staff", "invite", "ADD STAFF", "Role: Staff. Can handle sales and orders. View-only access to products and inventory.", fields, "ADD STAFF");
  }
  function openPortalUserForm(userId) {
    const item = (dashboardData?.portalUsers || []).find((row) => String(row.id) === String(userId));
    if (!item) return notify("That portal user could not be found.", "workspace-message");
    const fields = `${formField("name", "FULL NAME", { value: item.name, maxlength: 120, autocomplete: "name" })}${formField("phone", "PHONE NUMBER", { type: "tel", value: item.phone || "", maxlength: 16, autocomplete: "tel", placeholder: "09XXXXXXXXX", required: false })}`;
    openWorkspaceForm("staff", "portal-user-edit", "EDIT PORTAL USER", "Update this account’s name and phone number.", fields, "SAVE CHANGES");
    const form = root.querySelector("#workspace-form-slot form");
    if (form) form.dataset.recordId = String(item.id);
  }
  function openInquiryForm(inquiryId = "") {
    const item = inquiryId ? dashboardData?.inquiries.find((row) => String(row.id) === String(inquiryId)) : null;
    if (inquiryId && !item) return notify("That inquiry could not be found.");
    if (item) {
      openWorkspaceForm("inquiries", "inquiry-reply", `REPLY TO ${item.name}`, "Saving a reply records who replied and when and marks this inquiry as Replied.", textareaField("response", "RESPONSE", item.response || "", "Write a response to keep with this inquiry.", true), "SAVE REPLY");
      root.querySelector("[data-workspace-form]").dataset.recordId = item.id;
      return;
    }
    const productOptions = [{ value: "", label: "General / unassigned" }, ...(dashboardData?.products || []).map((product) => ({ value: product.id, label: product.name }))];
    const fields = `${formField("name", "CUSTOMER NAME", { maxlength: 120 })}${formField("email", "CUSTOMER EMAIL", { type: "email", maxlength: 254 })}${selectField("productId", "RELATED PRODUCT (OPTIONAL)", productOptions, "", false)}${formField("subject", "SUBJECT", { maxlength: 180 })}${textareaField("message", "MESSAGE", "", "Inquiry details")}`;
    openWorkspaceForm("inquiries", "inquiry-create", "NEW INQUIRY", "Save an inquiry record in this workspace. Email delivery is not configured.", fields, "SAVE INQUIRY");
  }
  function openWalkInCustomerForm() {
    const fields = formField("name", "FULL NAME", { maxlength: 120, autocomplete: "name" }) +
      '<label class="workspace-form-field"><span>PHONE NUMBER</span><input type="tel" name="phone" inputmode="numeric" pattern="[0-9]{11}" minlength="11" maxlength="11" placeholder="11-digit contact number" required /></label>' +
      formField("email", "EMAIL (OPTIONAL)", { type: "email", maxlength: 254, autocomplete: "email", required: false, placeholder: "customer@example.com" }) +
      textareaField("deliveryAddress", "DELIVERY ADDRESS", "", "Street, barangay, city, and province", true, 255);
    openWorkspaceForm("customers", "walk-in-customer", "ADD WALK-IN CUSTOMER", "Save a walk-in customer profile for sales records.", fields, "SAVE CUSTOMER");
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
  function reportBreakdownTable(rows) {
    if (!rows.length) return '<tr><td colspan="4" class="empty-table">No rows for this selection.</td></tr>';
    return rows.map(row => '<tr><td>' + esc(row.label) + '</td><td>' + esc(Number(row.unitsSold) || 0) +
      '</td><td>' + esc(money(row.revenue)) + '</td><td>' + esc(money(row.grossProfit)) + '</td></tr>').join("");
  }
  function reportMetricCards(data) {
    if (!data?.metrics) return '<p class="empty-table">Loading report data…</p>';
    const metrics = data.metrics;
    return '<div class="metric-grid">' +
      statCard("SALES REVENUE", money(metrics.revenue), "Completed online and walk-in sales", "₱") +
      statCard(metrics.estimatedSales ? "ESTIMATED GROSS PROFIT" : "GROSS PROFIT", money(metrics.grossProfit),
        "Completed sales excluding approved refunds", "↗") +
      (metrics.refundAmount > 0 ? statCard("Refund Amount", money(metrics.refundAmount), "Approved refunds", "₱") : "") +
      statCard("COMPLETED SALES", Number(metrics.completedSales) || 0, "Delivered orders and walk-in sales", "▤") +
      statCard("UNITS SOLD", Number(metrics.unitsSold) || 0, "Units in completed sales", "⬡") +
      '</div>';
  }
  function reportChart(rows, breakdownLabel) {
    if (!rows.length) return '<p class="empty-table">No sales rows for this selection.</p>';
    const granularity = breakdownLabel === "Month" ? "month" : breakdownLabel === "Year" ? "year" : "day";
    const maxLabel = rows.length > 4 ? 12 : 20;
    const values = rows.map(row => {
      const fullLabel = String(row.label || row.key || "");
      const dayLabel = breakdownLabel === "Date" && /^\d{4}-\d{2}-\d{2}$/.test(fullLabel)
        ? new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(fullLabel + "T00:00:00Z"))
        : fullLabel;
      const characters = Array.from(dayLabel);
      const label = characters.length > maxLabel ? characters.slice(0, maxLabel - 1).join("") + "…" : dayLabel;
      return { day: row.key, label, tooltipLabel: fullLabel, revenue: row.revenue };
    });
    return dashboardSalesChart(values, breakdownLabel, granularity, "Sales by " + breakdownLabel);
  }
  function reportTopPerformers(rows) {
    if (!rows.length) return '<p class="empty-table">Top performers appear after completed sales.</p>';
    return rows.map((row, index) => '<div class="stock-alert"><span class="alert-number">' +
      String(index + 1).padStart(2, "0") + '</span><div><strong>' + esc(row.productName) +
      '</strong><small>' + esc(Number(row.unitsSold) || 0) + ' units · ' + esc(money(row.revenue)) + '</small></div></div>').join("");
  }
  function reportInventoryRows(rows) {
    if (!rows.length) return '<tr><td colspan="5" class="empty-table">No active inventory variants.</td></tr>';
    return rows.map(row => '<tr><td>' + esc(row.productName) + '</td><td>' + esc(row.sku) + '</td><td>' +
      esc(row.size) + ' / ' + esc(row.color) + '</td><td>' + esc(Number(row.stock) || 0) + '</td><td>' +
      esc(row.status) + '</td></tr>').join("");
  }
  function reportStaffRows(rows) {
    if (!rows.length) return '<tr><td colspan="3" class="empty-table">No staff sales recorded for this period.</td></tr>';
    return rows.map(row => '<tr><td>' + esc(row.staff) + '</td><td>' + esc(Number(row.sales) || 0) +
      '</td><td>' + esc(money(row.revenue)) + '</td></tr>').join("");
  }
  function reportsPanelMarkup(data) {
    const current = data || {};
    const inventoryRows = current.inventoryRows || [];
    const breakdownOptions = current.breakdownOptions || dashboardData?.reportBreakdowns || [];
    const periodOptions = current.periodOptions || dashboardData?.reportPeriodOptions || [];
    const period = current.period || reportFilters.period || "all";
    const periodValue = current.periodValue || reportFilters.value || "";
    const yearOptions = (current.yearOptions || reportFilters.yearOptions || []).map(year => String(year));
    const currentMonth = current.currentMonth || reportFilters.currentMonth || "";
    const currentYear = String(current.currentYear || reportFilters.currentYear || yearOptions[yearOptions.length - 1] || "");
    const monthValue = period === "month" ? periodValue : currentMonth;
    const yearValue = period === "year" ? periodValue : currentYear;
    const breakdown = current.breakdown || reportFilters.breakdown || "date";
    const health = current.inventoryHealth || null;
    const monthControl = formField("reportMonth", "MONTH", { type: "month", value: monthValue, required: true })
      .replace('<label class="workspace-form-field">', '<label class="workspace-form-field" data-report-month-control' + (period === "month" ? "" : " hidden") + '>');
    const yearControl = selectField("reportYear", "YEAR", yearOptions.map(year => ({ value: year, label: year })), yearValue, true)
      .replace('<label class="workspace-form-field">', '<label class="workspace-form-field" data-report-year-control' + (period === "year" ? "" : " hidden") + '>');
    const customControl = (name, label, value) => formField(name, label, { type: "date", value, required: true })
      .replace('<label class="workspace-form-field">', '<label class="workspace-form-field" data-report-custom-control' + (period === "custom" ? "" : " hidden") + '>');
    return '<section class="dashboard-panel sales-panel">' +
      '<div class="panel-heading"><div><div class="eyebrow">OWNER / SALES REPORT</div><h2>Completed sales</h2></div>' +
      '<div><button type="button" class="panel-link" data-action="print-report">PRINT ↗</button> ' +
      '<button type="button" class="panel-link" data-action="download-report">EXPORT CSV ↗</button></div></div>' +
      '<div class="product-catalog-filters">' +
      selectField("reportPeriod", "PERIOD", periodOptions, period, true) + monthControl + yearControl +
      customControl("reportFrom", "FROM", reportFilters.from || "") + customControl("reportTo", "TO", reportFilters.to || "") +
      selectField("reportBreakdown", "BREAKDOWN", breakdownOptions, breakdown, true) + '</div>' +
      '<p class="panel-footnote" data-report-range-hint role="status" hidden></p>' +
      reportMetricCards(current) +
      '<div class="panel-footnote">' + (current.period === "all" ? "All completed sales" : current.from && current.to ? esc(date(current.from) + " – " + date(current.to)) : "Select a report period.") + '</div>' +
      (current.metrics?.estimatedSales ? '<p class="panel-footnote">Gross profit includes estimated costs for generated historical sales. Original costs remain unchanged.</p>' :
        current.metrics?.revenue > 0 && current.metrics?.grossProfit === 0 ? '<p class="panel-footnote">Gross profit is zero when recorded costs equal sales. Older online orders may use the current product cost when FIFO cost was not recorded.</p>' : "") +
      '</section>' +
      '<div class="dashboard-grid dashboard-grid-secondary">' +
      '<section class="dashboard-panel sales-panel"><div class="panel-heading"><div><div class="eyebrow">SALES BY BREAKDOWN</div><h2>' +
      esc(current.breakdownLabel || "Date") + '</h2></div></div>' +
      reportChart(current.chartRows || [], current.breakdownLabel || "Date") +
      '<div class="chart-foot"><span>REVENUE BY ' + esc(String(current.breakdownLabel || "Date").toUpperCase()) + '</span><span>PHP</span></div></section>' +
      '<section class="dashboard-panel quick-panel"><div class="panel-heading"><div><div class="eyebrow">TOP PERFORMERS</div><h2>By sales revenue</h2></div></div>' +
      reportTopPerformers(current.topPerformers || []) + '</section></div>' +
      '<section class="dashboard-panel table-panel"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">SALES BREAKDOWN</div><h2>Units, revenue and gross profit</h2></div></div>' +
      '<div class="table-scroll"><table><thead><tr><th>GROUP</th><th>UNITS SOLD</th><th>REVENUE</th><th>GROSS PROFIT</th></tr></thead><tbody>' +
      reportBreakdownTable(current.breakdownRows || []) + '</tbody></table></div></section>' +
      '<section class="dashboard-panel table-panel"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INVENTORY HEALTH</div><h2>Current stock position</h2></div>' +
      '<button type="button" class="panel-link" data-action="export-inventory-report">EXPORT INVENTORY CSV ↗</button></div>' +
      (health ? '<div class="metric-grid">' + statCard("TOTAL UNITS IN STOCK", Number(health.totalUnits) || 0, "Active product variants", "⬡") +
      statCard("LOW-STOCK VARIANTS", Number(health.lowStockCount) || 0, "At or below the Store Settings threshold", "↓") +
      statCard("OUT-OF-STOCK VARIANTS", Number(health.outOfStockCount) || 0, "Active variants with no units", "×") + '</div>' : '<p class="empty-table">Loading inventory health…</p>') +
      '<details class="report-stock-details"><summary>VIEW PRODUCT STOCK LIST <small>' + inventoryRows.length.toLocaleString("en-PH") + ' variants</small></summary>' +
      '<div class="table-scroll"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>SIZE / COLOR</th><th>UNITS</th><th>STATUS</th></tr></thead><tbody>' +
      reportInventoryRows(inventoryRows) + '</tbody></table></div></details></section>' +
      '<section class="dashboard-panel table-panel"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">STAFF PERFORMANCE</div><h2>Walk-in sales by staff member</h2></div></div>' +
      '<div class="table-scroll"><table><thead><tr><th>STAFF</th><th>SALES COUNT</th><th>WALK-IN REVENUE</th></tr></thead><tbody>' +
      reportStaffRows(current.staffPerformance || []) + '</tbody></table></div></section>';
  }
  async function loadOwnerReport() {
    if (dashboardData?.access.role !== "owner" || root.dataset.activeWorkspacePanel !== "reports") return;
    const panel = root.querySelector("#reports");
    const periodField = panel?.querySelector('[name="reportPeriod"]');
    const monthField = panel?.querySelector('[name="reportMonth"]');
    const yearField = panel?.querySelector('[name="reportYear"]');
    const fromField = panel?.querySelector('[name="reportFrom"]');
    const toField = panel?.querySelector('[name="reportTo"]');
    const breakdownField = panel?.querySelector('[name="reportBreakdown"]');
    if (periodField) reportFilters.period = periodField.value || "all";
    if (breakdownField) reportFilters.breakdown = breakdownField.value || "date";
    const monthControl = panel?.querySelector("[data-report-month-control]");
    const yearControl = panel?.querySelector("[data-report-year-control]");
    if (monthControl) monthControl.hidden = reportFilters.period !== "month";
    if (yearControl) yearControl.hidden = reportFilters.period !== "year";
    panel?.querySelectorAll("[data-report-custom-control]").forEach(control => { control.hidden = reportFilters.period !== "custom"; });
    if (reportFilters.period === "custom") {
      reportFilters.from = fromField?.value || "";
      reportFilters.to = toField?.value || "";
    }
    const sequence = ++reportRequestSequence;
    const rangeHint = panel?.querySelector("[data-report-range-hint]");
    const incompleteRange = reportFilters.period === "custom" && (!reportFilters.from || !reportFilters.to || reportFilters.from > reportFilters.to);
    if (rangeHint) {
      rangeHint.hidden = !incompleteRange;
      rangeHint.textContent = incompleteRange ? "Choose a valid From and To date to update the report." : "";
    }
    if (incompleteRange) return;
    reportFilters.value = reportFilters.period === "year" ? yearField?.value || reportFilters.currentYear || ""
      : reportFilters.period === "month" ? monthField?.value || reportFilters.currentMonth || "" : "";
    const query = new URLSearchParams({
      period: reportFilters.period,
      value: reportFilters.value,
      breakdown: reportFilters.breakdown
    });
    if (reportFilters.period === "custom") {
      query.set("from", reportFilters.from);
      query.set("to", reportFilters.to);
    }
    try {
      const data = await api.request("/api/reports?" + query.toString());
      if (sequence !== reportRequestSequence) return;
      ownerReportData = data;
      reportFilters = {
        period: data.period,
        value: data.periodValue,
        breakdown: data.breakdown,
        yearOptions: data.yearOptions || [],
        currentMonth: data.currentMonth || "",
        currentYear: data.currentYear || "",
        from: reportFilters.from || "",
        to: reportFilters.to || ""
      };
      const currentPanel = root.querySelector("#reports");
      if (currentPanel) currentPanel.innerHTML = reportsPanelMarkup(data);
    } catch (error) {
      if (sequence === reportRequestSequence) notify(error.message, "workspace-message");
    }
  }
  function recordReportActivity(action, report, period) {
    return api.request("/api/activity", { method: "POST", body: JSON.stringify({ action, report, period }) })
      .catch((error) => { if (error.status !== 401) notify("The report action could not be added to Activity.", "workspace-message"); });
  }
  function downloadReport() {
    const data = ownerReportData;
    if (!data) return notify("Report data is not ready yet.", "workspace-message");
    const rows = data.breakdownRows || [];
    if (!rows.length) return notify("No rows to export for this selection.", "workspace-message");
    const csvRows = [
      ["Group", "Units sold", "Revenue (PHP)", "Gross profit (PHP)"],
      ...rows.map(row => [row.label, row.unitsSold, row.revenue, row.grossProfit])
    ];
    const csv = "\uFEFF" + csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "jacoh-sales-report-" + data.from + "-to-" + data.to + "-" + data.breakdown + ".csv";
    link.click();
    void recordReportActivity("export", "sales", data.from + " to " + data.to);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("The selected sales breakdown CSV has been downloaded.", "workspace-message");
  }
  function downloadInventoryReport() {
    const rows = ownerReportData?.inventoryRows || [];
    const csvRows = [
      ["Product", "SKU", "Category", "Size", "Color", "Units in stock", "Status"],
      ...rows.map(row => [row.productName, row.sku, row.category, row.size, row.color, row.stock, row.status])
    ];
    const csv = "\uFEFF" + csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "jacoh-inventory-health-" + new Date().toISOString().slice(0, 10) + ".csv";
    link.click();
    void recordReportActivity("export", "inventory", ownerReportData?.to ? "Current inventory as of " + ownerReportData.to : "Current inventory");
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("The current inventory CSV has been downloaded.", "workspace-message");
  }
  function printOwnerReport() {
    const data = ownerReportData;
    if (!data) return notify("Report data is not ready yet.", "workspace-message");
    const printWindow = window.open("", "_blank");
    if (!printWindow) return notify("Allow pop-ups to print this report.", "workspace-message");
    void recordReportActivity("print", "sales", data.from + " to " + data.to);
    const summary = data.metrics || {};
    const breakdownRows = (data.breakdownRows || []).map(row => '<tr><td>' + esc(row.label) + '</td><td>' +
      esc(Number(row.unitsSold) || 0) + '</td><td>' + esc(money(row.revenue)) + '</td><td>' +
      esc(money(row.grossProfit)) + '</td></tr>').join("") || '<tr><td colspan="4">No rows for this selection.</td></tr>';
    const staffRows = (data.staffPerformance || []).map(row => '<tr><td>' + esc(row.staff) + '</td><td>' +
      esc(Number(row.sales) || 0) + '</td><td>' + esc(money(row.revenue)) + '</td></tr>').join("");
    const performerRows = (data.topPerformers || []).map(row => '<tr><td>' + esc(row.productName) + '</td><td>' +
      esc(Number(row.unitsSold) || 0) + '</td><td>' + esc(money(row.revenue)) + '</td></tr>').join("");
    const inventoryRows = (data.inventoryRows || []).map(row => '<tr><td>' + esc(row.productName) + '</td><td>' +
      esc(row.sku) + '</td><td>' + esc(row.size) + ' / ' + esc(row.color) + '</td><td>' +
      esc(Number(row.stock) || 0) + '</td><td>' + esc(row.status) + '</td></tr>').join("");
    const inventoryHealth = data.inventoryHealth || {};
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>JACOH Sales Report</title>' +
      '<style>@page{size:A4;margin:16mm}body{font:14px Arial,sans-serif;color:#111;margin:0}h1{font-size:22px;margin:0 0 8px}h2{font-size:15px;margin:24px 0 8px}p{color:#555}table{width:100%;border-collapse:collapse;margin:10px 0 22px}th,td{padding:7px;border:1px solid #ccc;text-align:left}th{background:#eee}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.metric{border:1px solid #ccc;padding:10px}.metric strong{display:block;margin-top:5px}</style>' +
      '</head><body><main><h1>JACOH Sales Report</h1><p>' + esc(date(data.from)) + ' – ' + esc(date(data.to)) +
      ' · ' + esc(data.breakdownLabel) + '</p><div class="metrics"><div class="metric">Sales revenue<strong>' + esc(money(summary.revenue)) +
      '</strong></div><div class="metric">Gross profit<strong>' + esc(money(summary.grossProfit)) +
      '</strong></div><div class="metric">Refund Amount<strong>' + esc(money(summary.refundAmount)) +
      '</strong></div><div class="metric">Completed sales<strong>' + esc(Number(summary.completedSales) || 0) +
      '</strong></div><div class="metric">Units sold<strong>' + esc(Number(summary.unitsSold) || 0) +
      '</strong></div></div><h2>Sales breakdown</h2><table><thead><tr><th>Group</th><th>Units sold</th><th>Revenue</th><th>Gross profit</th></tr></thead><tbody>' +
      breakdownRows + '</tbody></table><h2>Staff performance</h2><table><thead><tr><th>Staff</th><th>Sales count</th><th>Walk-in revenue</th></tr></thead><tbody>' +
      (staffRows || '<tr><td colspan="3">No staff sales recorded for this period.</td></tr>') +
      '</tbody></table><h2>Top performers</h2><table><thead><tr><th>Product</th><th>Units sold</th><th>Revenue</th></tr></thead><tbody>' +
      (performerRows || '<tr><td colspan="3">No top performers for this period.</td></tr>') +
      '</tbody></table><h2>Inventory health</h2><p>Total units: ' + esc(Number(inventoryHealth.totalUnits) || 0) +
      ' · Low-stock variants: ' + esc(Number(inventoryHealth.lowStockCount) || 0) +
      ' · Out-of-stock variants: ' + esc(Number(inventoryHealth.outOfStockCount) || 0) +
      '</p><table><thead><tr><th>Product</th><th>SKU</th><th>Size / color</th><th>Units</th><th>Status</th></tr></thead><tbody>' +
      (inventoryRows || '<tr><td colspan="5">No active inventory variants.</td></tr>') +
      '</tbody></table></main></body></html>';
    printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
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
    if (!["none", ...dims.map((item) => item.id)].includes(olapCubeState.columns)) olapCubeState.columns = "channel";
    fillCubeSelect(form.elements.namedItem("cubeRows"), rowOptions, olapCubeState.rows);
    fillCubeSelect(form.elements.namedItem("cubeColumns"), columnOptions, olapCubeState.columns);
    fillCubeSelect(form.elements.namedItem("cubeMeasure"), Object.entries(meta.measures || {}).map(([value, item]) => ({ value, label: item.label })), olapCubeState.measure);
    fillCubeSelect(form.elements.namedItem("cubeBreakdown"), dimensionOptions, olapCubeState.breakdown);
    fillCubeSelect(form.elements.namedItem("cubeTimeLevel"), (cubeDimension("time")?.levels || []).map((item) => ({ value: item.id, label: item.label })), olapCubeState.timeLevel);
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
    renderCubeBreadcrumbs();
  }
  function readCubeControls() {
    const panel = root.querySelector("#analytics");
    const form = panel?.querySelector("[data-cube-form]");
    if (!form) return;
    const value = (name) => form.elements.namedItem(name)?.value || "";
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
    const params = new URLSearchParams({ mode: "options", dimension: dimensionId, level: levelId });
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
      const params = new URLSearchParams({ mode: "meta" });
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
      breakdown: olapCubeState.breakdown,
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
      statCard("SALES VALUE", cubeValue(totals.orderValue), "Eligible online and walk-in sales", "₱"),
      statCard("TRANSACTIONS", Number(totals.transactions || 0).toLocaleString("en-PH"), "Distinct transactions in this sub-cube", "↗"),
      statCard("ITEMS SOLD", Number(totals.itemsSold || 0).toLocaleString("en-PH"), "Quantity from sale lines", "▤"),
      statCard("CUSTOMERS", Number(totals.customers || 0).toLocaleString("en-PH"), "Distinct recorded customers", "♙")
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
      : "Updated " + dateTime(data.generatedAt) + " · " + data.from + " to " + data.to + " · Online and Walk-in transactions.";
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
      ["JACOH OLAP CUBE EXPLORER"], ["Generated", data.generatedAt], ["Transactions", "Online and Walk-in"],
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
    const nextLevel = dimension.levels[levelIndex + 1]?.id;
    if (!nextLevel) return;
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
      from: olapCubeMeta?.range?.earliest || "", to: olapCubeMeta?.range?.latest || "",
      rows: "time", columns: "channel", measure: "orderValue", slice: null, dice: {},
      breakdown: "product", timeLevel: "year", rowLevel: "year", columnLevel: "channel",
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
  function selectWorkspacePanel(requestedId, updateUrl = false, preserveScroll = false) {
    const access = dashboardData?.access;
    if (!access) return;
    const legacyStockRecordsRoute = requestedId === "stock-records";
    requestedId = access.aliases[requestedId] || requestedId;
    const denied = !access.panels.includes(requestedId);
    if (denied) {
      requestedId = "overview";
      history.replaceState(null, "", access.home + "#overview");
    }
    const links = [...root.querySelectorAll("[data-workspace-nav]")];
    const activeLink = links.find((link) => link.dataset.workspaceNav === requestedId);
    const panelId = (activeLink || requestedId === "profile") && Object.prototype.hasOwnProperty.call(workspaceTargets, requestedId) ? requestedId : "overview";
    if (requestedId === "inventory") setInventoryTab(legacyStockRecordsRoute ? "stock-received" : "inventory-list");
    const formSlot = root.querySelector("#workspace-form-slot");
    if (formSlot?.dataset.panel && formSlot.dataset.panel !== panelId) closeWorkspaceForm();
    if (root.dataset.activeWorkspacePanel !== panelId) ++workspaceNavigationSequence;
    root.dataset.activeWorkspacePanel = panelId;
    const visibleNodes = new Set((workspaceTargets[panelId] || []).flatMap((selector) => [...root.querySelectorAll(selector)]));
    const managedNodes = new Set(Object.values(workspaceTargets).flat().flatMap((selector) => [...root.querySelectorAll(selector)]));
    managedNodes.forEach((node) => { node.hidden = !visibleNodes.has(node); });
    root.querySelectorAll(".dashboard-grid").forEach((grid) => {
      if (managedNodes.has(grid)) return;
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
      heading.querySelector("h1").textContent = (requestedId === "profile" ? "My Profile" : panelId === "overview" && root.dataset.workspaceRole === "staff" ? "Today's Work" : activeLink?.dataset.workspaceLabel || "Dashboard").toUpperCase();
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
    if (panelId === "activity" && root.dataset.workspaceRole === "owner") void loadActivity();
    else activityRequestSequence++;
    if (denied) notify("Access denied", "workspace-message");
    if (panelId === "reports" && root.dataset.workspaceRole === "owner") void loadOwnerReport();
    if (panelId === "reports" && root.dataset.workspaceRole === "owner" && root.dataset.olapCubeInitialized !== "true") {
      root.dataset.olapCubeInitialized = "true";
      if (typeof loadOlapCubeMeta === "function") void loadOlapCubeMeta();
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
  function openRefundPhoto(id, orderId) {
    if (!/^\d+$/.test(String(id))) return;
    const dialog = document.createElement("dialog");
    dialog.className = "refund-photo-dialog";
    dialog.setAttribute("aria-labelledby", "refund-photo-title");
    dialog.innerHTML = '<div class="refund-photo-heading"><div><div class="eyebrow">CUSTOMER REQUEST</div><h2 id="refund-photo-title">Product photo</h2><p></p></div><button type="button" class="table-action" data-close-photo autofocus>CLOSE ×</button></div><div class="refund-photo-image"><img alt="Uploaded product photo" /><p hidden>Photo could not be loaded.</p></div>';
    dialog.querySelector(".refund-photo-heading p").textContent = "Order " + String(orderId || "");
    const image = dialog.querySelector("img");
    image.addEventListener("error", () => { image.hidden = true; dialog.querySelector(".refund-photo-image p").hidden = false; }, { once: true });
    image.src = "/api/admin/refunds/" + encodeURIComponent(id) + "/photo";
    dialog.querySelector("[data-close-photo]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    root.append(dialog); dialog.showModal();
  }
  function refundRequestsMarkup(requests = []) {
    const rows = requests.map(r => `<tr><td>${esc(r.orderId)}</td><td>${esc(r.customerName)}</td><td>${esc(r.categoryLabel)}</td><td>${esc(r.reason)}</td><td>${r.hasPhoto ? `<button type="button" class="table-action" data-action="view-refund-photo" data-id="${esc(r.id)}" data-order="${esc(r.orderId)}">VIEW PHOTO ↗</button>` : "—"}</td><td>${money(r.amount)}</td><td>${esc(r.status)}${r.payoutConfirmedAt ? " · payout confirmed" : ""}</td><td>${r.status === "pending" ? `<button class="table-action" data-action="review-refund" data-id="${esc(r.id)}" data-decision="approved">APPROVE</button> <button class="table-action" data-action="review-refund" data-id="${esc(r.id)}" data-decision="rejected">REJECT</button>` : r.status === "approved" && !r.payoutConfirmedAt ? `<button class="table-action" data-action="confirm-refund-payout" data-id="${esc(r.id)}">CONFIRM PAYOUT</button>` : "—"}</td></tr>`).join("");
    return `<section class="dashboard-panel table-panel refund-requests-panel"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER REQUESTS</div><h2>Refund requests</h2></div></div><p class="panel-footnote">Approval deducts the full order from net sales. Stock stays unchanged. Arrange the payout separately, then confirm its reference.</p><div class="table-scroll"><table><thead><tr><th>ORDER</th><th>CUSTOMER</th><th>CATEGORY</th><th>DESCRIPTION</th><th>PHOTO</th><th>AMOUNT</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${rows || '<tr><td colspan="8">No refund requests yet.</td></tr>'}</tbody></table></div></section>`;
  }
  function orderRows(orders) {
    if (!orders.length) return '<tr><td colspan="' + Number(dashboardData.orderColumnCount) + '" class="empty-table">No order and sales records match these filters.</td></tr>';
    return orders.map((order) => {
      const actions = (order.actions || []).map(action =>
        '<button class="panel-link" type="button" data-action="' + esc(action.action) + '" data-id="' + esc(order.id) + '"' +
        (action.nextStatus ? ' data-next-status="' + esc(action.nextStatus) + '"' : "") +
        (action.requiresTracking ? ' data-requires-tracking="true"' : "") + '>' + esc(action.label) + '</button>'
      ).join("");
      const courier = order.logisticsName || "—";
      const dateValue = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(order.created_at));
      const statusClass = order.statusClass || ("status-" + String(order.status || "placed"));
      return '<tr data-order-row data-status="' + esc(order.adminStatusKey || "") + '" data-channel="' + esc(order.channelKey || "") +
        '" data-year="' + esc(order.recordYear || "") + '" data-courier="' + esc(courier === "—" ? "" : courier) +
        '" data-order-date="' + esc(dateValue) + '" data-search-row="' + esc([order.id, order.customer_name, order.email || "", order.channel || ""].join(" ")) + '">' +
        '<td><strong class="table-id">' + esc(order.id) + '</strong></td>' +
        '<td>' + esc(order.customer_name) + (order.email ? '<small>' + esc(order.email) + '</small>' : '') + '</td>' +
        '<td>' + esc(order.channel || "Online") + '</td>' +
        '<td>' + esc(date(order.created_at)) + '</td>' +
        '<td>' + esc(courier) + '</td>' +
        '<td>' + esc(order.trackingNumber || "—") + '</td>' +
        '<td>' + esc(order.paymentMethodLabel || order.paymentLabel || "—") + '</td>' +
        '<td><span class="status-pill ' + esc(statusClass) + '">' + esc(order.adminStatusLabel || order.statusLabel || order.status || "Recorded") + '</span></td>' +
        '<td><strong>' + money(order.total) + '</strong></td>' +
        '<td>' + (actions ? '<details class="order-action-menu"><summary aria-label="Actions for order ' + esc(order.id) + '">ACTIONS</summary><div class="order-action-options">' + actions + '</div></details>' : "—") + '</td>' +
        '</tr>';
    }).join("");
  }
  function historyPagination(scope, page, total, pageSize) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const from = total ? (page - 1) * pageSize + 1 : 0;
    const to = Math.min(page * pageSize, total);
    const label = scope === "orders" ? "Order records" : "Sales records";
    return '<div class="panel-footnote" data-history-count="' + esc(scope) + '">Showing ' + from + '-' + to + ' of ' + new Intl.NumberFormat("en-PH").format(total) + '</div>' +
      '<div class="order-filters" data-history-pages="' + esc(scope) + '" aria-label="' + esc(label) + ' pages">' +
      '<button class="panel-link" type="button" data-history-page="' + esc(scope) + '" data-page="' + Math.max(1, page - 1) + '"' + (page <= 1 ? " disabled" : "") + '>PREVIOUS</button>' +
      '<button class="panel-link" type="button" data-history-page="' + esc(scope) + '" data-page="' + Math.min(pages, page + 1) + '"' + (page >= pages ? " disabled" : "") + '>NEXT</button>' +
      '</div>';
  }
  function filteredOrderRecords() {
    const panel = root.querySelector("#orders");
    if (!panel || !dashboardData) return [];
    const term = (panel.querySelector('[name="orderSearch"]')?.value || "").trim().toLowerCase();
    const status = panel.querySelector('[name="orderStatusFilter"]')?.value || "all";
    const channel = panel.querySelector('[name="orderChannelFilter"]')?.value || "";
    const year = panel.querySelector('[name="orderYearFilter"]')?.value || "";
    const courier = panel.querySelector('[name="orderCourierFilter"]')?.value || "";
    const orderDate = panel.querySelector('[name="orderDateFilter"]')?.value || "";
    return (dashboardData.orders || []).filter((order) => {
      const dateValue = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(order.created_at));
      const searchText = [order.id, order.customer_name, order.email || "", order.channel || ""].join(" ").toLowerCase();
      return (status === "all" || order.adminStatusKey === status) &&
        (!channel || order.channelKey === channel) &&
        (!year || order.recordYear === year) &&
        (!courier || (order.logisticsName || "") === courier) &&
        (!orderDate || dateValue === orderDate) &&
        searchText.includes(term);
    });
  }
  function renderOrderHistoryPage() {
    const panel = root.querySelector("#orders");
    const body = panel?.querySelector("[data-order-record-rows]");
    if (!panel || !body || !dashboardData) return;
    const rows = filteredOrderRecords();
    const pageSize = Number(dashboardData.historyPageSize);
    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    orderHistoryPage = Math.min(Math.max(orderHistoryPage, 1), pageCount);
    const start = (orderHistoryPage - 1) * pageSize;
    body.innerHTML = orderRows(rows.slice(start, start + pageSize));
    const pagination = panel.querySelector("[data-order-history-pagination]");
    if (pagination) pagination.innerHTML = historyPagination("orders", orderHistoryPage, rows.length, pageSize);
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
    const missingSupplierProducts = data.productsWithoutSupplier || [];
    const missingSupplierNote = data.access.role === "owner" && missingSupplierProducts.length
      ? '<details class="panel-footnote missing-supplier-list"><summary>' + missingSupplierProducts.length + ' products need a supplier</summary><ul>' + missingSupplierProducts.map((item) => '<li>' + esc(item.name) + ' · ' + esc(item.sku) + '</li>').join("") + '</ul></details>'
      : "";
    return '<section class="dashboard-panel table-panel module-panel" id="product-catalog"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">CATALOG</div><h2>PRODUCT</h2></div>' +
      (data.access.canManageProducts ? '<button class="panel-link" type="button" data-action="add-product">ADD PRODUCT ↗</button>' : "") +
      '</div><div class="product-catalog-filters">' +
      formField("productSearch", "SEARCH NAME OR SKU", { required: false, placeholder: "Search products or variant SKUs" }) +
      selectField("productCategory", "CATEGORY", [{ value: "", label: "All categories" }, ...data.productCategories.map(value => ({ value, label: value }))], "", false) +
      selectField("productStatus", "STATUS", [{ value: "", label: "All statuses" }, ...data.productOptions.statuses.map(value => ({ value, label: value }))], "", false) +
      selectField("productSort", "SORT", data.productOptions.sorts, data.productOptions.sorts[0].value) +
      '</div><div class="table-scroll"><table><thead><tr><th>PRODUCT</th><th>CATEGORY</th><th>PRICE</th><th>COST PRICE</th><th>VARIANTS</th><th>TOTAL STOCK</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody data-product-catalog-rows></tbody></table></div>' + missingSupplierNote + '<div class="panel-footnote">INACTIVE PRODUCTS ARE HIDDEN FROM THE SHOP. TOTAL STOCK IS THE SUM OF VARIANT STOCK.</div></section>';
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
  function customerDirectoryRows(customers) {
    if (!customers.length) return '<tr><td class="empty-table" colspan="9">No customers are in the directory yet.</td></tr>';
    return customers.map(item => {
      const hasAccount = item.userId !== null && item.userId !== undefined;
      const statusClass = item.statusValue === "active" ? "status-done" : "status-new";
      const statusCell = '<span class="status-pill' + (hasAccount ? ' ' + statusClass : '') + '">' +
        esc(hasAccount ? item.statusLabel : '-') + '</span>';
      const typeClass = item.type === "walk_in" ? "status-processing" : "status-ready";
      const search = [item.name,item.email,item.phone].join(" ");
      return '<tr data-customer-directory-row data-key="' + esc(item.key) + '" data-customer-status="' + esc(hasAccount ? item.statusValue : "") + '" data-customer-type="' + esc(item.type) + '" data-search-row="' + esc(search) + '">' +
        '<td><strong>' + esc(item.name) + '</strong></td>' +
        '<td><strong>' + esc(item.email || "—") + '</strong><small>' + esc(item.phone || "—") + '</small></td>' +
        '<td>' + esc(item.location || "—") + '</td><td>' + Number(item.orderCount) + '</td>' +
        '<td>' + money(item.lifetimeSpend) + '</td><td>' + date(item.lastOrder) + '</td>' +
        '<td><span class="status-pill ' + typeClass + '">' + esc(item.typeLabel) + '</span></td>' +
        '<td>' + statusCell + '</td>' +
        '<td><button class="table-action" type="button" data-action="view-customer" data-id="' + esc(item.key) + '">VIEW ↗</button></td></tr>';
    }).join("");
  }
  function salesRows(sales) {
    if (!sales.length) return '<tr><td colspan="8" class="empty-table">No sales records match these filters.</td></tr>';
    return sales.map((sale) => {
      const saleDay = sale.created_at
        ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(sale.created_at))
        : "";
      const searchable = [sale.id, sale.customer_name, sale.email || "", sale.channel].join(" ");
      const action = sale.channelKey === "walk_in"
        ? '<button class="table-action" type="button" data-action="print-walk-in-sale" data-id="' + esc(sale.id) + '">PRINT ↗</button>'
        : "—";
      return '<tr data-sale-row data-sale-search="' + esc(searchable) + '" data-sale-date="' + esc(saleDay) +
        '" data-sale-year="' + esc(sale.recordYear || "") + '" data-sale-channel="' + esc(sale.channelKey || "") +
        '" data-sale-payment="' + esc(sale.paymentMethodKey || "") + '">' +
        '<td><strong>' + esc(sale.id) + '</strong></td><td>' + esc(sale.customer_name) + (sale.email ? '<small>' + esc(sale.email) + '</small>' : '') + '</td>' +
        '<td>' + esc(dateTime(sale.created_at)) + '</td><td>' + esc(sale.itemsSummary || sale.items || "—") + '</td>' +
        '<td>' + esc(sale.channel || "Online") + '</td><td>' + esc(sale.paymentMethodLabel || "—") + '</td>' +
        '<td>' + money(sale.total) + '</td><td>' + action + '</td></tr>';
    }).join("");
  }
  function filteredSalesRecords() {
    const panel = root.querySelector("#sales");
    if (!panel || !dashboardData) return [];
    const term = (panel.querySelector('[name="salesSearch"]')?.value || "").trim().toLowerCase();
    const dateValue = (panel.querySelector('[name="salesDate"]')?.value || "");
    const year = panel.querySelector('[name="salesYear"]')?.value || "";
    const channel = panel.querySelector('[name="salesChannel"]')?.value || "";
    const payment = panel.querySelector('[name="salesPayment"]')?.value || "";
    return (dashboardData.salesHistory || []).filter((sale) => {
      const saleDay = sale.created_at
        ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(sale.created_at))
        : "";
      return (!term || [sale.id, sale.customer_name, sale.email || "", sale.channel].join(" ").toLowerCase().includes(term)) &&
        (!dateValue || saleDay === dateValue) &&
        (!year || sale.recordYear === year) &&
        (!channel || sale.channelKey === channel) &&
        (!payment || sale.paymentMethodKey === payment);
    });
  }
  function renderSalesHistoryPage() {
    const panel = root.querySelector("#sales");
    const body = panel?.querySelector("[data-sales-history-rows]");
    if (!panel || !body || !dashboardData) return;
    const rows = filteredSalesRecords();
    const pageSize = Number(dashboardData.historyPageSize);
    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    salesHistoryPage = Math.min(Math.max(salesHistoryPage, 1), pageCount);
    const start = (salesHistoryPage - 1) * pageSize;
    body.innerHTML = salesRows(rows.slice(start, start + pageSize));
    const pagination = panel.querySelector("[data-sales-history-pagination]");
    if (pagination) pagination.innerHTML = historyPagination("sales", salesHistoryPage, rows.length, pageSize);
  }
  function salesPanel(data) {
    const sales = Array.isArray(data.salesHistory) ? data.salesHistory : [];
    const filters = data.salesHistoryFilters || {};
    const pageSize = Number(data.historyPageSize);
    const firstPage = sales.slice(0, pageSize);
    return '<section class="dashboard-panel table-panel module-panel" id="sales">' +
      '<div class="panel-heading panel-heading-table"><div><div class="eyebrow">SALES HISTORY</div><h2>SALES</h2></div>' +
      '<button class="panel-link" type="button" data-action="new-walk-in-sale">NEW WALK-IN SALE ↗</button></div>' +
      '<div class="product-catalog-filters">' +
      formField("salesSearch", "SEARCH TRANSACTION OR CUSTOMER", { type: "search", required: false, placeholder: "Transaction ID or customer" }) +
      formField("salesDate", "DATE", { type: "date", required: false }) +
      selectField("salesChannel", "CHANNEL", filters.channelOptions || [], "", false) +
      selectField("salesYear", "YEAR", filters.yearOptions || [], "", false) +
      selectField("salesPayment", "PAYMENT METHOD", filters.paymentOptions || [], "", false) +
      '</div><div class="table-scroll"><table><thead><tr><th>TRANSACTION ID</th><th>CUSTOMER</th><th>DATE</th><th>ITEMS</th><th>CHANNEL</th><th>PAYMENT METHOD</th><th>TOTAL</th><th>ACTION</th></tr></thead><tbody data-sales-history-rows>' +
      salesRows(firstPage) + '</tbody></table></div><div data-sales-history-pagination>' +
      historyPagination("sales", 1, sales.length, pageSize) + '</div></section>';
  }

  function walkInSaleItemRow(selectedVariantId, quantityValue) {
    const defaults = dashboardData?.walkInSaleDefaults || {};
    const variants = (dashboardData?.products || []).flatMap((product) =>
      (product.variants || []).map((variant) => ({
        id: variant.id,
        label: product.name + " · " + variant.color + " / " + variant.size + " · " + variant.sku + " · " + variant.stock + " on hand"
      }))
    );
    const selected = String(selectedVariantId || "");
    const quantity = quantityValue === undefined || quantityValue === null || quantityValue === ""
      ? defaults.defaultQuantity
      : quantityValue;
    const options = variants.map((variant) =>
      '<option value="' + esc(variant.id) + '" ' + (String(variant.id) === selected ? "selected" : "") + '>' + esc(variant.label) + '</option>'
    ).join("");
    const placeholder = variants.length ? "Select a product variant" : "No active variants available";
    return '<div class="stock-order-item-row" data-walk-in-sale-item>' +
      '<label class="auth-field">PRODUCT / VARIANT<select name="variantId" required><option value="">' + esc(placeholder) + '</option>' + options + '</select></label>' +
      '<label class="auth-field">QUANTITY<input name="quantity" type="number" min="' + esc(defaults.minQuantity) + '" max="' + esc(defaults.maxQuantity) + '" step="' + esc(defaults.step) + '" value="' + esc(quantity) + '" required /></label>' +
      '<button type="button" class="panel-link" data-remove-walk-in-sale-item>REMOVE ITEM ↗</button></div>';
  }

  function openWalkInSaleForm(draft = {}) {
    const defaults = dashboardData?.walkInSaleDefaults || {};
    const customers = dashboardData?.walkInCustomers || [];
    const paymentOptions = dashboardData?.walkInPaymentOptions || [];
    const customerOptions = [{ value: "", label: customers.length ? "Select a walk-in customer" : "No walk-in customers available" }]
      .concat(customers.map((customer) => ({
        value: customer.customerId,
        label: customer.name + (customer.phone ? " · " + customer.phone : "")
      })));
    const selectedPayment = draft.paymentMethod || paymentOptions[0]?.value || "";
    const payments = [{ value: "", label: paymentOptions.length ? "Select a payment method" : "No payment methods enabled in Store Settings" }]
      .concat(paymentOptions);
    const draftItems = Array.isArray(draft.items) && draft.items.length ? draft.items : [{}];
    let fields = selectField("customerId", "WALK-IN CUSTOMER", customerOptions, draft.customerId || "", true);
    if (dashboardData?.access.role === "owner") {
      fields += '<div class="workspace-form-field"><span>WALK-IN CUSTOMER</span><button class="panel-link" type="button" data-action="add-walk-in-customer-for-sale">ADD WALK-IN CUSTOMER ↗</button></div>';
    }
    fields += '<div class="workspace-form-field workspace-form-field-wide"><span>ITEMS</span><div data-walk-in-sale-items>' +
      draftItems.map((item) => walkInSaleItemRow(item.variantId, item.quantity)).join("") +
      '</div><button type="button" class="panel-link" data-add-walk-in-sale-item>ADD ANOTHER ITEM ↗</button></div>';
    fields += formField("discount", "DISCOUNT (PHP)", {
      type: "number", min: defaults.minDiscount, max: defaults.maxDiscount, step: defaults.step,
      value: draft.discount === undefined ? defaults.defaultDiscount : draft.discount
    });
    fields += selectField("paymentMethod", "PAYMENT METHOD", payments, selectedPayment, true);
    fields += textareaField("notes", "ORDER NOTES", draft.notes || "", "Optional notes for this sale", false, defaults.notesMaxLength);
    fields += '<div class="table-scroll workspace-form-field-wide" data-walk-in-sale-totals><table><tbody>' +
      '<tr><th>SUBTOTAL</th><td data-sale-subtotal>' + money(defaults.defaultSubtotal) + '</td></tr>' +
      '<tr><th>DISCOUNT</th><td data-sale-discount>' + money(defaults.defaultDiscount) + '</td></tr>' +
      '<tr><th>TOTAL</th><td data-sale-total>' + money(defaults.defaultSubtotal - defaults.defaultDiscount) + '</td></tr>' +
      '</tbody></table></div>';
    openWorkspaceForm("sales", "walk-in-sale", "NEW WALK-IN SALE", "Record an in-store sale and update inventory.", fields, "SAVE SALE");
    const form = root.querySelector('[data-workspace-form="walk-in-sale"]');
    if (form) updateWalkInSaleTotals(form);
  }

  function captureWalkInSaleDraft() {
    const form = root.querySelector('[data-workspace-form="walk-in-sale"]');
    if (!form) return null;
    return {
      customerId: form.elements.customerId.value,
      discount: form.elements.discount.value,
      paymentMethod: form.elements.paymentMethod.value,
      notes: form.elements.notes.value,
      items: [...form.querySelectorAll("[data-walk-in-sale-item]")].map((row) => ({
        variantId: row.querySelector('[name="variantId"]').value,
        quantity: row.querySelector('[name="quantity"]').value
      }))
    };
  }

  function updateWalkInSaleTotals(form) {
    if (!form || !dashboardData) return;
    const defaults = dashboardData.walkInSaleDefaults || {};
    const variants = new Map();
    for (const product of dashboardData.products || []) {
      for (const variant of product.variants || []) {
        variants.set(String(variant.id), { ...variant, productName: product.name, price: Number(product.price) });
      }
    }
    const rows = [...form.querySelectorAll("[data-walk-in-sale-item]")];
    const requested = new Map();
    let subtotal = 0;
    for (const row of rows) {
      const select = row.querySelector('[name="variantId"]');
      const quantityField = row.querySelector('[name="quantity"]');
      const variant = variants.get(String(select.value));
      const quantity = Number(quantityField.value);
      const quantityValid = Number.isSafeInteger(quantity) && quantity >= defaults.minQuantity && quantity <= defaults.maxQuantity;
      quantityField.setCustomValidity(quantityValid ? "" : "Enter a whole-number quantity.");
      if (!variant || !quantityValid) continue;
      requested.set(String(variant.id), (requested.get(String(variant.id)) || 0) + quantity);
      subtotal += variant.price * quantity;
    }
    for (const row of rows) {
      const select = row.querySelector('[name="variantId"]');
      const quantityField = row.querySelector('[name="quantity"]');
      const variant = variants.get(String(select.value));
      if (!variant || quantityField.validationMessage) continue;
      const totalRequested = requested.get(String(variant.id)) || 0;
      quantityField.setCustomValidity(totalRequested > Number(variant.stock)
        ? "Only " + variant.stock + " units of this variant are available."
        : "");
    }
    const discountField = form.elements.discount;
    const discount = Number(discountField.value);
    const discountValid = Number.isSafeInteger(discount) && discount >= defaults.minDiscount && discount <= subtotal;
    discountField.max = String(Math.min(subtotal, defaults.maxDiscount));
    discountField.setCustomValidity(discountValid ? "" : "Discount cannot exceed the subtotal.");
    const displayedTotal = discountValid ? subtotal - discount : subtotal;
    form.querySelector("[data-sale-subtotal]").textContent = money(subtotal);
    form.querySelector("[data-sale-discount]").textContent = money(discount);
    form.querySelector("[data-sale-total]").textContent = money(displayedTotal);
    form.querySelectorAll("[data-remove-walk-in-sale-item]").forEach((button) => { button.disabled = rows.length <= 1; });
  }

  function applySalesFilters() {
    salesHistoryPage = 1;
    renderSalesHistoryPage();
  }

  function printWalkInSale(saleId) {
    const sale = dashboardData?.walkInSales?.find((item) => String(item.saleId) === String(saleId));
    if (!sale) return notify("That walk-in sale could not be found.", "workspace-message");
    const receipt = dashboardData.walkInReceipt || {};
    const itemRows = sale.items.map((item) =>
      '<tr><td>' + esc(item.itemName) + '<br><small>' + esc(item.selectedColor) + ' / ' + esc(item.selectedSize) + ' · ' + esc(item.sku) + '</small></td>' +
      '<td>' + esc(item.quantity) + '</td><td>' + money(item.lineTotal) + '</td></tr>'
    ).join("");
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(sale.saleId) + '</title>' +
      '<style>body{font:14px Arial,sans-serif;color:#111;margin:24px}h1,h2,p{margin:0 0 10px}h1{font-size:20px}small{color:#555}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{text-align:left;padding:7px 4px;border-bottom:1px solid #ccc}td:last-child,th:last-child{text-align:right}.total{font-size:18px;font-weight:bold}.footer{margin-top:22px}</style></head><body>' +
      '<h1>' + esc(receipt.header) + '</h1><p>WALK-IN SALE · ' + esc(sale.saleId) + '</p><p>' + esc(dateTime(sale.createdAt)) + '</p>' +
      '<p>Customer: ' + esc(sale.customerName) + '</p><p>Recorded by: ' + esc(sale.recordedByName) + '</p><p>Payment: ' + esc(sale.paymentLabel) + '</p>' +
      '<table><thead><tr><th>ITEM</th><th>QTY</th><th>TOTAL</th></tr></thead><tbody>' + itemRows + '</tbody></table>' +
      '<p>Subtotal: ' + money(sale.subtotal) + '</p><p>Discount: ' + money(sale.discount) + '</p><p class="total">Total: ' + money(sale.total) + '</p>' +
      (sale.notes ? '<p>Notes: ' + esc(sale.notes) + '</p>' : '') + '<p class="footer">' + esc(receipt.footer) + '</p></body></html>';
    const printWindow = window.open("", "_blank");
    if (!printWindow) return notify("Allow pop-ups to print the receipt.", "workspace-message");
    printWindow.opener = null;
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  }

  function customersPanel(customers, filterOptions = {}, transactionScope = "live") {
    const statuses = Array.isArray(filterOptions.statuses) ? filterOptions.statuses : [];
    const types = Array.isArray(filterOptions.types) ? filterOptions.types : [];
    const rows = customerDirectoryRows(customers);
    return '<section class="dashboard-panel table-panel module-panel" id="customers">' +
      '<div data-customer-directory-overview>' +
      '<div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER DIRECTORY</div><h2>CUSTOMER</h2></div><button class="panel-link" type="button" data-action="add-walk-in-customer">ADD WALK-IN CUSTOMER ↗</button></div>' +
      '<div class="product-catalog-filters">' +
      formField("customerSearch", "SEARCH NAME OR EMAIL", { type: "search", required: false, placeholder: "Search name or email" }) +
      selectField("customerStatus", "STATUS", [{ value: "", label: "All statuses" }, ...statuses], "", false) +
      selectField("customerType", "TYPE", [{ value: "", label: "All types" }, ...types], "", false) +
      '</div><div id="customer-directory"><div class="table-scroll"><table><thead><tr><th>NAME</th><th>EMAIL / PHONE</th><th>LOCATION</th><th>COMPLETED</th><th>TOTAL SPENT</th><th>LAST PURCHASE</th><th>TYPE</th><th>STATUS</th><th>VIEW</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="customer-search-empty" data-customer-directory-empty hidden>No customers match the selected search and filters.</p></div>' +
      '<div class="panel-footnote">COMPLETED ORDERS · ' + customers.length + ' CUSTOMER RECORDS</div>' +
      '</div><div data-customer-profile-slot hidden></div></section>';
  }
  function customerProfilePanel(profile) {
    const accountSection = profile.account
      ? '<section class="customer-access-panel"><div class="customer-access-heading"><div><div class="eyebrow">OWNER / ACCOUNT ACCESS</div><h3>CUSTOMER ACCOUNT RESTRICTIONS</h3><p>Existing account access controls remain available here.</p></div></div><div class="table-scroll customer-access-table"><table><thead><tr><th>CUSTOMER ACCOUNT</th><th>ACCESS STATE</th><th>REPORTED VIOLATION / REASON</th><th>ACTIONS</th></tr></thead><tbody>' + customerAccessRows([profile.account]) + '</tbody></table></div></section>'
      : "";
    const orders = Array.isArray(profile.orders) ? profile.orders : [];
    const orderRows = orders.length ? orders.map(order => {
      const statusClass = order.status === "completed" ? "status-done" : order.status === "cancelled" ? "status-new" : "status-processing";
      const payment = order.paymentMethod === "cash_on_delivery" ? "Cash on delivery" : "Online payment";
      return '<tr><td><strong>' + esc(order.id) + '</strong></td><td>' + date(order.createdAt) + '</td><td>' + esc(order.items || "—") + '</td><td>' + esc(payment) + '</td><td><span class="status-pill ' + statusClass + '">' + esc(order.statusLabel || order.status) + '</span></td><td>' + money(order.total) + '</td></tr>';
    }).join("") : '<tr><td class="empty-table" colspan="6">No online orders are recorded for this customer.</td></tr>';
    const walkInSales = Array.isArray(profile.walkInSales) ? profile.walkInSales : [];
    const walkInRows = walkInSales.length ? walkInSales.map(sale => '<tr><td><strong>' + esc(sale.id) + '</strong></td><td>' + date(sale.createdAt) + '</td><td>' + esc(sale.items || "—") + '</td><td>' + money(sale.total) + '</td></tr>').join("") : '<tr><td class="empty-table" colspan="4">No walk-in sales are recorded for this customer.</td></tr>';
    const purchaseHistory = profile.type === "walk_in"
      ? '<div class="customer-access-panel"><div class="customer-access-heading"><div><div class="eyebrow">PURCHASE HISTORY</div><h3>WALK-IN SALES</h3></div></div><div class="table-scroll"><table><thead><tr><th>SALE</th><th>DATE</th><th>ITEMS</th><th>TOTAL</th></tr></thead><tbody>' + walkInRows + '</tbody></table></div></div>'
      : '<div class="customer-access-panel"><div class="customer-access-heading"><div><div class="eyebrow">PURCHASE HISTORY</div><h3>ONLINE ORDERS</h3></div></div><div class="table-scroll"><table><thead><tr><th>ORDER</th><th>DATE</th><th>ITEMS</th><th>PAYMENT</th><th>STATUS</th><th>TOTAL</th></tr></thead><tbody>' + orderRows + '</tbody></table></div></div>';
    const statusClass = profile.statusValue === "active" ? "status-done" : "status-new";
    const hasAccount = profile.userId !== null && profile.userId !== undefined;
    const statusField = '<div class="workspace-form-field"><span>STATUS</span><span class="status-pill' +
      (hasAccount ? ' ' + statusClass : '') + '">' + esc(hasAccount ? profile.statusLabel : '-') + '</span></div>';
    const completedLabel = profile.type === "walk_in" ? "COMPLETED SALES" : "COMPLETED ORDERS";
    const typeClass = profile.type === "walk_in" ? "status-processing" : "status-ready";
    return '<section class="dashboard-panel table-panel module-panel customer-profile-panel">' +
      '<div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER PROFILE</div><h2>' + esc(profile.name) + '</h2></div><button class="panel-link" type="button" data-action="back-customer-directory">← BACK TO CUSTOMER LIST</button></div>' +
      '<div class="workspace-form-grid customer-profile-details">' +
      '<div class="workspace-form-field"><span>EMAIL</span><strong>' + esc(profile.email || "—") + '</strong></div>' +
      '<div class="workspace-form-field"><span>PHONE</span><strong>' + esc(profile.phone || "—") + '</strong></div>' +
      '<div class="workspace-form-field workspace-form-field-wide"><span>LOCATION</span><strong>' + esc(profile.location || "—") + '</strong></div>' +
      '<div class="workspace-form-field"><span>TYPE</span><span class="status-pill ' + typeClass + '">' + esc(profile.typeLabel) + '</span></div>' +
      statusField +
      '<div class="customer-profile-divider" aria-hidden="true"></div>' +
      '<div class="workspace-form-field"><span>' + completedLabel + '</span><strong>' + Number(profile.orderCount) + '</strong></div>' +
      '<div class="workspace-form-field"><span>TOTAL SPENT</span><strong>' + money(profile.lifetimeSpend) + '</strong></div>' +
      '</div>' + accountSection + purchaseHistory +
      '</section>';
  }
  async function openCustomerProfile(key) {
    const slot = root.querySelector("[data-customer-profile-slot]");
    const overview = root.querySelector("[data-customer-directory-overview]");
    if (!slot || !overview) return;
    slot.hidden = false;
    slot.dataset.customerKey = key;
    slot.innerHTML = '<section class="customer-access-panel"><p>Loading customer profile…</p></section>';
    overview.hidden = true;
    try {
      const profile = await api.request("/api/customers/" + encodeURIComponent(key));
      if (slot.dataset.customerKey !== key) return;
      slot.innerHTML = customerProfilePanel(profile);
    } catch (error) {
      slot.hidden = true;
      delete slot.dataset.customerKey;
      overview.hidden = false;
      throw error;
    }
  }
  function inventoryVariantRows(variants) {
    if (!variants.length) return '<tr><td colspan="10" class="empty-table">No active product variants.</td></tr>';
    const canManage = dashboardData?.access.role === "owner";
    return variants.map((item) => {
      const statusClass = item.status === "In Stock" ? "status-done" : "status-new";
      const term = [item.productName,item.sku,item.color,item.size,item.category,item.supplier,item.courier].join(" ");
      return '<tr data-inventory-row data-search-row="' + esc(term) + '" data-category="' + esc(item.category) + '" data-size="' + esc(item.size) + '" data-supplier="' + esc(item.supplier) + '" data-status="' + esc(item.status) + '">' +
        '<td><strong>' + esc(item.productName) + '</strong></td><td>' + esc(item.sku) + '</td><td>' + esc(item.color) + '</td><td>' + esc(item.size) + '</td>' +
        '<td>' + esc(item.category) + '</td><td>' + item.stock + '</td><td>' + esc(item.supplier || "—") + '</td><td>' + esc(item.courier || "—") + '</td>' +
        '<td><span class="status-pill ' + statusClass + '">' + esc(item.status.toUpperCase()) + '</span></td><td>' +
        (canManage ? '<button class="table-action" type="button" data-action="adjust-stock" data-id="' + esc(item.variantId) + '">ADJUST STOCK</button>' : "") +
        '<button class="table-action" type="button" data-action="view-lots" data-id="' + esc(item.variantId) + '">LOTS ↗</button></td></tr>';
    }).join("");
  }
  function stockOrderRows(orders) {
    if (!orders.length) return '<tr><td colspan="9" class="empty-table">Stock orders will appear here when the Owner records an order.</td></tr>';
    return orders.map((item) => {
      const statusClass = item.status === "Received" ? "status-done" : ["Delayed","Cancelled"].includes(item.status) ? "status-new" : "status-processing";
      const names = [...new Set((item.items || []).map(line => line.productName))].join(", ");
      return '<tr><td><strong>' + esc(item.id) + '</strong><small>' + esc(names) + '</small></td><td>' + esc(item.supplier) + '</td><td>' + item.totalItems + '</td><td>' + item.totalQuantity + '</td>' +
        '<td>' + date(item.dateOrdered) + '</td><td>' + date(item.expectedArrival) + '</td><td>' + esc(item.courier || "—") + '</td>' +
        '<td><span class="status-pill ' + statusClass + '">' + esc(item.status.toUpperCase()) + '</span></td>' +
        '<td><button class="table-action" type="button" data-action="stock-order-details" data-id="' + esc(item.id) + '">DETAILS ↗</button></td></tr>';
    }).join("");
  }
  function openStockOrderDetails(id) {
    const order = (dashboardData.stockOrders || []).find(item => item.id === id);
    if (!order) return notify("Stock order not found.", "workspace-message");
    const slot = root.querySelector("#workspace-form-slot");
    selectWorkspacePanel("inventory", true);
    setInventoryTab("stock-orders");
    slot.hidden = false; slot.dataset.panel = "inventory";
    const items = (order.items || []).map(item => '<div class="stock-detail-line"><strong>' + esc(item.productName) + '</strong><span>' +
      esc(item.color + " / " + item.size) + ' · ' + Number(item.quantity) + ' units</span><span>Unit cost ' +
      (item.unitCost == null ? "Not recorded" : money(item.unitCost)) + ' · Line total ' +
      (item.lineTotal == null ? "Not recorded" : money(item.lineTotal)) + '</span></div>').join("");
    const history = (order.history || []).map(event => '<li><strong>' + esc(event.event) + '</strong> · ' +
      dateTime(event.createdAt) + ' · ' + esc(event.actorName || "Unknown") + ' (' + esc(event.actorRole) + ')' +
      (event.reason ? ' · ' + esc(event.reason) : "") + '</li>').join("");
    const owner = dashboardData.access.role === "owner";
    slot.innerHTML = '<section class="workspace-form-card"><div class="workspace-form-heading"><div><div class="eyebrow">STOCK ORDER / DETAILS</div><h2>' +
      esc(order.id) + '</h2><p>' + esc(order.supplier) + ' · ' + esc(order.courier || "—") + ' · ' + esc(order.status) + '</p></div>' +
      '<button type="button" class="workspace-form-cancel" data-action="close-form">CLOSE ×</button></div>' +
      '<div class="stock-detail-meta">Ordered ' + date(order.dateOrdered) + ' · Expected ' + date(order.expectedArrival) +
      (order.tracking ? ' · Tracking ' + esc(order.tracking) : "") + '</div><h3>Items</h3>' + items +
      '<p><strong>Order total · ' + (order.totalCost == null ? "Not recorded" : money(order.totalCost)) + '</strong></p>' +
      '<h3>Status history</h3>' + (history ? '<ul class="stock-history-list">' + history + '</ul>' : '<p>No recorded history.</p>') +
      '<div class="workspace-form-actions">' +
      (owner && order.rawStatus === "draft" ? '<button class="workspace-primary" type="button" data-action="place-stock-draft" data-id="' + esc(id) + '">PLACE ORDER</button>' : "") +
      (owner && order.rawStatus === "ordered" ? '<button class="workspace-primary" type="button" data-action="receive-stock-order" data-id="' + esc(id) + '">RECEIVE ALL</button>' : "") +
      (owner && ["draft","ordered"].includes(order.rawStatus) ? '<button class="workspace-form-cancel" type="button" data-action="cancel-stock-order" data-id="' + esc(id) + '">CANCEL ORDER</button>' : "") +
      '</div></section>';
    slot.scrollIntoView({ block: "nearest" });
  }
  async function openLots(variantId) {
    const data = await api.request("/api/inventory/variants/" + encodeURIComponent(variantId) + "/lots");
    const v = data.variant;
    const dialog = document.createElement("dialog");
    dialog.className = "lots-dialog";
    const sourceLabels = { purchase_order: "Purchase order", opening: "Opening", adjustment: "Adjustment" };
    const rows = data.lots.map(lot => '<tr><td data-label="Lot / PO"><strong>' + esc(lot.batchCode) + '</strong>' +
      (lot.id === data.nextLotId ? ' <span class="status-pill status-done">NEXT OUT</span>' : "") + '</td>' +
      '<td data-label="Received">' + date(lot.receivedAt) + '</td><td data-label="Source">' + esc(sourceLabels[lot.source] || lot.source) + '</td>' +
      '<td data-label="Remaining / received">' + Number(lot.remainingQty) + ' / ' + Number(lot.initialQty) + '</td>' +
      '<td data-label="Unit cost">' + money(lot.unitCost) + '</td></tr>').join("");
    dialog.innerHTML = '<div class="lots-dialog-heading"><div><div class="eyebrow">INVENTORY / LOTS</div><h2>' + esc(v.productName) +
      '</h2><p>' + esc(v.sku + " · " + v.color + " / " + v.size) + '</p></div><button type="button" class="workspace-form-cancel" data-close-lots>CLOSE ×</button></div>' +
      '<p>Sales will use the oldest available lot first. Cancellations return units to the same lot once lot deductions are enabled.</p>' +
      '<div class="lot-summary"><span>Open lots <strong>' + Number(data.openLots) + '</strong></span><span>Units in lots <strong>' + Number(data.units) +
      '</strong></span><span>Value <strong>' + money(data.value) + '</strong></span></div>' +
      (Number(data.units) !== Number(v.stock) ? '<p role="status">Lot units and current stock differ. Sales still use the existing stock count.</p>' : "") +
      '<div class="lot-table-wrap"><table><thead><tr><th>LOT / PO</th><th>RECEIVED</th><th>SOURCE</th><th>REMAINING / RECEIVED</th><th>UNIT COST</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="5">No lots recorded.</td></tr>') + '</tbody></table></div>';
    root.append(dialog);
    dialog.querySelector("[data-close-lots]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  }
  function stockReceiptRows(receipts) {
    if (!receipts.length) return '<tr><td colspan="9" class="empty-table">Stock receipts will appear here after the first delivery.</td></tr>';
    return receipts.map((item) => {
      const receivedDay = item.receivedAt ? new Date(item.receivedAt).toISOString().slice(0, 10) : "";
      const term = [item.productName,item.sku,item.color,item.size,item.supplier,item.courier,item.tracking,item.reference].join(" ");
      return '<tr data-stock-receipt-row data-search-row="' + esc(term) + '" data-supplier="' + esc(item.supplier) + '" data-size="' + esc(item.size) + '" data-received-day="' + esc(receivedDay) + '">' +
        '<td>' + date(item.receivedAt) + '</td><td><strong>' + esc(item.productName) + '</strong><small>' + esc(item.sku) + '</small></td>' +
        '<td>' + esc(item.color) + '</td><td>' + esc(item.size) + '</td><td>' + esc(item.supplier || "Not recorded") + '</td>' +
        '<td>' + esc(item.courier || "Not recorded") + '</td><td>' + esc(item.tracking || "Not recorded") + '</td>' +
        '<td>' + Number(item.quantity) + '</td><td>' + esc(item.reference || "—") + '</td></tr>';
    }).join("");
  }
  function inventoryPanel(data) {
    const variants = data.inventoryVariants || [];
    const suppliers = data.suppliers || [];
    const categories = [...new Set(variants.map((item) => item.category))].filter(Boolean).sort();
    const sizes = [...new Set(variants.map((item) => item.size))].filter(Boolean).sort();
    const supplierNames = [...new Set([...suppliers.map((item) => item.name), ...variants.map((item) => item.supplier).filter(Boolean)])].sort();
    const options = data.inventoryOptions;
    const filterSuppliers = [{ value: "", label: "All suppliers" }, ...supplierNames.map((value) => ({ value, label: value }))];
    const filterSizes = [{ value: "", label: "All sizes" }, ...sizes.map((value) => ({ value, label: value }))];
    const tabs = options.tabs.map((tab) => '<button type="button" class="' + (tab.id === activeInventoryTab ? "active" : "") + '" data-inventory-tab="' + esc(tab.id) + '" role="tab" aria-selected="' + (tab.id === activeInventoryTab) + '" aria-controls="' + esc(tab.id) + '">' + esc(tab.label.toUpperCase()) + '</button>').join("");
    const canManageSuppliers = data.access.role === "owner";
    const supplierRows = suppliers.length
      ? suppliers.map((item) => {
        const linkedProducts = (item.linkedProducts || []).map((product) => product.name).join(", ") || "—";
        return '<tr><td><strong>' + esc(item.name) + '</strong><small>' + esc(item.contactPerson || "Contact person not recorded") + '</small></td>' +
          '<td>' + esc(item.phone || "—") + '<small>' + esc(item.email || "—") + '</small></td>' +
          '<td class="supplier-address-cell">' + esc(item.address || "Address not recorded") + '</td>' +
          '<td>' + esc(item.inboundCourier || "—") + '</td><td class="supplier-linked-cell">' + esc(linkedProducts) + '</td>' +
          (canManageSuppliers ? '<td><button class="table-action" type="button" data-action="edit-supplier" data-id="' + esc(item.id) + '">EDIT ↗</button></td>' : "") + '</tr>';
      }).join("")
      : '<tr><td class="empty-table" colspan="' + (canManageSuppliers ? "6" : "5") + '">Suppliers will appear here when the Owner adds them.</td></tr>';
    const delayedNotice = data.delayedStockOrders
      ? '<p class="panel-footnote"><span class="status-pill status-new">' + Number(data.delayedStockOrders) + ' DELAYED STOCK ORDER' + (Number(data.delayedStockOrders) === 1 ? "" : "S") + '</span> · Expected arrival has passed and the order is not yet received.</p>'
      : "";
    const health = data.inventoryHealth || {};
    return '<section class="dashboard-panel table-panel module-panel" id="inventory"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">STOCK / VARIANT CONTROL</div><h2>INVENTORY</h2>' +
      '<p class="inventory-health-summary">' + Number(health.lowCount || 0) + ' low-stock · ' + Number(health.outCount || 0) + ' out-of-stock · Alert threshold: ' + Number(health.threshold ?? options.threshold) + '</p></div></div>' +
      '<div class="order-filters inventory-tabs" role="tablist" aria-label="Inventory sections">' + tabs + '</div>' +
      '<section data-inventory-section="inventory-list" id="inventory-list"><div class="product-catalog-filters">' +
      formField("inventorySearch", "SEARCH PRODUCT OR SKU", { required: false, placeholder: "Product name or SKU" }) +
      selectField("inventoryCategory", "CATEGORY", [{ value: "", label: "All categories" }, ...categories.map((value) => ({ value, label: value }))], "", false) +
      selectField("inventorySize", "SIZE", filterSizes, "", false) +
      selectField("inventorySupplier", "SUPPLIER", filterSuppliers, "", false) +
      selectField("inventoryStatus", "STATUS", [{ value: "", label: "All statuses" }, ...options.statuses.map((value) => ({ value, label: value }))], "", false) +
      '</div><div class="table-scroll"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>COLOR</th><th>SIZE</th><th>CATEGORY</th><th>STOCK</th><th>SUPPLIER</th><th>INBOUND COURIER</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>' +
      inventoryVariantRows(variants) + '</tbody></table></div><div class="panel-footnote">LOW STOCK THRESHOLD · ' + Number(options.threshold) + ' UNITS · STATUS IS CALCULATED FROM STORE SETTINGS</div></section>' +
      '<section data-inventory-section="stock-orders" id="stock-orders" hidden><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INBOUND / PURCHASE ORDERS</div><h3>STOCK ORDERS</h3></div>' +
      (data.access.role === "owner" ? '<button class="panel-link" type="button" data-action="add-stock-order">NEW STOCK ORDER ↗</button>' : "") +
      '</div>' + delayedNotice + '<p class="panel-footnote">Suppliers are contacted outside the system (message, call or email). Update the status here when the supplier confirms.</p>' +
      '<div class="table-scroll"><table><thead><tr><th>PO ID / ITEMS</th><th>SUPPLIER</th><th>TOTAL ITEMS</th><th>TOTAL QUANTITY</th><th>DATE ORDERED</th><th>EXPECTED ARRIVAL</th><th>COURIER</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>' +
      stockOrderRows(data.stockOrders || [], data.access.role === "owner") + '</tbody></table></div>' +
      '</section>' +
      '<section data-inventory-section="suppliers" id="suppliers" hidden><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INBOUND / CONTACT DIRECTORY</div><h3>SUPPLIERS (' + suppliers.length + ')</h3></div>' +
      (canManageSuppliers ? '<button class="panel-link" type="button" data-action="add-supplier">ADD SUPPLIER ↗</button>' : "") +
      '</div><div class="table-scroll"><table><thead><tr><th>SUPPLIER / CONTACT</th><th>PHONE / EMAIL</th><th>ADDRESS</th><th>INBOUND COURIER</th><th>LINKED PRODUCTS</th>' + (canManageSuppliers ? '<th>ACTIONS</th>' : "") + '</tr></thead><tbody>' + supplierRows + '</tbody></table></div></section>' +
      '<section data-inventory-section="stock-received" id="stock-received" hidden><div class="panel-heading panel-heading-table"><div><div class="eyebrow">INVENTORY / RECEIPTS</div><h3>STOCK RECEIVED</h3></div>' +
      (data.access.role === "owner" ? '<button class="panel-link" type="button" data-action="add-inventory-receipt">RECEIVE STOCK ↗</button>' : "") +
      '</div><div class="product-catalog-filters">' +
      formField("receiptSearch", "SEARCH PRODUCT OR REFERENCE", { required: false, placeholder: "Product, SKU or tracking" }) +
      selectField("receiptSupplier", "SUPPLIER", filterSuppliers, "", false) +
      formField("receiptFrom", "RECEIVED FROM", { type: "date", required: false }) +
      formField("receiptTo", "RECEIVED TO", { type: "date", required: false }) +
      selectField("receiptSize", "SIZE", filterSizes, "", false) +
      '</div><div class="table-scroll"><table><thead><tr><th>RECEIVED</th><th>PRODUCT / SKU</th><th>COLOR</th><th>SIZE</th><th>SUPPLIER</th><th>COURIER</th><th>TRACKING</th><th>QUANTITY</th><th>REFERENCE / PO</th></tr></thead><tbody>' +
      stockReceiptRows(data.stockReceipts || []) + '</tbody></table></div><div class="panel-footnote">EXISTING RESTOCK MOVEMENTS ARE INCLUDED WITH NEW RECEIPT RECORDS.</div></section></section>';
  }
  function setInventoryTab(requestedTab) {
    const buttons = [...root.querySelectorAll("[data-inventory-tab]")];
    if (!buttons.length) return;
    const tab = buttons.some((button) => button.dataset.inventoryTab === requestedTab) ? requestedTab : buttons[0].dataset.inventoryTab;
    activeInventoryTab = tab;
    buttons.forEach((button) => {
      const active = button.dataset.inventoryTab === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
    root.querySelectorAll("[data-inventory-section]").forEach((section) => {
      section.hidden = section.dataset.inventorySection !== tab;
    });
    applyInventoryFilters();
  }
  function applyInventoryFilters() {
    const panel = root.querySelector("#inventory");
    if (!panel || !dashboardData) return;
    const value = (name) => panel.querySelector('[name="' + name + '"]')?.value || "";
    const term = value("inventorySearch").trim().toLowerCase();
    const category = value("inventoryCategory");
    const size = value("inventorySize");
    const supplier = value("inventorySupplier");
    const status = value("inventoryStatus");
    panel.querySelectorAll("[data-inventory-row]").forEach((row) => {
      row.hidden = Boolean((category && row.dataset.category !== category) || (size && row.dataset.size !== size) ||
        (supplier && row.dataset.supplier !== supplier) || (status && row.dataset.status !== status) ||
        (term && !row.dataset.searchRow.toLowerCase().includes(term)));
    });
    const receiptTerm = value("receiptSearch").trim().toLowerCase();
    const receiptSupplier = value("receiptSupplier");
    const receiptSize = value("receiptSize");
    const from = value("receiptFrom");
    const to = value("receiptTo");
    panel.querySelectorAll("[data-stock-receipt-row]").forEach((row) => {
      const day = row.dataset.receivedDay;
      row.hidden = Boolean((receiptSupplier && row.dataset.supplier !== receiptSupplier) || (receiptSize && row.dataset.size !== receiptSize) ||
        (from && day < from) || (to && day > to) || (receiptTerm && !row.dataset.searchRow.toLowerCase().includes(receiptTerm)));
    });
  }
  function stockOrderSizeGrid(productId, preferredVariantId = "") {
    const variants = (dashboardData.inventoryVariants || []).filter(item => item.productId === productId);
    if (!variants.length) return '<p>Choose a product to enter quantities by size and color.</p>';
    return '<div class="stock-size-grid">' + variants.map(item =>
      '<label class="workspace-form-field" data-stock-size data-variant-id="' + esc(item.variantId) + '"><span>' +
      esc(item.color + " / " + item.size) + '</span><input type="number" name="sizeQuantity" min="0" step="1" placeholder="0" value="' +
      (item.variantId === preferredVariantId ? Number(item.suggestedQuantity) : "") + '" /></label>'
    ).join("") + '</div>';
  }
  function stockOrderItemRow(preferredVariantId = "") {
    const products = [...new Map((dashboardData.inventoryVariants || []).map(item => [item.productId, item.productName])).entries()];
    const choices = [{ value: "", label: "Choose product" }, ...products.map(([value,label]) => ({ value, label }))];
    const productId = (dashboardData.inventoryVariants || []).find(item => item.variantId === preferredVariantId)?.productId || "";
    return '<div class="stock-order-line" data-stock-order-item>' +
      selectField("productId", "PRODUCT", choices, productId) +
      formField("unitCost", "UNIT COST (₱)", { type: "number", min: "0.01", step: "0.01" }) +
      '<div class="workspace-form-field-wide" data-stock-size-grid>' + stockOrderSizeGrid(productId, preferredVariantId) + '</div>' +
      '<button type="button" class="workspace-form-cancel" data-remove-stock-order-item>REMOVE LINE</button></div>';
  }
  function openStockForm(productId = "") {
    const variants = dashboardData.inventoryVariants || [];
    const choices = [{ value: "", label: "Choose variant" }, ...variants.map(item => ({
      value: item.variantId, label: item.productName + " · " + item.color + " / " + item.size + " · " + item.sku
    }))];
    const selected = choices.find(item => variants.some(v => v.productId === productId && v.variantId === item.value))?.value || "";
    const supplierChoices = [{ value: "", label: "Choose supplier" }, ...(dashboardData.suppliers || []).filter(item => item.active).map(item => ({ value: item.id, label: item.name }))];
    const courierChoices = [{ value: "", label: "Choose courier" }, ...(dashboardData.inventoryOptions.couriers || []).map(item => ({ value: item.name, label: item.name }))];
    const fields = selectField("variantId", "PRODUCT / VARIANT", choices, selected) +
      formField("quantity", "QUANTITY TO RECEIVE", { type: "number", min: 1, step: 1 }) +
      formField("unitCost", "UNIT COST (₱)", { type: "number", min: "0.01", step: "0.01" }) +
      selectField("supplierId", "SUPPLIER", supplierChoices) + selectField("courier", "INBOUND COURIER", courierChoices) +
      formField("tracking", "TRACKING NUMBER", { required: false, maxlength: 100 }) +
      formField("reference", "REFERENCE (OPTIONAL)", { required: false, maxlength: 64 });
    openWorkspaceForm("inventory", "stock", "RECEIVE STOCK", "Record a delivery and its unit cost.", fields, "SAVE RECEIPT");
    setInventoryTab("stock-received");
    if (!variants.length) root.querySelector('[data-workspace-form] [type="submit"]').disabled = true;
  }
  function openAdjustStockForm(variantId) {
    const variant = (dashboardData.inventoryVariants || []).find(item => item.variantId === variantId);
    if (!variant) return notify("Product variant not found.", "workspace-message");
    const fields = formField("delta", "STOCK CHANGE (+ / −)", { type: "number", step: 1 }) +
      formField("unitCost", "UNIT COST FOR ADDED STOCK (₱)", { type: "number", min: 0, step: "0.01", value: String(variant.costPrice ?? 0) }) +
      textareaField("reason", "REASON", "", "Reason for the correction", true, 1000);
    openWorkspaceForm("inventory", "stock-adjust", "ADJUST STOCK", variant.productName + " · " + variant.color + " / " + variant.size, fields, "SAVE ADJUSTMENT");
    root.querySelector('[data-workspace-form="stock-adjust"]').dataset.recordId = variantId;
    setInventoryTab("inventory-list");
  }
  function openStockOrderForm(preferredVariantId = "") {
    const options = dashboardData.inventoryOptions;
    const preferred = (dashboardData.inventoryVariants || []).find(item => item.variantId === preferredVariantId);
    const suppliers = (dashboardData.suppliers || []).filter(item => item.active);
    const supplierChoices = [{ value: "", label: "Choose supplier" }, ...suppliers.map(item => ({ value: item.id, label: item.name }))];
    const courierChoices = [{ value: "", label: "Choose courier" }, ...(options.couriers || []).map(item => ({ value: item.name, label: item.name }))];
    const statuses = preferred ? options.createStatuses.filter(item => item.value !== "received_now") : options.createStatuses;
    const fields = selectField("supplierId", "SUPPLIER", supplierChoices, preferred?.supplierId || "") + selectField("courier", "INBOUND COURIER", courierChoices, preferred?.courier || "") +
      formField("dateOrdered", "DATE ORDERED", { type: "date", value: options.today }) +
      formField("expectedArrival", "EXPECTED ARRIVAL", { type: "date" }) +
      selectField("status", "STATUS", statuses, preferred ? "ordered" : "") +
      formField("tracking", "TRACKING NUMBER (OPTIONAL)", { required: false, maxlength: 100 }) +
      textareaField("notes", "NOTES", "", "Order details", false, 1000) +
      '<div class="product-variants-editor"><div class="panel-heading"><div><div class="eyebrow">ORDER ITEMS</div><h3>PRODUCTS</h3></div></div>' +
      '<p>Enter the unit cost and quantities for the sizes and colors in each product line.</p><div data-stock-order-items>' +
      (preferred ? '<p>Suggested quantity reaches three times the alert threshold, with at least the threshold or one unit.</p>' : "") +
      stockOrderItemRow(preferredVariantId) + '</div><button class="table-action" type="button" data-add-stock-order-item>ADD PRODUCT ↗</button></div>';
    openWorkspaceForm("inventory", "stock-order", "NEW STOCK ORDER", "Record the supplier and expected delivery.", fields, "SAVE STOCK ORDER");
    setInventoryTab("stock-orders");
    if (!suppliers.length || !options.couriers.length || !(dashboardData.inventoryVariants || []).length) {
      root.querySelector('[data-workspace-form] [type="submit"]').disabled = true;
    }
  }
  function openCancelStockOrder(id) {
    const fields = textareaField("reason", "CANCELLATION REASON", "", "Why is this order being cancelled?", true, 1000);
    openWorkspaceForm("inventory", "stock-order-cancel", "CANCEL STOCK ORDER", "Enter a reason to record in the status history.", fields, "CANCEL ORDER");
    root.querySelector('[data-workspace-form="stock-order-cancel"]').dataset.recordId = id;
    setInventoryTab("stock-orders");
  }
  function openSupplierForm(supplierId = "") {
    const supplier = supplierId ? (dashboardData.suppliers || []).find((row) => row.id === supplierId) : null;
    if (supplierId && !supplier) return notify("That supplier could not be found.", "workspace-message");
    const courierOptions = [{ value: "", label: "Choose inbound courier" }, ...(dashboardData.inventoryOptions.couriers || []).map((courier) => ({ value: courier.name, label: courier.name }))];
    const fields = formField("name", "SUPPLIER NAME", { value: supplier?.name || "", maxlength: 120 }) +
      formField("contactPerson", "CONTACT PERSON", { value: supplier?.contactPerson || "", maxlength: 120 }) +
      formField("phone", "PHONE NUMBER", { value: supplier?.phone || "", type: "tel", maxlength: 18, placeholder: "09XXXXXXXXX" }) +
      formField("email", "EMAIL", { value: supplier?.email || "", type: "email", maxlength: 254 }) +
      supplierAddressField("province", "PROVINCE", "supplier-provinces", supplier?.province || "") +
      supplierAddressField("city", "CITY / MUNICIPALITY", "supplier-cities", supplier?.city || "", true) +
      supplierAddressField("barangay", "BARANGAY", "supplier-barangays", supplier?.barangay || "", true) +
      `<input type="hidden" name="provinceCode" value="${esc(supplier?.provinceCode || "")}" /><input type="hidden" name="cityCode" value="${esc(supplier?.cityCode || "")}" /><input type="hidden" name="barangayCode" value="${esc(supplier?.barangayCode || "")}" />` +
      formField("streetAddress", "STREET OR BUILDING", { value: supplier?.streetAddress || "", maxlength: 180 }) +
      formField("postalCode", "ZIP / POSTAL CODE (OPTIONAL)", { value: supplier?.postalCode || "", required: false, maxlength: 16 }) +
      selectField("inboundCourier", "USUAL INBOUND COURIER", courierOptions, supplier?.inboundCourier || "") +
      `<p class="workspace-form-field workspace-form-field-wide supplier-address-status" data-supplier-address-status>Loading PSA address list…</p>`;
    openWorkspaceForm("inventory", supplier ? "supplier-edit" : "supplier", supplier ? "EDIT SUPPLIER" : "ADD SUPPLIER", "Save supplier contact and inbound delivery details. Link products by choosing this supplier in the product form.", fields, supplier ? "SAVE SUPPLIER" : "ADD SUPPLIER");
    const form = root.querySelector('#workspace-form-slot [data-workspace-form]');
    if (supplier && form) form.dataset.recordId = supplier.id;
    if (form) void initializeSupplierAddress(form, supplier);
    setInventoryTab("suppliers");
  }
  function inquiryPanel(inquiries, reviews, feedbackTabs, selectedTab = "inquiries") {
    const activeTab = selectedTab === "reviews" ? "reviews" : "inquiries";
    const tabButtons = (feedbackTabs || []).map((tab) => `<button type="button" role="tab" data-feedback-tab="${esc(tab.key)}" aria-selected="${tab.key === activeTab}" class="${tab.key === activeTab ? "active" : ""}">${esc(tab.label)} (${Number(tab.count) || 0})</button>`).join("");
    const inquiryRows = inquiries.length ? inquiries.map((item) => {
      const replyContent = item.response
        ? `<small>REPLY: ${esc(item.response)}</small>` + (item.respondedAt ? `<small>REPLIED ${dateTime(item.respondedAt)}${item.respondentName ? " · BY " + esc(item.respondentName) : ""}</small>` : "")
        : "";
      return `<tr><td>${esc(item.name)}<small>${esc(item.email)}</small></td><td>${esc(item.productName || "General / unassigned")}</td><td><strong>${esc(item.subject)}</strong><small>${esc(item.message)}</small>${replyContent}</td><td>${date(item.createdAt)}</td><td><span class="status-pill status-${esc(item.status)}">${esc(item.statusLabel)}</span></td><td><button class="table-action" type="button" data-action="reply-inquiry" data-id="${item.id}">${item.response ? "EDIT REPLY ↗" : "REPLY ↗"}</button></td></tr>`;
    }).join("") : `<tr><td class="empty-table" colspan="6">No customer inquiries yet.</td></tr>`;
    const reviewRows = reviews.length ? reviews.map((item) => `<tr><td>${esc(item.customer)}<small>${esc(item.customerEmail)}</small></td><td>${esc(item.product)}</td><td>${Number(item.rating)}</td><td>${esc(item.comment || "—")}</td><td>${date(item.createdAt)}</td></tr>`).join("") : `<tr><td class="empty-table" colspan="5">No customer reviews yet.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="inquiries">
      <div class="panel-heading panel-heading-table"><div><div class="eyebrow">CUSTOMER CARE</div><h2>CUSTOMER FEEDBACK</h2></div><button class="panel-link" type="button" data-action="new-inquiry">NEW INQUIRY ↗</button></div>
      <p class="panel-footnote">Questions and honest reviews deserve thoughtful replies.</p>
      <div class="order-filters" role="tablist" aria-label="Customer Feedback">${tabButtons}</div>
      <div data-feedback-section="inquiries" ${activeTab !== "inquiries" ? "hidden" : ""}>
        <div class="table-scroll"><table><thead><tr><th>CUSTOMER</th><th>RELATED PRODUCT</th><th>SUBJECT / MESSAGE</th><th>DATE</th><th>STATUS</th><th></th></tr></thead><tbody>${inquiryRows}</tbody></table></div>
        <div class="panel-footnote">REPLIES ARE SAVED TO THE INQUIRY RECORD; EMAIL DELIVERY IS NOT CONFIGURED</div>
      </div>
      <div data-feedback-section="reviews" ${activeTab !== "reviews" ? "hidden" : ""}>
        <div class="table-scroll"><table><thead><tr><th>CUSTOMER</th><th>PRODUCT</th><th>RATING</th><th>COMMENT</th><th>DATE</th></tr></thead><tbody>${reviewRows}</tbody></table></div>
      </div>
    </section>`;
  }
  function olapReportsPanel() { return `<section class="dashboard-panel table-panel module-panel" id="analytics">${olapCubePanel()}</section>`; }
  function olapCubePanel() {
    return `<section class="cube-explorer" aria-labelledby="cube-title">
      <div class="cube-heading"><div><div class="eyebrow">READ-ONLY / LIVE DATABASE</div><h2 id="cube-title">OLAP Cube Explorer</h2><p>Explore eligible online orders and recorded walk-in sales by channel.</p></div><div class="cube-heading-actions"><span class="cube-rolap-badge">DATABASE ROLAP</span><button type="button" class="panel-link" data-cube-action="refresh">REFRESH ↻</button><button type="button" class="panel-link" data-cube-action="reset">RESET CUBE</button><button type="button" class="panel-link" data-cube-action="export" disabled>EXPORT CSV ↗</button></div></div>
      <form class="cube-controls" data-cube-form>
        <label>FROM<input type="date" name="from" required /></label>
        <label>TO<input type="date" name="to" required /></label>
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
      <div class="cube-metrics" data-cube-metrics><p class="empty-table">Cube metrics appear after loading.</p></div>
      <div class="cube-charts">
        <section class="cube-chart-panel"><div class="eyebrow">TREND / TIME HIERARCHY</div><h3>Time trend</h3><div data-cube-trend><p class="cube-chart-empty">Loading trend…</p></div></section>
        <section class="cube-chart-panel"><div class="eyebrow">BREAKDOWN / SELECTED DIMENSION</div><h3 data-cube-breakdown-title>Product</h3><div data-cube-breakdown><p class="cube-chart-empty">Loading breakdown…</p></div></section>
        <section class="cube-chart-panel cube-heatmap-panel"><div class="eyebrow">TOP DIMENSION PAIRS</div><h3>Top 3 heatmap</h3><div data-cube-heatmap><p class="cube-chart-empty">Loading heatmap…</p></div></section>
      </div>
      <div class="cube-matrix-heading"><div><div class="eyebrow">PIVOT MATRIX</div><h3>Pivot</h3><p><span data-cube-row-heading>Time / Year</span> × <span data-cube-column-heading>Channel</span> · cell shades compare values; each cell shows its share of the filtered grand total.</p></div><button type="button" class="table-action" data-cube-action="swap-axes">SWAP ROWS / COLUMNS</button></div>
      <div class="cube-table-scroll table-scroll"><table><thead data-cube-matrix-head><tr><th>Rows</th><th>Columns</th><th>Grand total</th></tr></thead><tbody data-cube-matrix-body><tr><td class="empty-table" colspan="3">No facts in this sub-cube.</td></tr></tbody></table></div>
      <div class="cube-pagination"><div><button type="button" class="table-action" data-cube-action="previous-rows" disabled>PREVIOUS ROWS</button><span data-cube-row-pages>Rows 1 / 1</span><button type="button" class="table-action" data-cube-action="next-rows" disabled>NEXT ROWS</button></div><div><button type="button" class="table-action" data-cube-action="previous-columns" disabled>PREVIOUS COLUMNS</button><span data-cube-column-pages>Columns 1 / 1</span><button type="button" class="table-action" data-cube-action="next-columns" disabled>NEXT COLUMNS</button></div></div>
      <div class="panel-footnote">PIVOT · SLICE · DICE · DRILL-DOWN · ROLL-UP · Values are aggregated from eligible online orders and recorded walk-in sales.</div>
    </section>`;
  }
  function portalUsersPanel(data) {
    const users = data.portalUsers || [];
    const rows = users.length ? users.map((item) => {
      const isOwner = item.role === "Owner";
      const status = item.active ? "ACTIVE" : "DEACTIVATED";
      const phone = item.phone || "Phone not provided";
      return `<tr>
        <td><strong>${esc(item.name)}</strong></td>
        <td><div class="seller-cell"><div><strong>${esc(item.email)}</strong><small>${esc(phone)}</small></div></div></td>
        <td>${esc(item.role)}</td>
        <td><span class="status-pill ${item.active ? "status-done" : "status-new"}">${status}</span></td>
        <td>${esc(date(item.createdAt))}</td>
        <td><button class="table-action" type="button" data-action="edit-portal-user" data-id="${item.id}">EDIT</button>${isOwner ? "" : `<button class="table-action" type="button" data-action="reset-staff-password" data-id="${item.id}">RESET PASSWORD</button><button class="table-action" type="button" data-action="toggle-staff" data-id="${item.id}" data-active="${item.active}">${item.active ? "DEACTIVATE" : "ACTIVATE"}</button>`}</td>
      </tr>`;
    }).join("") : `<tr><td class="empty-table" colspan="6">No portal users yet.</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="staff">
      <div class="panel-heading panel-heading-table"><div><div class="eyebrow">JACOH ACCESS</div><h2>PORTAL USERS</h2></div><button class="panel-link" type="button" data-action="invite-staff">ADD STAFF ↗</button></div>
      <div class="table-scroll"><table><thead><tr><th>NAME</th><th>EMAIL / PHONE</th><th>ROLE</th><th>STATUS</th><th>JOINED</th><th>ACTIONS</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
  }

  function activityPanel(data = activityData) {
    const items = Array.isArray(data?.items) ? data.items : [];
    const filters = data?.filters || activityFilters;
    const page = data?.pagination || { from: 0, to: 0, total: 0, page: 1, hasPrevious: false, hasNext: false };
    const options = data?.options || { modules: [], roles: [], searchMaxLength: undefined };
    const moduleOptions = [{ value: "", label: "All modules" }, ...(options.modules || []).map((value) => ({ value, label: value }))];
    const roleOptions = [{ value: "", label: "All" }, ...(options.roles || []).map((value) => ({ value, label: value }))];
    const rows = items.length ? items.map((item) => `<tr><td>${dateTime(item.createdAt)}</td><td>${esc(item.person || "Unknown")}</td><td>${esc(item.role || "Unknown")}</td><td>${esc(item.action || "Unknown")}</td><td>${esc(item.coveredPeriodResult || "Unknown")}</td><td>${esc(item.module || "Unknown")}</td></tr>`).join("") : `<tr><td colspan="6" class="empty-table">${data ? "No activity records match these filters." : "Loading activity…"}</td></tr>`;
    return `<section class="dashboard-panel table-panel module-panel" id="activity">
      <div class="panel-heading panel-heading-table"><div><div class="eyebrow">AUDIT TRAIL</div><h2>ACTIVITY</h2></div></div>
      <p class="panel-footnote">Searchable activity across the organization.</p>
      <form class="product-catalog-filters" data-activity-filter-form>
        ${formField("search", "SEARCH", { value: filters.search || "", required: false, placeholder: "Action or staff name", maxlength: options.searchMaxLength })}
        ${selectField("module", "MODULE", moduleOptions, filters.module || "", false)}
        ${selectField("role", "ROLE", roleOptions, filters.role || "", false)}
        <button class="workspace-primary" type="submit">SEARCH <span>↗</span></button>
      </form>
      <div class="table-scroll"><table><thead><tr><th>TIMESTAMP</th><th>PERSON</th><th>ROLE</th><th>ACTION</th><th>COVERED PERIOD / RESULT</th><th>MODULE</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="panel-footnote">Showing ${Number(page.from) || 0}-${Number(page.to) || 0} of ${Number(page.total) || 0}</div>
      <div class="order-filters" aria-label="Activity pages"><button type="button" data-activity-page="${Math.max(1, Number(page.page || 1) - 1)}" ${page.hasPrevious ? "" : "disabled"}>PREVIOUS</button><button type="button" data-activity-page="${Number(page.page || 1) + 1}" ${page.hasNext ? "" : "disabled"}>NEXT</button></div>
    </section>`;
  }
  async function loadActivity(overrides = {}) {
    if (dashboardData?.access.role !== "owner" || root.dataset.activeWorkspacePanel !== "activity") return;
    activityFilters = { ...activityFilters, ...overrides };
    const sequence = ++activityRequestSequence;
    const query = new URLSearchParams({
      page: String(activityFilters.page || 1),
      search: activityFilters.search || "",
      module: activityFilters.module || "",
      role: activityFilters.role || ""
    });
    try {
      const data = await api.request("/api/activity?" + query.toString());
      if (sequence !== activityRequestSequence || root.dataset.activeWorkspacePanel !== "activity") return;
      activityData = data;
      activityFilters = { ...data.filters, page: data.pagination.page };
      const panel = root.querySelector("#activity");
      if (panel) panel.outerHTML = activityPanel(data);
    } catch (error) {
      if (sequence === activityRequestSequence && error.status !== 401) notify(error.message, "workspace-message");
    }
  }
  function placeholderPanels(access) {
    return access.menu.filter(item => item.placeholder && item.id !== "store-settings").map(item => `<section class="dashboard-panel table-panel module-panel" id="${esc(item.id)}"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">JACOH / OPERATIONS</div><h2>${esc(item.label)}</h2></div></div><p class="empty-table">${esc(item.placeholder)}</p></section>`).join("");
  }
  const paymentNames = { cash: "Cash", cash_on_delivery: "Cash on Delivery", gcash: "GCash", maya: "Maya", card: "Card", bank_transfer: "Bank Transfer", qrph: "QR Ph" };
  const settingsFields = (name, value, options = "") => `<label class="auth-field">${name}<input name="${value[0]}" value="${esc(value[1])}" ${options} /></label>`;
  function storeSettingsPanel(settings, syncStatus) {
    const profile = settings.profile, receipt = settings.receipt;
    const lastSync = syncStatus?.syncedAt ? new Date(syncStatus.syncedAt).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }) : "Not yet run";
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
        ${settingsFields("CURRENCY",["currency",receipt.currency],"readonly required")}
        ${settingsFields("RECEIPT HEADER",["header",receipt.header],"required maxlength=\"250\"")}
        ${settingsFields("RECEIPT FOOTER",["footer",receipt.footer],"required maxlength=\"500\"")}
        ${settingsFields("DAILY SYNC TIME",["dailySyncTime",receipt.dailySyncTime],"type=\"time\" required")}
        <p class="panel-footnote">The daily summary syncs at the configured time. Changes to this time take effect the next day.</p>
        <p class="panel-footnote" data-daily-sync-status aria-live="polite">LAST SYNC: ${esc(lastSync)}${syncStatus?.status ? " · STATUS: " + esc(syncStatus.status.toUpperCase()) : ""}</p>
        <button type="button" class="panel-link" data-action="run-daily-sales-sync">RUN SYNC NOW ↗</button>
        <button class="panel-link" type="submit">SAVE CHANGES ↗</button>
      </form></div>
    </section>`;
  }
  function profilePanel(profile, passwordPolicy) {
    const initials = String(profile.name || "").trim().split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase() || "U";
    const photoPath = profile.photoUrl || "";
    const passwordLength = passwordPolicy.minLength;
    return `<div class="dashboard-grid dashboard-grid-secondary module-panel" id="profile">
      <section class="dashboard-panel table-panel">
        <div class="panel-heading panel-heading-table"><div><div class="eyebrow">MY ACCOUNT</div><h2>PERSONAL DETAILS</h2></div><span class="status-pill status-done">${esc(profile.role)}</span></div>
        <form data-workspace-form="profile-update">
          <div class="workspace-form-grid">
            <label class="workspace-form-field"><span>PHOTO</span><input type="file" name="profilePhoto" data-profile-photo-file /><small>Select a photo for this account.</small></label>
            <div class="workspace-form-field"><span>PHOTO PREVIEW</span><div class="seller-cell"><img class="workspace-avatar" ${photoPath ? `src="${esc(photoPath)}"` : ""} alt="Profile photo" data-profile-photo-preview ${photoPath ? "" : "hidden"} /><span class="workspace-avatar" data-profile-photo-placeholder ${photoPath ? "hidden" : ""}>${esc(initials)}</span></div><small class="image-drop-status" data-profile-photo-status role="status"></small></div>
            ${formField("name", "FULL NAME", { value: profile.name || "", autocomplete: "name" })}
            <label class="workspace-form-field"><span>EMAIL</span><input type="email" value="${esc(profile.email)}" readonly aria-readonly="true" /><small>contact admin to change</small></label>
            ${formField("phone", "PHONE", { type: "tel", value: profile.phone || "", autocomplete: "tel", required: false })}
            <div class="workspace-form-field"><span>ROLE</span><span class="status-pill status-done">${esc(profile.role)}</span></div>
          </div>
          <div class="workspace-form-actions"><button class="workspace-primary" type="submit">SAVE PROFILE <span>↗</span></button></div>
        </form>
      </section>
      <section class="dashboard-panel table-panel">
        <div class="panel-heading panel-heading-table"><div><div class="eyebrow">MY ACCOUNT</div><h2>CHANGE PASSWORD</h2></div></div>
        <form data-workspace-form="password">
          <div class="workspace-form-grid">
            ${formField("currentPassword", "CURRENT PASSWORD", { type: "password", autocomplete: "current-password" })}
            ${formField("newPassword", "NEW PASSWORD (AT LEAST " + passwordLength + " CHARACTERS)", { type: "password", autocomplete: "new-password", minlength: passwordLength })}
            ${formField("confirmPassword", "CONFIRM NEW PASSWORD", { type: "password", autocomplete: "new-password", minlength: passwordLength })}
          </div>
          <p class="panel-footnote">Use at least ${passwordLength} characters, including at least one letter and one number.</p>
          <div class="workspace-form-actions"><button class="workspace-primary" type="submit">UPDATE PASSWORD <span>↗</span></button></div>
        </form>
      </section>
    </div>`;
  }
function dashboardSalesChart(values, periodLabel, granularity = "day", chartTitle = "Sales over time") {
    const rows = values || [];
    if (!rows.length) return '<p class="empty-table">Sales will appear after completed transactions.</p>';
    const max = Math.max(1, ...rows.map(item => Number(item.revenue) || 0));
    const slotWidth = 680 / rows.length;
    const barWidth = Math.min(64, slotWidth * 0.7);
    const points = rows.map((item, i) => ({ x: 70 + (i + 0.5) * slotWidth, y: 230 - Math.max(0, Number(item.revenue) || 0) / max * 190, item }));
    const grid = Array.from({length:5}, (_,i) => {
      const y = 230 - i * 47.5;
      return '<line x1="70" x2="750" y1="'+y+'" y2="'+y+'" stroke="currentColor" opacity=".12"/><text x="60" y="'+(y+4)+'" text-anchor="end">'+esc(new Intl.NumberFormat("en-PH",{notation:"compact"}).format(max*i/4))+'</text>';
    }).join("");
    const marks = points.map((point,i) => '<rect x="'+(point.x-barWidth/2)+'" y="'+point.y+'" width="'+barWidth+'" height="'+(230-point.y)+'" rx="2" fill="currentColor"><title>'+esc(point.item.tooltipLabel || String(point.item.day).slice(0,10))+' · '+esc(money(point.item.revenue))+'</title></rect>' + (granularity === "weekday" || i === 0 || i === points.length-1 || i % Math.max(1,Math.ceil(points.length/(granularity === "month" ? 12 : 6))) === 0 ? '<text x="'+point.x+'" y="260" text-anchor="middle">'+esc(point.item.label || String(point.item.day).slice(5,10))+'</text>' : '')).join("");
    return '<svg class="dashboard-line-chart" viewBox="0 0 800 280" role="img" aria-label="Sales revenue for '+esc(periodLabel)+'"><title>'+esc(chartTitle)+' — vertical bars, PHP</title>'+grid+marks+'</svg>';
  }

  function dashboardCategoryChart(values) {
    const rows = values || [];
    if (!rows.length) return '<p class="empty-table">Sales by category will appear after completed sales.</p>';
    const max = Math.max(1, ...rows.map(item => Number(item.unitsSold) || 0));
    return '<div class="dashboard-category-bars">' + rows.map(item => {
      const units = Number(item.unitsSold) || 0;
      return '<div class="category-bar-row"><div><span>'+esc(item.category)+'</span><strong>'+units+' units</strong></div><div class="category-bar-track"><span style="width:'+units/max*100+'%"></span></div></div>';
    }).join("")+'</div>';
  }

  function lowStockWatchMarkup(data) {
    const rows = (data.inventoryVariants || []).filter(item => item.status !== "In Stock").map(item =>
      '<div class="stock-watch-item"><div><strong>' + esc(item.productName) + '</strong><small>' +
      esc(item.color) + ' / ' + esc(item.size) + ' · ' + esc(item.sku) + '</small></div>' +
      '<div><strong>' + esc(item.supplier || "Supplier not recorded") + '</strong><small>' +
      esc(item.supplierPhone || "Phone not recorded") + '</small></div><div><strong>' + Number(item.stock) +
      ' units</strong><span class="status-pill status-new">' + esc(item.status) + '</span></div>' +
      (data.access.role === "owner" ? '<button class="table-action" type="button" data-action="restock-pick" data-id="' + esc(item.variantId) + '">RESTOCK NOW ↗</button>' : "") + '</div>'
    ).join("") || '<p class="empty-table">All active variants are above the alert threshold.</p>';
    return '<section class="dashboard-panel stock-watch"><div class="panel-heading"><div><div class="eyebrow">INVENTORY / STOCK</div><h2>Low-stock watch</h2></div>' +
      '<a class="panel-link" href="#inventory" data-workspace-nav="inventory">VIEW INVENTORY ↗</a></div><div class="stock-watch-list">' + rows + '</div></section>';
  }

  function ownerDashboardMarkup(data) {
    const owner = data.ownerDashboard || {};
    const selected = owner.selectedPeriod || "today";
    const metrics = owner.periodMetrics?.[selected] || {};
    const periods = (owner.periodOptions || []).map(option =>
      '<button type="button" class="period-button ' + (option.value === selected ? "active" : "") + '" data-dashboard-period="' + esc(option.value) + '" aria-pressed="' + (option.value === selected) + '">' + esc(option.label) + '</button>'
    ).join("");
    const rangeControls = '<div class="dashboard-period-controls"><div class="order-filters" role="group" aria-label="Dashboard sales period">' + periods + '</div></div>';
    const cards = [
      statCard("REVENUE", money(metrics.revenue), "Delivered online orders and walk-in sales", "₱"),
      statCard(metrics.estimatedSales ? "ESTIMATED GROSS PROFIT" : "GROSS PROFIT", money(metrics.grossProfit),
        "Completed sales excluding approved refunds", "↗"),
      ...(metrics.refundAmount > 0 ? [statCard("Refund Amount", money(metrics.refundAmount), "Approved refunds", "₱")] : []),
      statCard("TRANSACTIONS", Number(metrics.transactions) || 0, "Completed sales in this period", "▤"),
      statCard("AVERAGE SALE", money(metrics.averageSale), "Revenue divided by transactions", "₱"),
      statCard("ITEMS SOLD", Number(metrics.itemsSold) || 0, "Units in completed sales", "⬡"),
      statCard("PENDING STAFF REQUESTS", Number(owner.pendingStaffRequests) || 0, "Awaiting Owner action", "♧")
    ].join("");
    const attention = (owner.workAttention || []).map((item, index) => {
      const value = item.currency ? money(item.value) : String(Number(item.value) || 0);
      return '<div class="stock-alert"><span class="alert-number">' + String(index + 1).padStart(2, "0") + '</span><div><strong>' + esc(item.label) + '</strong><small>' + esc(value) + ' · ' + esc(item.detail) + '</small></div><a class="panel-link" href="#' + esc(item.panel) + '" data-workspace-nav="' + esc(item.panel) + '" aria-label="Open ' + esc(item.label) + '">↗</a></div>';
    }).join("") || '<p class="empty-table">No work items need attention.</p>';
    const waitingRows = (owner.onlineOrdersWaiting || []).map(order =>
      '<a class="stock-alert waiting-order-row" href="#orders" data-workspace-nav="orders"><span class="alert-number">↗</span><div><strong>' + esc(order.id) + ' · ' + esc(order.customerName) + '</strong><small>' + esc(dateTime(order.createdAt)) + '</small></div><span class="status-pill status-' + esc(order.status) + '">' + esc(order.statusLabel) + '</span></a>'
    ).join("") || '<p class="empty-table">No online orders are waiting for action.</p>';
    const topProducts = (owner.topProducts || []).map((item, index) =>
      '<div class="stock-alert"><span class="alert-number">' + String(index + 1).padStart(2, "0") + '</span><div><strong>' + esc(item.name) + '</strong><small>' + Number(item.unitsSold) + ' units sold</small></div></div>'
    ).join("") || '<p class="empty-table">Top products appear after completed sales.</p>';
    const recentRows = (owner.recentOrders || []).map(item =>
      '<tr><td><strong class="table-id">' + esc(item.id) + '</strong></td><td>' + esc(item.customerName) + '</td><td>' + esc(dateTime(item.createdAt)) + '</td><td>' + esc(item.channel) + '</td><td>' + esc(item.statusLabel) + '</td><td><strong>' + money(item.total) + '</strong></td></tr>'
    ).join("") || '<tr><td colspan="6" class="empty-table">Recent sales will appear here.</td></tr>';
    const periodLabel = (owner.periodOptions || []).find(item => item.value === selected)?.label || selected;
    return '<section id="owner-dashboard">' +
      rangeControls +
      '<section class="metric-grid" aria-label="Owner dashboard metrics">' + cards + '</section>' +
      '<div class="dashboard-grid dashboard-grid-secondary">' +
        '<section class="dashboard-panel sales-panel"><div class="panel-heading"><div><div class="eyebrow">COMPLETED SALES</div><h2>Sales over time</h2></div><span class="panel-link">' + esc((owner.salesChartPeriodLabel || periodLabel).toUpperCase()) + '</span></div><div class="sales-total"><strong>' + money(owner.salesOverTimeTotal ?? metrics.revenue) + '</strong></div>' + dashboardSalesChart(owner.salesOverTime, owner.salesChartPeriodLabel || periodLabel, owner.salesChartGranularity) + '<div class="chart-foot"><span>' + (owner.salesChartGranularity === "year" ? "REVENUE PER YEAR" : owner.salesChartGranularity === "month" ? "REVENUE PER MONTH" : "REVENUE PER DAY") + '</span><span>PHP</span></div></section>' +
        '<section class="dashboard-panel quick-panel"><div class="panel-heading"><div><div class="eyebrow">COMPLETED SALES</div><h2>Sales by category</h2></div><span class="panel-link">UNITS SOLD</span></div>' + dashboardCategoryChart(owner.salesByCategory) + '</section>' +
      '</div>' +
      '<section class="dashboard-panel dashboard-operations" aria-label="Operations overview"><div class="dashboard-operations-grid">' +
        '<section class="dashboard-operation-column"><div class="panel-heading"><div><div class="eyebrow">OWNER / OPERATIONS</div><h2>Work that needs attention</h2></div></div><div class="dashboard-operation-list" tabindex="0" role="region" aria-label="Work that needs attention">' + attention + '</div></section>' +
        '<section class="dashboard-operation-column"><div class="panel-heading"><div><div class="eyebrow">ONLINE / FULFILLMENT</div><h2>Online orders waiting for action</h2></div><a class="panel-link" href="#orders" data-workspace-nav="orders">VIEW ALL ↗</a></div><div class="dashboard-operation-list" tabindex="0" role="region" aria-label="Online orders waiting for action">' + waitingRows + '</div></section>' +
        '<section class="dashboard-operation-column"><div class="panel-heading"><div><div class="eyebrow">PRODUCT PERFORMANCE</div><h2>Top products</h2></div></div><div class="dashboard-operation-list" tabindex="0" role="region" aria-label="Top products">' + topProducts + '</div></section>' +
      '</div></section>' + lowStockWatchMarkup(data) +
      '<div class="dashboard-recent-orders">' +
        '<section class="dashboard-panel table-panel"><div class="panel-heading panel-heading-table"><div><div class="eyebrow">ORDERS / SALES</div><h2>Recent orders</h2></div></div><div class="table-scroll"><table><thead><tr><th>ORDER / SALE</th><th>CUSTOMER</th><th>DATE</th><th>CHANNEL</th><th>STATUS</th><th>TOTAL</th></tr></thead><tbody>' + recentRows + '</tbody></table></div></section>' +
      '</div>' +
      '</section>';
  }

  function staffDashboardMarkup(data) {
    const work = data.staffDashboard || {};
    return '<section id="staff-dashboard" class="metric-grid" aria-label="Staff work for today">' +
      statCard("NEW ORDERS", Number(work.newOrdersToday) || 0, "Placed today", "▤") +
      statCard("ORDERS TO PACK", Number(work.ordersToPack) || 0, "Placed orders", "⬡") +
      statCard("ORDERS TO SHIP", Number(work.ordersToShip) || 0, "Packed orders", "↗") +
      statCard("LOW-STOCK ALERTS", Number(work.lowStockAlerts) || 0, "Variants at or below threshold", "!") +
      '</section>';
  }

  function alertFingerprint(data) {
    return (data.dashboardAlerts || []).map(item => item.alertKey).sort().join("|");
  }

  function alertStorageKey(data) {
    return "jacoh-admin-stock-alerts:" + String(data.user?.id || data.user?.email || "user");
  }

  function hasUnreadAlerts(data) {
    return (data.dashboardAlerts || []).some(item => !item.read);
  }

  function dashboardNotificationMarkup(data) {
    const alerts = data.dashboardAlerts || [];
    const rows = alerts.map(item =>
      '<div class="stock-alert"><span class="alert-number">!</span><div><strong>' + esc(item.productName) + ' · ' + esc(item.color) + ' / ' + esc(item.size) + '</strong><small>' + esc(item.sku) + ' · ' + Number(item.remaining) + ' remaining · ' + esc(item.supplier || "Supplier not recorded") + ' · ' + esc(item.phone || "Phone not recorded") + '</small></div><span class="status-pill status-new">' + esc(item.status) + '</span></div>'
    ).join("") || '<p class="empty-table">No low-stock or out-of-stock variants.</p>';
    return '<section id="dashboard-notifications" class="dashboard-panel quick-panel workspace-notifications-popover" hidden>' +
      '<div class="panel-heading"><div><div class="eyebrow">INVENTORY / NOTIFICATIONS</div><h2>Low-stock and out-of-stock alerts</h2></div><a class="panel-link" href="#inventory" data-workspace-nav="inventory">VIEW INVENTORY ↗</a></div><div class="stock-alert-list">' + rows + '</div></section>';
  }

  function searchResultsMarkup(results, query) {
    const rows = (results || []).map(item =>
      '<a class="stock-alert" href="#' + esc(item.panel) + '" data-action="global-search-result" data-panel="' + esc(item.panel) + '" data-record-key="' + esc(item.id) + '" data-query="' + esc(query) + '">' +
      '<span class="alert-number">↗</span><div><strong>' + esc(item.title) + '</strong><small>' + esc(item.type) + (item.detail ? ' · ' + esc(item.detail) : '') + '</small></div><span class="panel-link">OPEN</span></a>'
    ).join("");
    return '<div class="panel-heading"><div><div class="eyebrow">GLOBAL SEARCH</div><h2>Matching records</h2></div></div>' +
      (rows || '<p class="empty-table">No matching records.</p>');
  }

  async function searchAdminRecords(query) {
    const panel = root.querySelector("#global-search-results");
    const input = root.querySelector("[data-global-search]");
    const searchText = String(query || "").trim();
    const version = ++globalSearchSequence;
    if (searchText.length < 2) {
      if (panel) { panel.hidden = true; panel.innerHTML = ""; }
      return;
    }
    try {
      const result = await api.request("/api/admin/search?q=" + encodeURIComponent(searchText));
      if (version !== globalSearchSequence || input?.value.trim() !== searchText || !panel) return;
      panel.innerHTML = searchResultsMarkup(result.results, searchText);
      panel.hidden = false;
    } catch (error) {
      if (version === globalSearchSequence && error.status !== 401) notify(error.message, "workspace-message");
    }
  }

  function dashboard(data) {
    const isOwner = data.user.accountType === "owner";
    root.dataset.workspaceRole = data.user.accountType;
    root.dataset.workspaceName = data.user.name;
    const nav = data.access.menu;
    const metric = data.metrics;
    const low = data.lowStock;
    const navLinks = nav.map(({id,label,mark},index) => `<a class="workspace-nav-link ${index===0?"active":""}" href="#${id}" data-workspace-nav="${id}" data-workspace-label="${label}" ${index===0?'aria-current="page"':""}>${icon(mark)}<span>${label}</span>${id==="inventory" && Number(data.inventoryAlertCount) > 0 ? `<b>${Number(data.inventoryAlertCount)}</b>` : ""}</a>`).join("");
    const topProducts = data.topProducts.length ? data.topProducts.map((item,index) => `<div class="stock-alert"><span class="alert-number">${String(index+1).padStart(2,"0")}</span><div><strong>${esc(item.name)}</strong><small>${item.unitsOrdered} units ordered</small></div></div>`).join("") : `<p class="empty-table">Top products appear after the first orders.</p>`;
    const lowStockRows = low.length ? low.slice(0,8).map((item) => `<div class="inventory-item"><img src="${esc(item.image)}" alt=""/><div><strong>${esc(item.name)}</strong><small>${esc(item.sku)} · ${item.stock} units left</small></div><span class="inventory-level"><i style="width:${Math.max(12,Math.min(100,item.stock*6))}%"></i></span></div>`).join("") : `<p class="empty-table">All active products are above the low-stock threshold.</p>`;
    const ownerModules = isOwner ? `${portalUsersPanel(data)}${activityPanel()}${olapReportsPanel()}` : "";
    return `<div class="workspace-layout"><aside class="workspace-sidebar">${logo()}<div class="workspace-role-label">${isOwner?"ADMIN PORTAL":"STAFF PORTAL"}<span class="preview-tag">LIVE</span></div><div class="workspace-nav-label">${isOwner?"ADMIN TOOLS":"STAFF TOOLS"}</div><nav class="workspace-nav" aria-label="${isOwner?"Admin":"Staff"} navigation">${navLinks}</nav><div class="sidebar-spacer"></div><div class="workspace-help"><span>J</span><div><strong>${esc(data.user.name)}</strong><small>${esc(data.user.email)}</small></div><b>↗</b></div><button class="sidebar-store-link" type="button" data-action="logout">← SIGN OUT</button></aside>
      <div class="workspace-main"><header class="workspace-topbar"><div class="workspace-crumb"><span>JACOH /</span> ${isOwner?"ADMIN PORTAL":"STAFF PORTAL"}</div><div class="workspace-top-actions"><div class="workspace-notification-anchor"><button class="workspace-account-link" type="button" data-action="toggle-notifications" aria-label="Stock notifications" aria-controls="dashboard-notifications" aria-expanded="false" title="Low-stock and out-of-stock notifications">ALERTS ${hasUnreadAlerts(data) ? '<span class="sample-data-label" data-alert-unread-dot aria-label="Unread alerts"><i></i></span>' : ""}</button>${dashboardNotificationMarkup(data)}</div><span class="sample-data-label"><i></i> LIVE DATABASE CONNECTION</span><button class="workspace-account-link" type="button" data-action="change-password">PASSWORD</button><button class="workspace-avatar" type="button" data-action="profile" aria-label="My profile" title="My profile">${esc(data.user.name.split(/\s+/).map((x)=>x[0]).join("").slice(0,2).toUpperCase())}</button></div></header>
      <main class="workspace-content"><div class="workspace-heading" id="overview"><div><div class="portal-kicker"><span></span> JACOH APPAREL — ${isOwner?"OWNER":"STAFF"}</div><h1>${isOwner?"DASHBOARD":"TODAY'S WORK"}</h1><p>${isOwner?"Your store activity at a glance.":esc(data.user.name)+" · today's staff work."}</p></div><button class="workspace-primary" type="button" data-action="jump-orders">VIEW ORDERS <span>↗</span></button></div><div class="transaction-sync-tools"><span data-sync-status role="status">Updated ${esc(dateTime(data.generatedAt))}</span></div><div id="workspace-message" class="portal-message" role="status" aria-live="polite"></div><div id="workspace-form-slot" class="workspace-form-slot" hidden></div><section id="global-search-results" class="dashboard-panel quick-panel" hidden></section>${isOwner ? ownerDashboardMarkup(data) : staffDashboardMarkup(data)}
      ${isOwner ? `<div class="dashboard-grid dashboard-grid-main" id="reports">${reportsPanelMarkup(ownerReportData)}</div>` : ""}
      ${salesPanel(data)}
             <section class="dashboard-panel table-panel" id="orders">
       <div class="panel-heading panel-heading-table"><div><div class="eyebrow">PORTAL / ORDER RECORDS</div><h2>ORDERS & SALES RECORDS</h2></div></div>
       <details class="order-list-disclosure" data-order-list-disclosure>
       <summary>Order list <span>${new Intl.NumberFormat("en-PH").format(data.orders.length)} records</span></summary>
       <div class="product-catalog-filters">
         <label class="workspace-form-field"><span>SEARCH ID OR CUSTOMER</span><input type="search" name="orderSearch" placeholder="Order or sale ID, customer" aria-label="Search order or sale ID or customer" /></label>
         ${selectField("orderStatusFilter", "STATUS", data.orderStatusFilters || [], "all", false)}
         ${selectField("orderChannelFilter", "CHANNEL", data.orderChannelOptions || [], "", false)}
         ${selectField("orderYearFilter", "YEAR", data.orderYearOptions || [], "", false)}
         ${selectField("orderCourierFilter", "COURIER", [{ value: "", label: "All couriers" }, ...(data.orderCourierOptions || [])], "", false)}
         ${formField("orderDateFilter", "DATE", { type: "date", required: false })}
       </div>
       <div class="table-scroll"><table><thead><tr><th>ORDER / SALE ID</th><th>CUSTOMER</th><th>CHANNEL</th><th>DATE</th><th>COURIER</th><th>TRACKING NUMBER</th><th>PAYMENT METHOD</th><th>STATUS</th><th>TOTAL</th><th>ACTIONS</th></tr></thead><tbody data-order-record-rows>${orderRows(data.orders.slice(0, data.historyPageSize))}</tbody></table></div>
       <div data-order-history-pagination>${historyPagination("orders", 1, data.orders.length, data.historyPageSize)}</div>
       <div class="panel-footnote">Online orders and in-store transactions are shown in one date-sorted history.</div>
       </details>
       ${isOwner ? refundRequestsMarkup(data.refundRequests) : ""}</section>
      ${productCatalogPanel(data)}${inventoryPanel(data)}
      ${isOwner ? `${customersPanel(data.customerDirectory || [], data.customerFilterOptions || {})}${inquiryPanel(data.inquiries || [], data.reviews || [], data.feedbackTabs || [])}` : ""}${ownerModules}${isOwner ? storeSettingsPanel(data.storeSettings, data.dailySalesSyncStatus) : ""}${placeholderPanels(data.access)}${profilePanel(data.access.profile, data.access.passwordPolicy)}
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
    const form = event.target.closest("[data-cube-form]");
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    try { await handleCubeAction(form.querySelector('[data-cube-action="run"]')); }
    catch (error) { const status = root.querySelector("[data-cube-status]"); if (status) status.textContent = error.message; }
  });

  root.addEventListener("submit", async (event) => {
    const activityForm = event.target.closest("[data-activity-filter-form]");
    if (activityForm) {
      event.preventDefault();
      if (dashboardData?.access.role !== "owner") { notify("Access denied", "workspace-message"); return; }
      await loadActivity({ page: 1, search: activityForm.elements.search.value.trim(), module: activityForm.elements.module.value, role: activityForm.elements.role.value });
      return;
    }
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
    renderOrderHistoryPage();
    const customerTerm = (root.querySelector('#customers [name="customerSearch"]')?.value || "").trim().toLowerCase();
    const customerStatus = root.querySelector('#customers [name="customerStatus"]')?.value || "";
    const customerType = root.querySelector('#customers [name="customerType"]')?.value || "";
    const customerRows = [...root.querySelectorAll("[data-customer-directory-row]")];
    customerRows.forEach((row) => {
      row.hidden = (customerStatus && row.dataset.customerStatus !== customerStatus) ||
        (customerType && row.dataset.customerType !== customerType) ||
        (customerTerm && !row.dataset.searchRow.toLowerCase().includes(customerTerm));
    });
    const empty = root.querySelector("[data-customer-directory-empty]");
    if (empty) empty.hidden = !customerRows.length || customerRows.some((row) => !row.hidden);
  }

  async function refreshDashboard(message, selectedPanel, { background = false } = {}) {
    if (!dashboardData) return;
    const openForm = root.querySelector("#workspace-form-slot");
    if (background && (document.hidden || dashboardRequests || root.dataset.activeWorkspacePanel === "store-settings" || (openForm && !openForm.hidden) || root.querySelector("input:focus,select:focus,textarea:focus"))) return;
    const version = ++dashboardSequence;
    ++dashboardPeriodSequence;
    const navigationVersion = workspaceNavigationSequence;
    dashboardRequests++;
    const syncStatus = root.querySelector("[data-sync-status]");
    if (!background && syncStatus) syncStatus.textContent = "Updating workspace…";
    try {
      const data = await api.request(dashboardPath());
      if (version !== dashboardSequence) return;
      // Navigation and view state may change while the data request is in flight.
      const currentPanel = (navigationVersion === workspaceNavigationSequence && selectedPanel) || root.dataset.activeWorkspacePanel || "overview";
      const state = {
        orderListOpen: root.querySelector("[data-order-list-disclosure]")?.open || false,
        globalSearch: root.querySelector("[data-global-search]")?.value || "",
        notificationsOpen: root.querySelector("#dashboard-notifications")?.hidden === false,
        productFilters: Object.fromEntries(["productSearch","productCategory","productStatus","productSort"].map(name => [name, root.querySelector('#product-catalog [name="' + name + '"]')?.value || ""])),
        inventoryTab: root.querySelector("[data-inventory-tab].active")?.dataset.inventoryTab || activeInventoryTab,
        inventoryFilters: Object.fromEntries(["inventorySearch","inventoryCategory","inventorySize","inventorySupplier","inventoryStatus","receiptSearch","receiptSupplier","receiptFrom","receiptTo","receiptSize"].map(name => [name, root.querySelector('#inventory [name="' + name + '"]')?.value || ""])),
        settingsTab: root.querySelector("[data-settings-tab].active")?.dataset.settingsTab || "profile",
        feedbackTab: root.querySelector("[data-feedback-tab].active")?.dataset.feedbackTab || "inquiries",
        search: root.querySelector('#orders [name="orderSearch"]')?.value || "",
        customerSearch: root.querySelector('#customers [name="customerSearch"]')?.value || "",
        customerStatus: root.querySelector('#customers [name="customerStatus"]')?.value || "",
        customerType: root.querySelector('#customers [name="customerType"]')?.value || "",
        salesSearch: root.querySelector('#sales [name="salesSearch"]')?.value || "",
        salesDate: root.querySelector('#sales [name="salesDate"]')?.value || "",
        salesYear: root.querySelector('#sales [name="salesYear"]')?.value || "",
        salesChannel: root.querySelector('#sales [name="salesChannel"]')?.value || "",
        salesPayment: root.querySelector('#sales [name="salesPayment"]')?.value || "",
        customerProfileKey: root.querySelector("[data-customer-profile-slot]")?.dataset.customerKey || "",
        orderStatusFilter: root.querySelector('#orders [name="orderStatusFilter"]')?.value || "all",
        orderChannelFilter: root.querySelector('#orders [name="orderChannelFilter"]')?.value || "",
        orderYearFilter: root.querySelector('#orders [name="orderYearFilter"]')?.value || "",
        orderCourierFilter: root.querySelector('#orders [name="orderCourierFilter"]')?.value || "",
        orderDateFilter: root.querySelector('#orders [name="orderDateFilter"]')?.value || "",
        scroll: root.querySelector(".workspace-main")?.scrollTop || 0,
        windowScroll: window.scrollY,
        tables: [...root.querySelectorAll(".table-scroll")].map((table) => table.scrollLeft)
      };
      dashboardData = data;
      if (data.ownerDashboard?.selectedPeriod) dashboardPeriod = data.ownerDashboard.selectedPeriod;
      root.dataset.olapCubeInitialized = "false";
      root.innerHTML = dashboard(data);
      const orderList = root.querySelector("[data-order-list-disclosure]");
      if (orderList) orderList.open = state.orderListOpen;
      if (state.notificationsOpen) {
        const notificationPanel = root.querySelector("#dashboard-notifications");
        const notificationButton = root.querySelector('[data-action="toggle-notifications"]');
        if (notificationPanel) notificationPanel.hidden = false;
        notificationButton?.setAttribute("aria-expanded", "true");
      }
      const search = root.querySelector('#orders [name="orderSearch"]');
      if (search) search.value = state.search;
      const globalSearch = root.querySelector("[data-global-search]");
      if (globalSearch) globalSearch.value = state.globalSearch;
      for (const [name,value] of Object.entries({ customerSearch: state.customerSearch, customerStatus: state.customerStatus, customerType: state.customerType })) {
        const field = root.querySelector('#customers [name="' + name + '"]');
        if (field) field.value = value;
      }
      for (const [name, value] of Object.entries({ orderStatusFilter: state.orderStatusFilter, orderChannelFilter: state.orderChannelFilter, orderYearFilter: state.orderYearFilter, orderCourierFilter: state.orderCourierFilter, orderDateFilter: state.orderDateFilter })) {
        const field = root.querySelector('#orders [name="' + name + '"]');
        if (field) field.value = value;
      }
      for (const [name, value] of Object.entries({ salesSearch: state.salesSearch, salesDate: state.salesDate, salesYear: state.salesYear, salesChannel: state.salesChannel, salesPayment: state.salesPayment })) {
        const field = root.querySelector('#sales [name="' + name + '"]');
        if (field && value) field.value = value;
      }
      for (const [name,value] of Object.entries(state.productFilters)) {
        const field = root.querySelector('#product-catalog [name="' + name + '"]');
        if (field && value) field.value = value;
      }
      selectWorkspacePanel(currentPanel, false, true);
      for (const [name, value] of Object.entries(state.inventoryFilters)) {
        const field = root.querySelector('#inventory [name="' + name + '"]');
        if (field) field.value = value;
      }
      if (currentPanel === "inventory") setInventoryTab(state.inventoryTab);
      applyInventoryFilters();
      root.querySelector('[data-settings-tab="' + state.settingsTab + '"]')?.click();
      root.querySelector('[data-feedback-tab="' + state.feedbackTab + '"]')?.click();
      applyWorkspaceFilters();
      applySalesFilters();
      if (state.globalSearch.trim().length >= 2) void searchAdminRecords(state.globalSearch);
      if (state.customerProfileKey && currentPanel === "customers") await openCustomerProfile(state.customerProfileKey);
      const main = root.querySelector(".workspace-main");
      if (main) main.scrollTop = state.scroll;
      window.scrollTo(0, state.windowScroll);
      root.querySelectorAll(".table-scroll").forEach((table, index) => { table.scrollLeft = state.tables[index] || 0; });
      if (message) notify(message, "workspace-message");
    } catch (error) {
      if (version !== dashboardSequence) return;
      if (error.status === 401) { window.location.replace("/sign-in"); return; }
      const sync = root.querySelector("[data-sync-status]");
      if (sync) sync.textContent = "Automatic update failed. Retrying.";
      if (!background) throw error;
    } finally { dashboardRequests--; }
  }

  async function refreshOwnerDashboardPeriod(period) {
    if (dashboardData?.access.role !== "owner" || !["today", "week", "month"].includes(period)) return;
    const sequence = ++dashboardPeriodSequence;
    const previousPeriod = dashboardPeriod;
    dashboardPeriod = period;
    const updateSelection = (value) => root.querySelectorAll("[data-dashboard-period]").forEach((button) => {
      const active = button.dataset.dashboardPeriod === value;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    updateSelection(period);
    const status = root.querySelector("[data-sync-status]");
    if (status) status.textContent = "Updating dashboard…";
    dashboardRequests++;
    try {
      const result = await api.request("/api/dashboard/period?" + new URLSearchParams({ period }).toString());
      if (sequence !== dashboardPeriodSequence) return;
      dashboardData.ownerDashboard = { ...(dashboardData.ownerDashboard || {}), ...result.ownerDashboard };
      dashboardData.generatedAt = result.generatedAt || dashboardData.generatedAt;
      dashboardPeriod = result.ownerDashboard.selectedPeriod;
      const panel = root.querySelector("#owner-dashboard");
      if (panel) panel.outerHTML = ownerDashboardMarkup(dashboardData);
      const updatedStatus = root.querySelector("[data-sync-status]");
      if (updatedStatus) updatedStatus.textContent = "Updated " + dateTime(dashboardData.generatedAt);
    } catch (error) {
      if (sequence === dashboardPeriodSequence) {
        dashboardPeriod = previousPeriod;
        updateSelection(previousPeriod);
        const sync = root.querySelector("[data-sync-status]");
        if (sync) sync.textContent = "Dashboard update failed. Retrying automatically.";
        notify(error.message, "workspace-message");
      }
    } finally { dashboardRequests--; }
  }

  async function checkDashboardChanges() {
    const openForm = root.querySelector("#workspace-form-slot");
    if (!dashboardData || dashboardChangeCheckInFlight || document.hidden || dashboardRequests ||
      root.dataset.activeWorkspacePanel === "store-settings" || (openForm && !openForm.hidden) ||
      root.querySelector("input:focus,select:focus,textarea:focus")) return;
    dashboardChangeCheckInFlight = true;
    try {
      const result = await api.request("/api/dashboard/changes");
      if (dashboardData && result.version !== dashboardData.syncVersion) {
        await refreshDashboard(null, null, { background: true });
      }
    } catch (error) {
      if (error.status === 401) window.location.replace("/sign-in");
    } finally { dashboardChangeCheckInFlight = false; }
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
      if (section === "receipt") settings.receipt = { ...settings.receipt, ...values, lowStockThreshold: Number(values.lowStockThreshold) };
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
    const form = event.target.closest("[data-workspace-form]");
    if (!form) return;
    event.preventDefault();
    if (form.dataset.workspaceForm === "walk-in-sale") updateWalkInSaleTotals(form);
    if (!form.reportValidity()) return;
    if (!dashboardData?.access.forms.includes(form.dataset.workspaceForm)) { selectWorkspacePanel("overview", true); notify("Access denied", "workspace-message"); return; }
    const submit = form.querySelector('[type="submit"]'); if (submit) submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      if (form.dataset.workspaceForm === "order-delivery") {
        const nextStatus = form.dataset.nextStatus || "";
        await api.request(`/api/orders/${encodeURIComponent(form.dataset.recordId)}/status`, {
          method: "PATCH",
          body: JSON.stringify({ courierName: values.courierName, trackingNumber: values.trackingNumber, ...(nextStatus ? { status: nextStatus } : {}) })
        });
        await refreshDashboard(nextStatus ? "Order marked shipped with tracking details saved." : "Order courier updated.", "orders");
        return;
      }
      if (form.dataset.workspaceForm === "stock") {
        const variant = (dashboardData.inventoryVariants || []).find(item => item.variantId === values.variantId);
        if (!variant) throw new Error("Choose an active product variant.");
        await api.request("/api/products/" + encodeURIComponent(variant.productId) + "/stock", { method: "POST", body: JSON.stringify({
          variantId: values.variantId, quantity: Number(values.quantity), unitCost: Number(values.unitCost), reference: values.reference,
          supplierId: values.supplierId, courier: values.courier, tracking: values.tracking
        }) });
        await refreshDashboard("Stock received and recorded.", root.querySelector("#workspace-form-slot")?.dataset.panel || "inventory"); return;
      }
      if (form.dataset.workspaceForm === "supplier") {
        const supplier = { name: values.name, contactPerson: values.contactPerson, phone: values.phone, email: values.email,
          province: values.province, provinceCode: values.provinceCode, city: values.city, cityCode: values.cityCode,
          barangay: values.barangay, barangayCode: values.barangayCode, streetAddress: values.streetAddress,
          postalCode: values.postalCode, inboundCourier: values.inboundCourier };
        await api.request("/api/suppliers", { method: "POST", body: JSON.stringify(supplier) });
        await refreshDashboard("Supplier saved.", "inventory"); setInventoryTab("suppliers"); return;
      }
      if (form.dataset.workspaceForm === "supplier-edit") {
        const supplier = { name: values.name, contactPerson: values.contactPerson, phone: values.phone, email: values.email,
          province: values.province, provinceCode: values.provinceCode, city: values.city, cityCode: values.cityCode,
          barangay: values.barangay, barangayCode: values.barangayCode, streetAddress: values.streetAddress,
          postalCode: values.postalCode, inboundCourier: values.inboundCourier };
        await api.request("/api/suppliers/" + encodeURIComponent(form.dataset.recordId), { method: "PUT", body: JSON.stringify(supplier) });
        await refreshDashboard("Supplier updated.", "inventory"); setInventoryTab("suppliers"); return;
      }
      if (form.dataset.workspaceForm === "stock-order") {
        const items = [];
        for (const row of form.querySelectorAll("[data-stock-order-item]")) {
          const productId = row.querySelector('[name="productId"]').value;
          const unitCost = Number(row.querySelector('[name="unitCost"]').value);
          if (!productId || !Number.isFinite(unitCost) || unitCost <= 0) throw new Error("Choose a product and enter a positive unit cost for every line.");
          const lineItems = [...row.querySelectorAll("[data-stock-size]")].map(size => ({
            productId, variantId: size.dataset.variantId, unitCost, quantity: Number(size.querySelector("input").value)
          })).filter(item => item.quantity > 0);
          if (!lineItems.length) throw new Error("Enter a quantity for at least one size on each product line.");
          items.push(...lineItems);
        }
        await api.request("/api/stock-orders", { method: "POST", body: JSON.stringify({
          supplierId: values.supplierId, courier: values.courier, dateOrdered: values.dateOrdered,
          expectedArrival: values.expectedArrival, status: values.status, tracking: values.tracking, notes: values.notes, items
        }) });
        await refreshDashboard("Stock order saved.", "inventory"); setInventoryTab("stock-orders"); return;
      }
      if (form.dataset.workspaceForm === "stock-adjust") {
        await api.request("/api/inventory/variants/" + encodeURIComponent(form.dataset.recordId) + "/adjust", {
          method: "POST", body: JSON.stringify({ delta: Number(values.delta), unitCost: Number(values.unitCost), reason: values.reason })
        });
        await refreshDashboard("Stock adjusted.", "inventory"); setInventoryTab("inventory-list"); return;
      }
      if (form.dataset.workspaceForm === "stock-order-cancel") {
        await api.request("/api/stock-orders/" + encodeURIComponent(form.dataset.recordId), {
          method: "PATCH", body: JSON.stringify({ status: "cancelled", reason: values.reason })
        });
        await refreshDashboard("Stock order cancelled.", "inventory"); setInventoryTab("stock-orders"); return;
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
        const product = { name: values.name, supplierId: values.supplierId, category: values.category, price: Number(values.price), costPrice: Number(values.costPrice), image: values.image, description: values.description, status: values.status, variants, expectedUpdatedAt: form.dataset.updatedAt };
        const editing = form.dataset.workspaceForm === "product-edit";
        await api.request(editing ? "/api/products/" + encodeURIComponent(form.dataset.recordId) : "/api/products", { method: editing ? "PUT" : "POST", body: JSON.stringify(product) });
        await refreshDashboard("Product saved.", "products");
        return;
      }
      if (form.dataset.workspaceForm === "profile-update") {
        await api.request("/api/admin/profile", { method: "PATCH", body: JSON.stringify({ name: values.name, phone: values.phone }) });
        await refreshDashboard("Profile saved.", "profile");
        return;
      }
      if (form.dataset.workspaceForm === "password") {
        const policy = dashboardData?.access?.passwordPolicy;
        if (values.newPassword !== values.confirmPassword) { notify("Those passwords do not match.", "workspace-message"); form.elements.confirmPassword.focus(); return; }
        if (policy && ((policy.requiresLetter && !/[A-Za-z]/.test(values.newPassword)) || (policy.requiresNumber && !/\d/.test(values.newPassword))) ) {
          notify("Use at least " + policy.minLength + " characters with at least one letter and one number.", "workspace-message");
          form.elements.newPassword.focus(); return;
        }
        await api.request("/api/admin/profile/password", { method: "POST", body: JSON.stringify({ currentPassword: values.currentPassword, newPassword: values.newPassword, confirmPassword: values.confirmPassword }) });
        window.location.assign("/sign-in"); return;
      }
      if (form.dataset.workspaceForm === "invite") {
        const created = await api.request("/api/staff", { method: "POST", body: JSON.stringify({ name: values.name, email: values.email, phone: values.phone }) });
        await refreshDashboard("Staff account created.", "staff");
        showOneTimeCredentials(created);
        return;
      }
      if (form.dataset.workspaceForm === "portal-user-edit") {
        await api.request(`/api/users/${encodeURIComponent(form.dataset.recordId)}`, { method: "PATCH", body: JSON.stringify({ name: values.name, phone: values.phone }) });
        await refreshDashboard("Portal user details updated.", "staff");
        return;
      }
      if (form.dataset.workspaceForm === "inquiry-reply") {
        await api.request(`/api/inquiries/${encodeURIComponent(form.dataset.recordId)}`, { method: "PATCH", body: JSON.stringify({ response: values.response }) });
        await refreshDashboard("Inquiry reply saved.", "inquiries"); return;
      }
      if (form.dataset.workspaceForm === "inquiry-create") {
        await api.request("/api/inquiries", { method: "POST", body: JSON.stringify({ name: values.name, email: values.email, subject: values.subject, message: values.message, productId: values.productId || undefined }) });
        await refreshDashboard("Inquiry saved.", "inquiries"); return;
      }
      if (form.dataset.workspaceForm === "walk-in-customer") {
        const created = await api.request("/api/customers", { method: "POST", body: JSON.stringify({
          name: values.name, phone: values.phone, email: values.email || "", deliveryAddress: values.deliveryAddress
        }) });
        const saleDraft = pendingWalkInSaleDraft;
        pendingWalkInSaleDraft = null;
        await refreshDashboard("Walk-in customer saved.", saleDraft ? "sales" : "customers");
        if (saleDraft) openWalkInSaleForm({ ...saleDraft, customerId: created.customer.id });
        return;
      }
      if (form.dataset.workspaceForm === "walk-in-sale") {
        const items = [...form.querySelectorAll("[data-walk-in-sale-item]")].map((row) => ({
          variantId: row.querySelector('[name="variantId"]').value,
          quantity: Number(row.querySelector('[name="quantity"]').value)
        }));
        const result = await api.request("/api/walk-in-sales", { method: "POST", body: JSON.stringify({
          customerId: Number(values.customerId), items, discount: Number(values.discount),
          paymentMethod: values.paymentMethod, notes: values.notes
        }) });
        await refreshDashboard("Walk-in sale " + result.sale.saleId + " saved. Inventory updated.", "sales"); return;
      }
      if (form.dataset.workspaceForm === "customer-suspension") {
        const permanent = values.suspensionType === "permanent";
        await api.request(`/api/customer-accounts/${encodeURIComponent(form.dataset.recordId)}`, { method: "PATCH", body: JSON.stringify({ action: "suspend", permanent, durationDays: permanent ? undefined : Number(values.durationDays), reason: values.reason }) });
        await refreshDashboard(permanent ? "Customer account permanently suspended." : "Customer account temporarily suspended.", "customers"); return;
      }
    } catch (error) { notify(error.message, "workspace-message"); }
    finally { if (submit?.isConnected) submit.disabled = false; }
  });

  root.addEventListener("click", (event) => {
    const menu = event.target.closest(".order-action-menu");
    if (event.target.closest(".order-action-options [data-action]")) menu?.removeAttribute("open");
    root.querySelectorAll(".order-action-menu[open]").forEach((other) => {
      if (other !== menu) other.removeAttribute("open");
    });
  });
  root.addEventListener("click", async (event) => {
    const cubeButton = event.target.closest("[data-cube-action]");
    if (cubeButton && cubeButton.dataset.cubeAction !== "run") {
      event.preventDefault();
      try { await handleCubeAction(cubeButton); }
      catch (error) { const status = root.querySelector("[data-cube-status]"); if (status) status.textContent = error.message; }
      return;
    }
  });

  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const periodButton = target?.closest("[data-dashboard-period]");
    if (!periodButton) return;
    event.preventDefault();
    if (dashboardData?.access?.role !== "owner") {
      notify("Access denied", "workspace-message");
      return;
    }
    void refreshOwnerDashboardPeriod(periodButton.dataset.dashboardPeriod || "today");
  }, true);
  root.addEventListener("click", async (event) => {
    const historyPageButton = event.target.closest("[data-history-page]");
    if (historyPageButton && !historyPageButton.disabled) {
      const page = Number(historyPageButton.dataset.page) || 1;
      if (historyPageButton.dataset.historyPage === "orders") {
        orderHistoryPage = page;
        renderOrderHistoryPage();
      } else if (historyPageButton.dataset.historyPage === "sales") {
        salesHistoryPage = page;
        renderSalesHistoryPage();
      }
      return;
    }
    const activityPage = event.target.closest("[data-activity-page]");
    if (activityPage) {
      if (dashboardData?.access.role !== "owner") { notify("Access denied", "workspace-message"); return; }
      if (!activityPage.disabled) await loadActivity({ page: Number(activityPage.dataset.activityPage) || 1 });
      return;
    }
    const feedbackTab = event.target.closest("[data-feedback-tab]");
    if (feedbackTab) {
      if (dashboardData?.access.role !== "owner") { notify("Access denied", "workspace-message"); return; }
      const selectedTab = feedbackTab.dataset.feedbackTab;
      root.querySelectorAll("[data-feedback-tab]").forEach((tab) => {
        const selected = tab.dataset.feedbackTab === selectedTab;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
      });
      root.querySelectorAll("[data-feedback-section]").forEach((section) => { section.hidden = section.dataset.feedbackSection !== selectedTab; });
      return;
    }
    const button = event.target.closest("[data-action]"); if (!button) return;
    const action = button.dataset.action;
    if (dashboardData && !dashboardData.access.actions.includes(action)) { selectWorkspacePanel("overview", true); notify("Access denied", "workspace-message"); return; }
    try {
      if (action === "view-refund-photo") { openRefundPhoto(button.dataset.id, button.dataset.order); return; }
      if (action === "review-refund") {
        const decision = button.dataset.decision;
        const note = window.prompt(`${decision === "approved" ? "Approve" : "Reject"} this refund? Add an optional note.`, "");
        if (note === null) return;
        button.disabled = true;
        await api.request(`/api/admin/refunds/${encodeURIComponent(button.dataset.id)}/decision`, { method: "POST", body: JSON.stringify({ decision, note }) });
        await refreshDashboard("Refund request reviewed.", "orders"); return;
      }
      if (action === "confirm-refund-payout") {
        const reference = window.prompt("Enter the reference after the customer has been paid:");
        if (!reference) return;
        button.disabled = true;
        await api.request(`/api/admin/refunds/${encodeURIComponent(button.dataset.id)}/payout`, { method: "POST", body: JSON.stringify({ reference }) });
        await refreshDashboard("Refund payout confirmed.", "orders"); return;
      }
      if (action === "run-daily-sales-sync") {
        if (dashboardData?.access.role !== "owner") { notify("Access denied", "workspace-message"); return; }
        button.disabled = true;
        try {
          const result = await api.request("/api/admin/daily-sales-sync/run", { method: "POST", body: "{}" });
          if (result.status !== "success") throw new Error(result.error || "Daily sales sync failed.");
          await refreshDashboard("Daily sales sync completed.", "store-settings");
        } catch (error) { notify(error.message, "workspace-message"); }
        finally { if (button.isConnected) button.disabled = false; }
        return;
      }
      if (action === "toggle-notifications") {
        const panel = root.querySelector("#dashboard-notifications");
        if (!panel) return;
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
        if (!panel.hidden) {
          try {
            await api.request("/api/admin/stock-alerts/read", { method: "POST", body: "{}" });
            (dashboardData.dashboardAlerts || []).forEach(item => { item.read = true; });
            button.querySelector("[data-alert-unread-dot]")?.remove();
          } catch (error) { notify(error.message, "workspace-message"); }
        }
        return;
      }
      if (action === "global-search-result") {
        event.preventDefault();
        const panelName = button.dataset.panel;
        const query = button.dataset.query || "";
        const results = root.querySelector("#global-search-results");
        if (results) results.hidden = true;
        if (panelName === "customers") {
          selectWorkspacePanel("customers", true);
          const field = root.querySelector('#customers [name="customerSearch"]');
          if (field) field.value = query;
          if (button.dataset.recordKey) await openCustomerProfile(button.dataset.recordKey);
        } else {
          selectWorkspacePanel(panelName, true);
          if (panelName === "products") {
            const field = root.querySelector('#product-catalog [name="productSearch"]');
            if (field) field.value = query;
            applyProductFilters();
          } else if (panelName === "orders") {
            const field = root.querySelector('#orders [name="orderSearch"]');
            if (field) field.value = query;
            applyWorkspaceFilters();
          }
        }
        return;
      }
      if (action === "edit-order-delivery") { openOrderDeliveryForm(button.dataset.id); return; }
      if (action === "advance-order") {
        const nextStatus = button.dataset.nextStatus;
        if (button.dataset.requiresTracking === "true") { openOrderDeliveryForm(button.dataset.id, nextStatus, true); return; }
        await api.request(`/api/orders/${encodeURIComponent(button.dataset.id)}/status`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
        await refreshDashboard(nextStatus === "completed" ? "Order marked delivered." : "Order marked packed.", "orders"); return;
      }
      if (action === "cancel-order") {
        if (!window.confirm("Cancel this online order and return its reserved stock?")) return;
        await api.request(`/api/orders/${encodeURIComponent(button.dataset.id)}/status`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) });
        await refreshDashboard("Online order cancelled and stock returned.", "orders"); return;
      }
      if (action === "profile") { selectWorkspacePanel("profile", true); return; }
      if (action === "logout") { await api.request("/api/auth/logout", { method: "POST", body: "{}" }); window.location.assign("/"); return; }
      if (action === "jump-orders") { selectWorkspacePanel("orders", true); return; }
      if (action === "close-form") { closeWorkspaceForm(); return; }
      if (action === "add-walk-in-customer") { pendingWalkInSaleDraft = null; openWalkInCustomerForm(); return; }
      if (action === "new-walk-in-sale") { pendingWalkInSaleDraft = null; openWalkInSaleForm(); return; }
      if (action === "add-walk-in-customer-for-sale") { pendingWalkInSaleDraft = captureWalkInSaleDraft(); openWalkInCustomerForm(); return; }
      if (action === "print-walk-in-sale") { printWalkInSale(button.dataset.id); return; }
      if (action === "view-customer") { await openCustomerProfile(button.dataset.id); return; }
      if (action === "back-customer-directory") {
        const slot = root.querySelector("[data-customer-profile-slot]");
        const overview = root.querySelector("[data-customer-directory-overview]");
        if (slot) { slot.hidden = true; slot.innerHTML = ""; delete slot.dataset.customerKey; }
        if (overview) overview.hidden = false;
        return;
      }
      if (action === "copy-credentials") {
        const text = `Email: ${button.dataset.email}\nTemporary password: ${button.dataset.password}`;
        if (!navigator.clipboard?.writeText) return notify("Clipboard access is unavailable. Copy the details from this one-time card.", "workspace-message");
        await navigator.clipboard.writeText(text); notify("One-time account details copied.", "workspace-message"); return;
      }
      if (action === "download-report") { downloadReport(); return; }
      if (action === "export-inventory-report") { downloadInventoryReport(); return; }
      if (action === "print-report") { printOwnerReport(); return; }
      if (action === "restock-pick" || action === "restock") {
        const selected = (dashboardData.inventoryVariants || []).find(item => item.variantId === button.dataset.id || item.productId === button.dataset.id);
        openStockOrderForm(selected?.variantId || ""); return;
      }
      if (action === "add-inventory-receipt") { openStockForm(); return; }
      if (action === "add-stock-order") { openStockOrderForm(); return; }
      if (action === "stock-order-details") { openStockOrderDetails(button.dataset.id); return; }
      if (action === "view-lots") { await openLots(button.dataset.id); return; }
      if (action === "adjust-stock") { openAdjustStockForm(button.dataset.id); return; }
      if (action === "place-stock-draft") {
        await api.request("/api/stock-orders", { method: "POST", body: JSON.stringify({ draftId: button.dataset.id }) });
        await refreshDashboard("Stock order placed.", "inventory"); setInventoryTab("stock-orders"); return;
      }
      if (action === "add-supplier") { openSupplierForm(); return; }
      if (action === "edit-supplier") { openSupplierForm(button.dataset.id); return; }
      if (action === "receive-stock-order") {
        if (!window.confirm("Mark this supplier order as received and add its quantities to inventory?")) return;
        await api.request("/api/stock-orders/" + encodeURIComponent(button.dataset.id), { method: "PATCH", body: JSON.stringify({ status: "received" }) });
        await refreshDashboard("Stock order received and inventory updated.", "inventory"); setInventoryTab("stock-orders"); return;
      }
      if (action === "cancel-stock-order") {
        openCancelStockOrder(button.dataset.id); return;
      }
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
      if (action === "edit-portal-user") { openPortalUserForm(button.dataset.id); return; }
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

  root.addEventListener("change", (event) => {
    const field = event.target;
    if (!field.closest("[data-cube-form]")) return;
    const name = field.name;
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

  root.addEventListener("change", async (event) => {
    const productChoice = event.target.closest('[data-stock-order-item] [name="productId"]');
    if (productChoice) {
      productChoice.closest("[data-stock-order-item]").querySelector("[data-stock-size-grid]").innerHTML = stockOrderSizeGrid(productChoice.value);
    }
    const supplierChoice = event.target.closest('[data-workspace-form="stock-order"] [name="supplierId"],[data-workspace-form="stock"] [name="supplierId"]');
    if (supplierChoice) {
      const supplier = (dashboardData.suppliers || []).find(item => item.id === supplierChoice.value);
      const courier = supplierChoice.form?.elements.namedItem("courier");
      if (courier) courier.value = supplier?.inboundCourier || "";
    }
    if (event.target.closest("#product-catalog")) applyProductFilters();
    if (event.target.closest("#inventory")) applyInventoryFilters();
    if (event.target.closest("#customers")) applyWorkspaceFilters();
    if (event.target.closest("#sales")) applySalesFilters();
    if (event.target.matches('[name="reportPeriod"],[name="reportMonth"],[name="reportYear"],[name="reportFrom"],[name="reportTo"],[name="reportBreakdown"]')) void loadOwnerReport();
    const saleForm = event.target.closest('[data-workspace-form="walk-in-sale"]');
    if (saleForm) updateWalkInSaleTotals(saleForm);
    const suspensionType = event.target.closest('[name="suspensionType"]');
    if (suspensionType) {
      const durationField = root.querySelector("[data-suspension-duration]");
      if (durationField) { const temporary = suspensionType.value === "temporary"; durationField.hidden = !temporary; durationField.querySelector("input").required = temporary; }
      return;
    }
    if (event.target.closest("#orders")) { orderHistoryPage = 1; applyWorkspaceFilters(); }
  });
  root.addEventListener("click", (event) => {
    const addWalkInSaleItem = event.target.closest("[data-add-walk-in-sale-item]");
    if (addWalkInSaleItem) {
      if (!dashboardData?.access.forms.includes("walk-in-sale")) return;
      const form = root.querySelector('[data-workspace-form="walk-in-sale"]');
      const list = form?.querySelector("[data-walk-in-sale-items]");
      if (list) {
        list.insertAdjacentHTML("beforeend", walkInSaleItemRow("", dashboardData.walkInSaleDefaults.defaultQuantity));
        updateWalkInSaleTotals(form);
      }
      return;
    }
    const removeWalkInSaleItem = event.target.closest("[data-remove-walk-in-sale-item]");
    if (removeWalkInSaleItem) {
      const form = removeWalkInSaleItem.closest('[data-workspace-form="walk-in-sale"]');
      const items = form?.querySelectorAll("[data-walk-in-sale-item]") || [];
      if (items.length > 1) {
        removeWalkInSaleItem.closest("[data-walk-in-sale-item]").remove();
        updateWalkInSaleTotals(form);
      }
      return;
    }
    const inventoryTab = event.target.closest("[data-inventory-tab]");
    if (inventoryTab) { setInventoryTab(inventoryTab.dataset.inventoryTab); return; }
    if (event.target.closest("[data-add-stock-order-item]")) {
      if (dashboardData?.access.role !== "owner") return;
      const list = root.querySelector("[data-stock-order-items]");
      if (list) list.insertAdjacentHTML("beforeend", stockOrderItemRow());
      return;
    }
    const removeStockOrderItem = event.target.closest("[data-remove-stock-order-item]");
    if (removeStockOrderItem) {
      if (dashboardData?.access.role !== "owner") return;
      const items = root.querySelectorAll("[data-stock-order-item]");
      if (items.length > 1) removeStockOrderItem.closest("[data-stock-order-item]").remove();
      return;
    }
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
    if (event.target.matches("[data-global-search]")) {
      clearTimeout(globalSearchTimer);
      const query = event.target.value;
      globalSearchTimer = setTimeout(() => { void searchAdminRecords(query); }, 220);
      return;
    }
    if (event.target.closest("#product-catalog")) applyProductFilters();
    if (event.target.closest("#inventory")) applyInventoryFilters();
    if (event.target.matches('[name="variantStock"]')) updateProductStockTotal();
    if (event.target.matches('[data-customer-account-search],#customers [name="customerSearch"],#orders [name="orderSearch"],#orders [name="orderDateFilter"]')) { orderHistoryPage = 1; applyWorkspaceFilters(); }
    const saleForm = event.target.closest('[data-workspace-form="walk-in-sale"]');
    if (saleForm) updateWalkInSaleTotals(saleForm);
    if (event.target.closest("#sales")) applySalesFilters();
  });
  setInterval(() => { void checkDashboardChanges(); }, 5000);
  window.addEventListener("focus", () => { void checkDashboardChanges(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkDashboardChanges();
  });
  window.addEventListener("hashchange", () => { if (dashboardData) selectWorkspacePanel(location.hash.slice(1) || "overview"); });
  window.addEventListener("popstate", route);
  route();
})();
