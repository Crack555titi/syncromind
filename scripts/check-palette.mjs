// Auditoría de Soberanía Cromática (regla 60-30-10). Sin IA, sin dependencias.
// Uso: node scripts/check-palette.mjs        (audita src/)
//      node scripts/check-palette.mjs --self-test
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, extname, relative } from "node:path";
import assert from "node:assert/strict";

const ALLOWED = new Set(["#121418", "#181b20", "#191c24", "#e0e0e0", "#4d76a1", "#ffb000", "#1b4332"]);
const AMBER = "#ffb000";
const EXTS = new Set([".css", ".ts", ".tsx", ".js", ".html", ".svelte", ".vue"]);
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)|(?<![-\w])(?:black|white)(?![-\w])/g; // no confundir con white-space

const hex2 = (n) => n.toString(16).padStart(2, "0");
function normalize(c) {
  c = c.toLowerCase().replace(/\s+/g, "");
  if (c === "black") return "#000000";
  if (c === "white") return "#ffffff";
  if (/^#[0-9a-f]{3,4}$/.test(c)) c = "#" + [...c.slice(1, 4)].map((x) => x + x).join("");
  if (/^#[0-9a-f]{8}$/.test(c)) c = c.slice(0, 7); // alpha permitido
  const m = c.match(/^rgba?\((\d+),(\d+),(\d+)/);
  if (m) c = "#" + m.slice(1, 4).map((v) => hex2(+v)).join("");
  return c; // hsl() queda sin normalizar => se reporta para revisión
}

export function audit(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [raw] of line.matchAll(COLOR_RE)) {
      const c = normalize(raw);
      if (!ALLOWED.has(c)) out.push({ line: i + 1, raw, kind: "fuera de paleta" });
      else if (c === AMBER) out.push({ line: i + 1, raw, kind: "ámbar: verificar que sea bloqueo/fin Pomodoro/sobrecarga" });
    }
  });
  return out;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (EXTS.has(extname(p))) yield p;
  }
}

if (process.argv.includes("--self-test")) {
  assert.equal(audit("color: #121418;").length, 0);
  assert.equal(audit("color: rgb(77, 118, 161);").length, 0); // #4D76A1
  assert.equal(audit("color: #4d76a180;").length, 0); // alpha
  assert.equal(audit("background: #000;")[0].kind, "fuera de paleta");
  assert.equal(audit("color: white;")[0].kind, "fuera de paleta");
  assert.equal(audit("white-space: nowrap;").length, 0);
  assert.match(audit("border: 1px dashed #FFB000;")[0].kind, /^ámbar/);
  console.log("self-test OK");
  process.exit(0);
}

const root = join(import.meta.dirname, "..");
const src = join(root, "src");
if (!existsSync(src)) { console.log("omitido: no existe src/"); process.exit(0); }

let errors = 0;
for (const file of walk(src)) {
  for (const f of audit(readFileSync(file, "utf8"))) {
    if (f.kind === "fuera de paleta") errors++;
    console.log(`${relative(root, file)}:${f.line} — ${f.raw} — ${f.kind}`);
  }
}
console.log(errors ? `\n${errors} color(es) fuera de paleta` : "\nPaleta OK");
process.exit(errors ? 1 : 0);
