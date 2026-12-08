// Builds data/taxonomy.json from Google's product taxonomy files.
// Usage: node scripts/build-taxonomy.mjs <taxonomy-with-ids.en-GB.txt> <taxonomy-with-ids.en-US.txt>
// Source: https://www.google.com/basepages/producttype/taxonomy-with-ids.<locale>.txt
// Output: { version, paths: { id: "en-GB path" }, aliases: { "en-US path": id } }
import fs from "node:fs";

function read(file) {
  const out = new Map();
  let version = "";
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (line.startsWith("#")) {
      version = line.split(":").slice(1).join(":").trim();
      continue;
    }
    const m = line.match(/^(\d+) - (.+)$/);
    if (m) out.set(Number(m[1]), m[2].trim());
  }
  return { out, version };
}

const [gbFile, usFile] = process.argv.slice(2);
const gb = read(gbFile);
const us = read(usFile);
const paths = Object.fromEntries([...gb.out].sort((a, b) => a[0] - b[0]));
const aliases = {};
for (const [id, path] of us.out) if (gb.out.get(id) !== path) aliases[path] = id;
fs.writeFileSync(
  "data/taxonomy.json",
  JSON.stringify({ version: gb.version, source: "Google product taxonomy en-GB, en-US aliases", paths, aliases }),
);
console.log(`Wrote ${Object.keys(paths).length} categories, ${Object.keys(aliases).length} en-US aliases`);
