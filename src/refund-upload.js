const { readBuffer } = require("./security");
const { imageKind } = require("./image-kind");
const { MAX_PHOTO_BYTES } = require("../db/refunds");
function bad(message) { return Object.assign(new Error(message), { statusCode: 400 }); }
async function readRefundEvidence(request) {
  const contentType = String(request.headers["content-type"] || "");
  if (!/^multipart\/form-data\s*;/i.test(contentType)) throw bad("Upload the refund form with a product photo.");
  const buffer = await readBuffer(request, MAX_PHOTO_BYTES + 65536);
  let form;
  try { form = await new Response(buffer, { headers: { "Content-Type": contentType } }).formData(); }
  catch { throw bad("The refund form could not be read."); }
  const file = form.get("photo");
  if (!file || typeof file.arrayBuffer !== "function" || form.getAll("photo").length !== 1 || file.size > MAX_PHOTO_BYTES) {
    throw bad("Upload one JPG, PNG or WebP product photo up to 3 MB.");
  }
  const photo = Buffer.from(await file.arrayBuffer());
  if (file.type && file.type !== imageKind(photo)) throw bad("Upload a valid JPG, PNG or WebP image.");
  return { category: form.get("category"), description: form.get("description"), photo };
}
module.exports = { readRefundEvidence };
