// Publish only the public site. Keep the app, migrations and server code out of the CDN.
const { cpSync, mkdirSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const out = join(__dirname, "..", "dist");
mkdirSync(out, { recursive: true });
for (const name of readdirSync(__dirname)) {
  if (/\.html$/.test(name) || ["style.css", "buddy.png", "account.js", "content"].includes(name)) {
    cpSync(join(__dirname, name), join(out, name), { recursive: true });
  }
}
