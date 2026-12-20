// Fails when renderer CSS adds a raw colour instead of using apps/desktop/renderer/tokens.css.
// Raw colours that are allowed (timeline lanes, platform logos, a few one-off shades) are listed in
// scripts/ui-colors-baseline.json. Run with --update to rewrite that list after an intended change.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "apps/desktop/renderer");
const baselineFile = path.join(root, "scripts/ui-colors-baseline.json");
const COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b(?![\w-])|\b(?:rgba?|hsla?)\([^()]*\)/g;

const strip = (css) => css
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
  .replace(/url\([^)]*\)/g, (m) => m.replace(/[^\n]/g, " "));

const found = {};
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".css") && f !== "tokens.css").sort()) {
  const counts = {};
  for (const m of strip(fs.readFileSync(path.join(dir, name), "utf8")).matchAll(COLOUR)) {
    if (m[0].includes("var(")) continue;
    const key = m[0].toLowerCase().replace(/\s+/g, "");
    counts[key] = (counts[key] || 0) + 1;
  }
  if (Object.keys(counts).length) found[name] = counts;
}

if (process.argv.includes("--update")) {
  fs.writeFileSync(baselineFile, JSON.stringify(found, null, 1) + "\n");
  console.log("ui colours: baseline updated");
  process.exit(0);
}

const baseline = JSON.parse(fs.readFileSync(baselineFile, "utf8"));
const problems = [];
for (const [file, counts] of Object.entries(found)) {
  for (const [colour, n] of Object.entries(counts)) {
    const allowed = baseline[file]?.[colour] || 0;
    if (n > allowed) problems.push(`${file}: ${colour} used ${n}× (allowed ${allowed})`);
  }
}
if (problems.length) {
  console.error("Raw colours found. Use the names in apps/desktop/renderer/tokens.css instead:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("ui colours: ok");
