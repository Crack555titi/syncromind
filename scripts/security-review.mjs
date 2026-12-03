// Auditoría de seguridad con IA local y gratuita (Ollama). Nada sale de tu máquina.
// Uso: node scripts/security-review.mjs [archivo ...]
// Modelo: variable OLLAMA_MODEL (por defecto llama3.1:8b). Servidor: OLLAMA_HOST (por defecto http://127.0.0.1:11434).
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, extname, relative } from "node:path";

const HOST = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
const MODEL = process.env.OLLAMA_MODEL || "llama3.1:8b";
const MAX_CHARS = 20000; // shortcut: archivos más grandes se truncan; trocear si aparecen archivos así
const EXTS = new Set([".ts", ".tsx", ".js", ".html", ".rs", ".json", ".svelte", ".vue"]);
const root = join(import.meta.dirname, "..");

const SYSTEM = `Eres un auditor de seguridad de SyncroMind, app local-first en Tauri (Rust) + TypeScript.
Revisa SOLO estos riesgos:
1. XSS: HTML de notas Markdown insertado con innerHTML/insertAdjacentHTML/document.write/eval sin sanitizar (DOMPurify).
2. Claves API fuera del OS Keyring: texto plano, localStorage, config, logs.
3. Cifrado débil: AES no autenticado (ECB/CBC sin MAC), nonce fijo o reutilizado, clave hardcodeada, sin KDF fuerte (Argon2).
4. Hash SHA-256 confiado desde el frontend en vez de calcularse en Rust.
5. Tauri: CSP ausente o con unsafe-eval, permisos amplios, comandos sin validar rutas (path traversal).
6. Llamadas de red no declaradas (solo se permite Ollama local y APIs BYOK explícitas) o telemetría.
Hechos que NO son vulnerabilidades: asignar a textContent; usar un valor solo como clave de búsqueda en un objeto;
una CSP sin 'unsafe-eval'; el permiso "core:default" de Tauri. Ignora las categorías que no tengan código relacionado en el archivo.
Si no hay hallazgos reales responde exactamente: SIN HALLAZGOS
Si los hay, una línea por hallazgo, citando el código EXACTO de esa línea entre «»:
[crítico|alto|medio] línea N «código exacto» — riesgo — cómo se explota
No inventes problemas ni des consejos de estilo.`;

// Descarta alucinaciones: el código citado debe existir en la línea indicada.
export function verify(output, source) {
  const lines = source.split(/\r?\n/);
  return output.split("\n").filter((l) => {
    // Acepta «[alto] línea 2 «código» — …» y la variante que suele dar el modelo: «[alto] 2: código — …»
    const m = l.match(/\[(?:cr[ií]tico|alto|medio)\]\s*(?:l[ií]nea\s*)?(\d+)\s*:?\s*«?`?(.+?)`?»?\s+—/i);
    return m && (lines[+m[1] - 1] ?? "").includes(m[2].trim());
  });
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", "target", "gen", "icons"].includes(name) || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (EXTS.has(extname(p)) && !p.endsWith("package-lock.json")) yield p;
  }
}

async function review(file) {
  const source = readFileSync(file, "utf8");
  const numbered = source.slice(0, MAX_CHARS).split(/\r?\n/).map((l, i) => `${i + 1}: ${l}`).join("\n");
  const res = await fetch(`${HOST}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model: MODEL,
      stream: false,
      options: { temperature: 0, num_ctx: 16384 },
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Archivo: ${relative(root, file)}\n\n${numbered}` },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Ollama respondió ${res.status}: ${await res.text()}`);
  const raw = (await res.json()).message.content;
  if (process.env.DEBUG) console.error(`[crudo]\n${raw}\n`);
  return verify(raw, source);
}

if (process.argv.includes("--self-test")) {
  const src = "a\nel.innerHTML = nota;\nb";
  const assert = (await import("node:assert/strict")).default;
  assert.equal(verify("[alto] línea 2 «el.innerHTML = nota» — XSS — x", src).length, 1);
  assert.equal(verify("[alto] línea 1 «el.innerHTML = nota» — XSS — x", src).length, 0); // línea equivocada
  assert.equal(verify("1. [crítico] 2: el.innerHTML = nota; — XSS — x", src).length, 1); // formato libre del modelo
  assert.equal(verify("[alto] 2: location.hash — XSS — x", src).length, 0); // cita inventada
  assert.equal(verify("[alto] línea 2 — XSS sin cita", src).length, 0);
  assert.equal(verify("SIN HALLAZGOS", src).length, 0);
  console.log("self-test OK");
  process.exit(0);
}

try {
  await fetch(`${HOST}/api/tags`);
} catch {
  console.error(`No se puede conectar con Ollama en ${HOST}. Instálalo y ejecuta: ollama pull ${MODEL}`);
  process.exit(2);
}

const args = process.argv.slice(2);
const files = args.length ? args : ["src", "src-tauri/src", "src-tauri/tauri.conf.json", "src-tauri/capabilities"]
  .map((p) => join(root, p)).filter(existsSync)
  .flatMap((p) => (statSync(p).isDirectory() ? [...walk(p)] : [p]));
if (!files.length) { console.log("omitido: no hay código que auditar todavía"); process.exit(0); }

let flagged = 0;
for (const f of files) {
  const found = await review(f);
  if (found.length) flagged++;
  console.log(`## ${relative(root, f)}\n${found.length ? found.join("\n") : "SIN HALLAZGOS"}\n`);
}
console.log(`${flagged} archivo(s) con hallazgos de ${files.length} (modelo ${MODEL}; revisa manualmente, un modelo local puede equivocarse)`);
process.exit(flagged ? 1 : 0);
