const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { readRefundEvidence } = require("../src/refund-upload");
const { validateEvidence } = require("../db/refunds");
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);

async function upload(bytes, type) {
  const form = new FormData();
  form.set("category", "damaged"); form.set("description", "Seam was torn");
  form.set("photo", new Blob([bytes], { type }), "product.png");
  const request = new Request("http://localhost/refund", { method: "POST", body: form });
  const stream = Readable.from([Buffer.from(await request.arrayBuffer())]);
  stream.headers = { "content-type": request.headers.get("content-type") };
  return readRefundEvidence(stream);
}
test("multipart upload preserves category, description and photo", async () => {
  const evidence = await upload(png, "image/png");
  assert.equal(evidence.category, "damaged");
  assert.equal(evidence.description, "Seam was torn");
  assert.deepEqual(evidence.photo, png);
  assert.equal(validateEvidence(evidence).mime, "image/png");
});
test("mismatched image type is rejected", async () => {
  await assert.rejects(upload(png, "image/jpeg"), /valid JPG, PNG or WebP/);
});
