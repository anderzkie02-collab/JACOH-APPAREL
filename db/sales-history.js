const PAGE_SIZE = 50;

function yearFor(value) {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en", { timeZone: "Asia/Manila", year: "numeric" }).format(parsed);
}

function paymentMethodLabel(method) {
  if (method === "cash") return "Cash";
  if (method === "cash_on_delivery") return "Cash on delivery";
  if (method === "paymongo") return "Online payment";
  return "Online payment";
}

function combineRecords(onlineOrders, walkInSales) {
  const online = (onlineOrders || []).map((order) => ({
    ...order,
    channel: "Online",
    channelKey: "online",
    recordType: "online_order",
    recordYear: yearFor(order.created_at),
    paymentMethodKey: String(order.paymentMethod || "online"),
    paymentMethodLabel: paymentMethodLabel(order.paymentMethod)
  }));
  const walkIn = (walkInSales || []).map((sale) => {
    const items = Array.isArray(sale.items) ? sale.items : [];
    const itemSummary = items.map((item) => String(item.itemName || "Item") + " · " + Number(item.quantity || 0)).join(", ") || "—";
    const saleId = String(sale.saleId || "");
    return {
      id: saleId,
      saleId,
      recordId: saleId,
      recordType: "walk_in_sale",
      channel: "Walk-in",
      channelKey: "walk_in",
      recordYear: yearFor(sale.createdAt),
      customer_name: String(sale.customerName || "Walk-in customer"),
      customerName: String(sale.customerName || "Walk-in customer"),
      email: "",
      created_at: sale.createdAt,
      createdAt: sale.createdAt,
      items: itemSummary,
      itemsSummary: itemSummary,
      itemQuantity: items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
      total: Number(sale.total) || 0,
      paymentMethod: "cash",
      paymentMethodKey: "cash",
      paymentMethodLabel: "Cash",
      paymentLabel: "Cash",
      paymentStatus: "paid",
      status: "walk_in_sale",
      adminStatusKey: "walk_in_sale",
      adminStatusLabel: "Recorded sale",
      statusClass: "status-done",
      logisticsName: "",
      courierName: "",
      trackingNumber: "",
      actions: []
    };
  });
  return [...online, ...walkIn].sort((left, right) =>
    new Date(right.created_at).getTime() - new Date(left.created_at).getTime() ||
    String(right.id).localeCompare(String(left.id))
  );
}

function buildFilters(records) {
  const uniqueOptions = (key, label) => {
    const values = new Map();
    for (const record of records || []) {
      const value = String(record[key] || "");
      if (value && !values.has(value)) values.set(value, String(record[label] || value));
    }
    return [...values.entries()].map(([value, text]) => ({ value, label: text }));
  };
  const channelOptions = uniqueOptions("channelKey", "channel").sort((a, b) => a.label.localeCompare(b.label));
  const paymentOptions = uniqueOptions("paymentMethodKey", "paymentMethodLabel").sort((a, b) => a.label.localeCompare(b.label));
  const yearOptions = [...new Set((records || []).map((record) => String(record.recordYear || "")).filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a))
    .map((year) => ({ value: year, label: year }));
  return {
    channelOptions: [{ value: "", label: "All channels" }, ...channelOptions],
    paymentOptions: [{ value: "", label: "All payment methods" }, ...paymentOptions],
    yearOptions: [{ value: "", label: "All years" }, ...yearOptions]
  };
}

module.exports = { PAGE_SIZE, combineRecords, buildFilters };
