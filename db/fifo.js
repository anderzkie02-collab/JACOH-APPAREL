function fail(message, statusCode = 409) {
  throw Object.assign(new Error(message), { statusCode });
}

async function callFifo(connection, sql, args) {
  try {
    const [rows] = await connection.execute(sql, args);
    return rows[0]?.result;
  } catch (error) {
    if (error.code === "22023" && error.message === "Not enough stock for this quantity.")
      fail("There is not enough stock for the selected quantity.");
    if (error.code === "22023") fail("This stock change could not be completed. Refresh and try again.");
    if (error.code === "42501") fail("Access denied.", 403);
    console.error("FIFO database error", error);
    fail("The stock change could not be completed. Please try again.", 500);
  }
}

const deductSale = (connection, kind, itemId, actorId) =>
  callFifo(connection, "SELECT public.jacoh_fifo_sale(?,?,?) result", [kind, itemId, actorId]);
const restoreOrder = (connection, orderId, actorId) =>
  callFifo(connection, "SELECT public.jacoh_fifo_restore_order(?,?) result", [orderId, actorId ?? null]);
const notifications = (connection, actorId) =>
  callFifo(connection, "SELECT public.jacoh_fifo_notifications(?) result", [actorId]);

module.exports = { callFifo, deductSale, restoreOrder, notifications };
