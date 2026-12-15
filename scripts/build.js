const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The application is served directly by Node and Vercel. Check its source files
// before deployment without generating or rewriting the storefront assets.
const root = path.resolve(__dirname, "..");
const files = [path.join(root, "server.js")];
function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (entry.isFile() && file.endsWith(".js")) files.push(file);
  }
}
for (const directory of ["api", "db", "src", "public", "scripts"]) collect(path.join(root, directory));
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.error?.message || "Source check failed.\n");
    process.exit(1);
  }
}
console.log(`Checked ${files.length} JavaScript files.`);
