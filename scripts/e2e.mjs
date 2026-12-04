// Prueba de punta a punta de la app NATIVA (backend real: cifrado, llavero, Ollama), sin ratón:
// abre SyncroMind con la depuración de WebView2 y pulsa todos los botones por el protocolo de DevTools (CDP).
// Usa una carpeta de datos aparte (identificador com.syncromind.prueba) que se borra al empezar.
// Uso: node scripts/e2e.mjs [carpeta-capturas]     (por defecto e2e-capturas/)
import { spawn, spawnSync, execSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const root = join(import.meta.dirname, "..");
const salida = join(root, process.argv[2] ?? "e2e-capturas");
const PUERTO = 9222;
const ID = "com.syncromind.prueba";
const datosPrueba = join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), ID);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

rmSync(salida, { recursive: true, force: true });
mkdirSync(salida, { recursive: true });
rmSync(datosPrueba, { recursive: true, force: true }); // solo datos de prueba, nunca los reales

// Si Vite ya sirve el puerto 1420, no arrancar otro (strictPort lo haría fallar).
const viteActivo = await fetch("http://localhost:1420").then(() => true, () => false);
const config = JSON.stringify({ identifier: ID, ...(viteActivo ? { build: { beforeDevCommand: "" } } : {}) });
const app = spawn(`npx tauri dev --config "${config.replace(/"/g, '\\"')}"`, {
  cwd: root,
  shell: true,
  env: {
    ...process.env,
    PATH: `${join(homedir(), ".cargo", "bin")};${process.env.PATH}`,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO}`,
    SYNCROMIND_PUERTO: "47999", // no choca con una SyncroMind instalada que esté recibiendo en 47823
  },
  stdio: "ignore",
});
const cerrar = () => {
  try { execSync(`taskkill /pid ${app.pid} /T /F`, { stdio: "ignore" }); } catch { /* ya cerrada */ }
};
process.on("exit", cerrar);

// Esperar a que la ventana exponga DevTools (la primera compilación puede tardar minutos).
let pagina;
for (let i = 0; i < 300 && !pagina; i++) {
  pagina = await fetch(`http://127.0.0.1:${PUERTO}/json`).then((r) => r.json(), () => [])
    .then((ps) => ps.find((p) => p.type === "page" && p.url.includes("localhost:1420")));
  if (!pagina) await espera(1000);
}
if (!pagina) { console.error("La app no abrió DevTools en 5 minutos."); process.exit(2); }

// ---- Cliente CDP mínimo (WebSocket nativo de Node) ----
const ws = new WebSocket(pagina.webSocketDebuggerUrl);
await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = mal; });
let n = 0;
const pendientes = new Map();
const erroresConsola = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pendientes.has(m.id)) { pendientes.get(m.id)(m); pendientes.delete(m.id); }
  else if (m.method === "Runtime.exceptionThrown") erroresConsola.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") erroresConsola.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
};
const cdp = (method, params = {}) => new Promise((ok, mal) => {
  const id = ++n;
  pendientes.set(id, (m) => (m.error ? mal(new Error(m.error.message)) : ok(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
await cdp("Runtime.enable");

const AYUDANTES = `
  window.__e2e = {
    q: (s) => { const e = document.querySelector(s); if (!e) throw new Error("No existe " + s); return e; },
    texto: (s) => window.__e2e.q(s).textContent.trim(),
    visible: (s) => { const e = document.querySelector(s); return !!e && !e.closest("[hidden]") && e.getClientRects().length > 0; },
    clic: (s) => { const e = window.__e2e.q(s); if (e.disabled) throw new Error("Deshabilitado: " + s); e.click(); },
    escribir: (s, v) => { const e = window.__e2e.q(s); e.focus(); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); },
    enviar: (s) => window.__e2e.q(s).requestSubmit(),
    ir: (h) => { location.hash = h; },
    esperar: async (fn, ms = 15000, que = "condición") => {
      const fin = Date.now() + ms;
      while (Date.now() < fin) { try { const v = await fn(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 200)); }
      throw new Error("Tiempo agotado esperando " + que);
    },
  };`;

/** Ejecuta código en la página (con __e2e disponible como `$`) y devuelve el valor. */
async function js(cuerpo) {
  const r = await cdp("Runtime.evaluate", {
    expression: `(async () => { if (!window.__e2e) { ${AYUDANTES} } const $ = window.__e2e; ${cuerpo} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
  return r.result.value;
}

/** Teclado real por CDP: el texto llega como si se tecleara. */
const teclear = (text) => cdp("Input.insertText", { text });
async function tecla(key) {
  const vk = { Enter: 13, Backspace: 8, Escape: 27 }[key];
  for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: vk });
}

/** Cliente MCP mínimo: lanza `syncromind --mcp` como haría Claude Desktop y devuelve las respuestas JSON-RPC. */
function mcp(...llamadas) {
  const exe = join(root, "src-tauri", "target", "debug", process.platform === "win32" ? "syncromind.exe" : "syncromind");
  const msgs = [
    { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    ...llamadas.map(([name, args], i) => (name === "tools/list" ? { jsonrpc: "2.0", id: i + 1, method: "tools/list" } : { jsonrpc: "2.0", id: i + 1, method: "tools/call", params: { name, arguments: args } })),
  ];
  const entrada = msgs.map((m) => JSON.stringify(m)).join("\n") + "\n";
  const r = spawnSync(exe, ["--mcp"], { input: entrada, encoding: "utf8", env: { ...process.env, SYNCROMIND_DATOS: datosPrueba }, timeout: 20000 });
  if (r.status !== 0) throw new Error(`mcp salió con ${r.status}: ${r.stderr}`);
  return r.stdout.trim().split("\n").map((l) => JSON.parse(l));
}
const textoMcp = (resp) => ({ error: !!resp.result?.isError, texto: resp.result?.content?.[0]?.text ?? JSON.stringify(resp.error) });

let capturas = 0;
async function captura(nombre) {
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(salida, `${String(++capturas).padStart(2, "0")}-${nombre}.png`), Buffer.from(data, "base64"));
}

const resultados = [];
async function paso(nombre, fn) {
  const t = Date.now();
  try {
    const detalle = await fn();
    resultados.push({ nombre, ok: true, detalle });
    console.log(`✔ ${nombre}${detalle ? ` — ${detalle}` : ""} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    resultados.push({ nombre, ok: false, detalle: e.message });
    console.log(`✘ ${nombre} — ${e.message}`);
    await captura(`FALLO-${nombre.replace(/\W+/g, "_").slice(0, 40)}`).catch(() => {});
  }
}

const NOTA = "E2E/Geografia";
const HECHO = "La capital de Francia es París. París está a orillas del río Sena.";

// =================== Pruebas ===================
await js(`await $.esperar(() => document.readyState === "complete")`);

await espera(3000); // con la compilación en caché la ventana abre antes de que Vite termine y recarga la página

await paso("Dashboard carga sin datos", async () => {
  await js(`$.ir(""); await $.esperar(() => $.texto("#racha-actual") === "0" && $.visible("#habitos-tabla"), 10000, "racha 0 y hábitos")`);
  await captura("dashboard-vacio");
  return await js(`return [$.texto("#m-sesiones"), $.texto("#m-pct"), $.texto("#m-notas"), $.texto("#m-estudio")].join(" · ")`);
});

await paso("Barra inferior: los 4 botones navegan", async () => js(`
  for (const [m, vista] of [["boveda","#vista-boveda"],["estudio","#vista-estudio"],["gimnasio","#vista-gimnasio"],["","#dashboard"]]) {
    $.clic('.barra-inferior a[data-modulo="' + m + '"]');
    await $.esperar(() => $.visible(vista) && $.q('.barra-inferior a.activo').dataset.modulo === m, 3000, vista);
  }
  return "Inicio, Bóveda, Estudio, Gimnasio";`));

await paso("Dashboard: baldosas y métricas enlazan a su módulo", async () => js(`
  const enlaces = [...document.querySelectorAll("#dashboard a.baldosa, #dashboard a.metrica")];
  for (const a of enlaces) { $.ir(""); await $.esperar(() => $.visible("#dashboard")); a.click(); await $.esperar(() => location.hash === a.getAttribute("href"), 3000, a.getAttribute("href")); }
  return enlaces.length + " enlaces";`));

await paso("Ajustes: Ollama conectado y guardar ajustes", async () => {
  const r = await js(`
    $.clic(".ajustes-enlace");
    await $.esperar(() => $.texto("#aj-ollama-estado").length > 0, 8000, "estado de Ollama");
    $.clic("#aj-guardar");
    await $.esperar(() => $.texto("#aj-msg") === "Ajustes guardados.", 5000, "confirmación");
    return $.texto("#aj-ollama-estado");`);
  await captura("ajustes");
  if (!r.startsWith("Conectado")) throw new Error(r);
  return r;
});

await paso("Ajustes: clave Gemini de prueba (guardar y borrar)", async () => js(`
  if ($.texto("#aj-clave-estado").startsWith("Clave guardada")) return "omitido: ya hay una clave real; no se toca";
  if (!$.q("#aj-respaldo").disabled) throw new Error("respaldo activable sin clave");
  $.escribir("#aj-clave", "PRUEBA-E2E-NO-ES-UNA-CLAVE");
  $.enviar("#aj-clave-form");
  await $.esperar(() => $.texto("#aj-clave-estado").startsWith("Clave guardada"), 5000, "clave guardada");
  if ($.q("#aj-clave").value !== "") throw new Error("la clave quedó en el campo");
  if ($.q("#aj-respaldo").disabled) throw new Error("respaldo sigue deshabilitado");
  $.clic("#aj-borrar");
  await $.esperar(() => $.texto("#aj-clave-estado") === "Sin clave guardada.", 5000, "clave borrada");
  return "guardada en el llavero, oculta en la interfaz y borrada";`));

await paso("Bóveda: rechaza rutas peligrosas", async () => js(`
  $.ir("#boveda"); await $.esperar(() => $.visible("#vista-boveda"));
  $.escribir("#nueva-ruta", "../fuera"); $.enviar("#nueva-nota");
  await $.esperar(() => $.visible("#error") && $.texto("#error").startsWith("Ruta no válida"), 5000, "error de ruta");
  return $.texto("#error");`));

await paso("Bóveda: crear, escribir, autoguardar y releer cifrado", async () => js(`
  $.escribir("#nueva-ruta", "${NOTA}"); $.enviar("#nueva-nota");
  await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !$.q("#editor").disabled, 8000, "nota abierta");
  $.escribir("#editor", "# Geografía\\n${HECHO}");
  await new Promise((r) => setTimeout(r, 1200)); // autoguardado (600 ms)
  $.escribir("#nueva-ruta", "E2E/Otra"); $.enviar("#nueva-nota");
  await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra", 8000, "segunda nota");
  $.clic('[data-ruta="${NOTA}"]');
  await $.esperar(() => $.q("#editor").value.includes("río Sena"), 8000, "contenido releído");
  if (!$.visible("#cifrado")) throw new Error("falta el punto de cifrado");
  return "persistido y descifrado";`));

await paso("Bóveda: no deja crear una nota duplicada", async () => js(`
  $.escribir("#nueva-ruta", "${NOTA}"); $.enviar("#nueva-nota");
  await $.esperar(() => $.texto("#error").startsWith("Ya existe"), 5000, "error de duplicado");
  return $.texto("#error");`));

await paso("Bóveda: [[enlace]], modo lectura saneado y enlaces entrantes", async () => {
  const r = await js(`
    $.clic('[data-ruta="E2E/Otra"]');
    await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
    $.escribir("#editor", "Ver [[Geografia|la capital]] <img src=x onerror=alert(1)> [externo](https://example.com)");
    await new Promise((r) => setTimeout(r, 1200));
    $.clic("#modo");
    await $.esperar(() => $.visible("#lectura") && $.q("#lectura a.enlace-interno"), 3000, "modo lectura");
    if ($.q("#lectura img")?.getAttribute("onerror")) throw new Error("onerror sin sanear");
    $.q("#lectura a[href]").click();
    if (location.hash !== "#boveda") throw new Error("un enlace externo navegó fuera");
    $.q("#lectura a.enlace-interno").click();
    await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}", 8000, "seguir [[enlace]]");
    await $.esperar(() => [...document.querySelectorAll("#enlaces .nota")].some((b) => b.dataset.ruta === "E2E/Otra"), 8000, "enlace entrante");
    $.clic("#modo");
    await $.esperar(() => $.visible("#editor"), 3000, "volver a edición");
    return "lectura saneada, enlace seguido, entrante: E2E/Otra";`);
  await captura("boveda-obsidian");
  return r;
});

await paso("Bóveda v0.2: grafo local, menciones, #etiquetas y búsqueda avanzada", async () => {
  const r = await js(`
    $.clic('[data-ruta="E2E/Otra"]');
    await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
    $.escribir("#editor", "Ver [[Geografia|la capital]] y [[Inexistente]] #viaje #europa\\nHablando de geografia en general.");
    await new Promise((r) => setTimeout(r, 1200));
    await $.esperar(() => document.querySelectorAll("#grafo .grafo-nodo").length === 3, 8000, "grafo con 2 vecinos + activo");
    if (!$.q("#grafo .grafo-nodo.activo")) throw new Error("sin nodo activo");
    if (!$.q("#salientes .nota.fantasma")) throw new Error("enlace a nota inexistente no marcado");
    await $.esperar(() => [...document.querySelectorAll("#etiquetas .etiqueta")].some((b) => b.textContent === "#viaje"), 8000, "etiqueta #viaje");
    $.escribir("#buscar-nota", '#viaje "hablando de"');
    await $.esperar(() => [...document.querySelectorAll("#arbol .nota")].map((b) => b.dataset.ruta).join() === "E2E/Otra", 5000, "búsqueda avanzada");
    $.escribir("#buscar-nota", "");
    $.clic('[data-ruta="${NOTA}"]');
    await $.esperar(() => [...document.querySelectorAll("#menciones .nota")].some((b) => b.dataset.ruta === "E2E/Otra") === false && $.texto("#nota-titulo") === "${NOTA}", 8000, "nota Geografia");
    return "grafo, enlaces fantasma, #etiquetas y #tag + frase exacta OK";`);
  await captura("boveda-grafo");
  return r;
});

await paso("Bóveda v0.2: autocompletado [[ ", async () => js(`
  $.clic('[data-ruta="E2E/Otra"]');
  await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
  const e = $.q("#editor"); e.focus(); e.setSelectionRange(e.value.length, e.value.length);
  e.setRangeText("\\n[[Geog", e.value.length, e.value.length, "end"); e.dispatchEvent(new Event("input"));
  await $.esperar(() => [...document.querySelectorAll(".hoja .menu-bloques .opcion")].some((o) => o.textContent.includes("Geografia")), 3000, "sugerencias");
  e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await $.esperar(() => e.value.endsWith("[[Geografia]]"), 3000, "enlace completado");
  return "[[Geog → [[Geografia]]";`));

await paso("Bóveda v0.2: snapshot y restaurar versión", async () => js(`
  $.clic('[data-ruta="E2E/Otra"]');
  await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
  const antes = $.q("#editor").value;
  $.escribir("#editor", "Texto corto"); // cambio grande → snapshot de la versión anterior
  await new Promise((r) => setTimeout(r, 1200));
  $.q("#versiones-panel").open = true; $.q("#versiones-panel").dispatchEvent(new Event("toggle"));
  await $.esperar(() => document.querySelectorAll("#versiones .nota").length >= 1, 8000, "versión guardada");
  $.q("#versiones .nota").click();
  await $.esperar(() => $.visible("#version-banner"), 5000, "vista de versión"); // RESTAURAR solo existe con la versión abierta
  window.confirm = () => true;
  const n = document.querySelectorAll("#versiones .nota").length;
  $.clic("#version-restaurar");
  try {
    await $.esperar(() => $.q("#editor").value === antes, 8000, "contenido restaurado");
  } catch {
    throw new Error("no restauró · versiones=" + n + " · error=" + ($.visible("#error") ? $.texto("#error") : "-") + " · banner=" + $.visible("#version-banner") + " · editor=" + JSON.stringify($.q("#editor").value.slice(0, 40)) + " · esperado=" + JSON.stringify(antes.slice(0, 40)));
  }
  return "snapshot cifrado restaurado";`));

await paso("Bóveda: buscar y plegar carpetas", async () => js(`
  $.escribir("#buscar-nota", "geogra");
  const vistas = [...document.querySelectorAll("#arbol .nota")].map((b) => b.dataset.ruta);
  if (vistas.join() !== "${NOTA}") throw new Error("filtro: " + vistas.join());
  $.escribir("#buscar-nota", "");
  const det = $.q("#arbol details"); det.querySelector("summary").click();
  await $.esperar(() => !det.open, 2000, "carpeta plegada");
  det.querySelector("summary").click();
  return "filtro y plegado OK";`));

await paso("Bóveda: candado muestra el SHA-256", async () => {
  const h = await js(`
    $.clic('[data-ruta="${NOTA}"]'); // los pasos de IA que siguen preguntan sobre esta nota
    await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && $.q("#editor").value.includes("Sena"), 8000, "nota Geografia");
    const e = $.q("#editor"); e.focus(); e.setSelectionRange(0, 6); e.dispatchEvent(new Event("select"));
    await $.esperar(() => $.visible("#candado"), 3000, "candado");
    $.clic("#candado");
    await $.esperar(() => $.visible("#hash"), 3000, "hash");
    return $.texto("#hash");`);
  await captura("boveda-candado");
  if (!/SHA-256 · [0-9a-f]{64}$/.test(h)) throw new Error(h);
  return h.slice(0, 26) + "…";
});

await paso("Bóveda: crear con título + carpeta y barra de formato (título, negrita, lista, #etiqueta)", async () => {
  const r = await js(`
    $.escribir("#nueva-carpeta", "E2E/Sub"); $.escribir("#nueva-ruta", "Formato, prueba (1)"); $.enviar("#nueva-nota");
    await $.esperar(() => $.texto("#nota-titulo") === "E2E/Sub/Formato, prueba (1)" && !$.q("#editor").disabled, 8000, "nota en carpeta");
    if ($.q("#nueva-carpeta").value) throw new Error("la carpeta no se limpió"); // queda para la próxima? no: se limpia
    if (!$.visible("#formato")) throw new Error("sin barra de formato");
    $.escribir("#editor", "hola");
    const e = $.q("#editor"); e.setSelectionRange(0, 4);
    $.clic('#formato [data-envolver="**"]');
    if (e.value !== "**hola**") throw new Error("negrita: " + JSON.stringify(e.value));
    $.q("#formato-titulo").value = "## "; $.q("#formato-titulo").dispatchEvent(new Event("change"));
    if (e.value !== "## **hola**") throw new Error("título: " + JSON.stringify(e.value));
    e.setSelectionRange(e.value.length, e.value.length);
    $.clic('#formato [data-insertar]:not([data-insertar="[["])');
    $.clic('#formato [data-linea="- [ ] "]');
    if (!e.value.endsWith("---\\n- [ ] ")) throw new Error("separador/tarea: " + JSON.stringify(e.value));
    $.q("#formato-tag").value = "mi tag";
    $.q("#formato-tag").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    if (!e.value.includes("#mi-tag")) throw new Error("etiqueta: " + JSON.stringify(e.value));
    await new Promise((r) => setTimeout(r, 1200));
    await $.esperar(() => [...$.q("#carpetas-existentes").options].some((o) => o.value === "E2E/Sub"), 5000, "carpeta sugerida");
    return JSON.stringify(e.value);`);
  await captura("boveda-formato");
  return r;
});

await paso("Bóveda: eliminar nota y carpeta para siempre (aviso, cancelar y confirmar)", async () => {
  const r = await js(`
    const dlg = () => document.querySelector("dialog.dialogo[open]");
    $.clic("#eliminar-nota");
    await $.esperar(dlg, 3000, "aviso");
    if (!dlg().textContent.includes("para siempre")) throw new Error("el aviso no dice que es para siempre");
    dlg().querySelector(".boton:not(.boton-critico)").click(); // CANCELAR
    if (dlg() || $.texto("#nota-titulo") !== "E2E/Sub/Formato, prueba (1)") throw new Error("cancelar borró o no cerró");
    $.clic("#eliminar-nota");
    await $.esperar(dlg, 3000, "aviso 2");
    dlg().querySelector(".boton-critico").click();
    await $.esperar(() => !document.querySelector('#arbol [data-ruta="E2E/Sub/Formato, prueba (1)"]') && $.q("#eliminar-nota").disabled, 8000, "nota eliminada");
    for (const n of ["A", "B"]) {
      $.escribir("#nueva-carpeta", "E2E/Borrar"); $.escribir("#nueva-ruta", n); $.enviar("#nueva-nota");
      await $.esperar(() => $.texto("#nota-titulo") === "E2E/Borrar/" + n, 8000, "nota " + n);
    }
    const sum = [...document.querySelectorAll("#arbol summary")].find((s) => s.querySelector("span")?.textContent === "Borrar");
    sum.querySelector(".carpeta-borrar").click();
    await $.esperar(dlg, 3000, "aviso carpeta");
    if (!dlg().textContent.includes("2 nota(s)")) throw new Error("no cuenta las notas: " + dlg().textContent);
    dlg().querySelector(".boton-critico").click();
    await $.esperar(() => ![...document.querySelectorAll("#arbol .nota")].some((b) => b.dataset.ruta.startsWith("E2E/Borrar/")), 8000, "carpeta eliminada");
    if (!document.querySelector('#arbol [data-ruta="${NOTA}"]')) throw new Error("borró de más");
    if (!$.q("#editor").disabled) throw new Error("el editor sigue con la nota borrada");
    $.clic('[data-ruta="${NOTA}"]'); // los pasos de IA que siguen preguntan sobre esta nota
    await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !$.q("#editor").disabled, 8000, "nota Geografia");
    return "nota y carpeta (2 notas) eliminadas; cancelar no borra";`);
  return r;
});

await paso("Bóveda: subrayado, resaltado, fuente y clic derecho → IA sobre la selección", async () => {
  const r = await js(`
    $.clic('[data-ruta="E2E/Otra"]');
    await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
    $.escribir("#editor", "palabra clave");
    const e = $.q("#editor");
    e.setSelectionRange(0, 7); $.clic('#formato [data-envolver="=="]');
    e.setSelectionRange(e.value.length - 5, e.value.length); $.clic('#formato [data-cierre]');
    if (e.value !== "==palabra== <u>clave</u>") throw new Error(JSON.stringify(e.value));
    const f = $.q(".selector-fuente"); f.value = "serif"; f.dispatchEvent(new Event("change"));
    if (!getComputedStyle(e).fontFamily.includes("Georgia") || localStorage.getItem("syncromind:fuente") !== "serif") throw new Error("fuente no aplicada");
    f.value = ""; f.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 1200));
    $.clic("#modo");
    await $.esperar(() => $.q("#lectura mark")?.textContent === "palabra" && $.q("#lectura u")?.textContent === "clave", 3000, "resaltado y subrayado en lectura");
    $.clic("#modo");
    await $.esperar(() => $.visible("#editor"), 3000, "edición");
    e.focus(); e.setSelectionRange(2, 9);
    e.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }));
    await $.esperar(() => $.visible(".menu-ia"), 2000, "menú de IA");
    [...document.querySelectorAll(".menu-ia .opcion")].find((o) => o.textContent === "Explicar con IA").click();
    const t = await $.esperar(() => !$.q(".panel-ia .ia-respuesta").classList.contains("pensando") && $.texto(".panel-ia .ia-respuesta"), 180000, "respuesta IA");
    if (/Ollama no responde|no válida/.test(t)) throw new Error(t);
    $.q(".panel-ia .carpeta-borrar").click();
    $.clic('[data-ruta="${NOTA}"]');
    await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !$.q("#editor").disabled, 8000, "nota Geografia");
    return "==resaltado==, <u>subrayado</u>, fuente serif; IA: " + t.replace(/\s+/g, " ").slice(0, 50) + "…";`);
  return r;
});

for (const [accion, sel] of [["resumir", '.ia-acciones > [data-accion="resumir"]'], ["explicar", '.ia-acciones > [data-accion="explicar"]'], ["preguntas", '.ia-acciones > [data-accion="preguntas"]']]) {
  await paso(`Bóveda IA: ${accion.toUpperCase()}`, async () => js(`
    $.clic('${sel}');
    const t = await $.esperar(() => !$.q("#ia-respuesta").classList.contains("pensando") && $.texto("#ia-respuesta"), 180000, "respuesta IA");
    if (/Ollama no responde|no válida/.test(t)) throw new Error(t);
    return t.replace(/\\s+/g, " ").slice(0, 70) + "…";`));
}

await paso("Bóveda IA: PREGUNTAR libre", async () => {
  const t = await js(`
    $.escribir("#ia-pregunta", "¿Qué río pasa por la capital?"); $.enviar("#ia-form");
    return await $.esperar(() => !$.q("#ia-respuesta").classList.contains("pensando") && $.texto("#ia-respuesta"), 180000, "respuesta IA");`);
  await captura("boveda-ia");
  if (!/Sena/i.test(t)) throw new Error("no menciona el Sena: " + t.slice(0, 120));
  return t.replace(/\s+/g, " ").slice(0, 70) + "…";
});

await paso("MCP: apagado por defecto, la IA externa no lee nada", async () => {
  const [ini, r] = mcp(["listar_notas", {}]);
  if (ini.result?.serverInfo?.name !== "syncromind") throw new Error(JSON.stringify(ini));
  const t = textoMcp(r);
  if (!t.error || !t.texto.includes("desactivado")) throw new Error(JSON.stringify(t));
  return "initialize OK · " + t.texto.slice(0, 50) + "…";
});

await paso("MCP: activado en Ajustes, la IA externa busca y lee (y respeta exclusiones)", async () => {
  await js(`
    $.clic(".ajustes-enlace");
    await $.esperar(() => $.texto("#aj-mcp-config").includes("--mcp"), 8000, "configuración MCP");
    $.q("#aj-mcp").checked = true;
    $.escribir("#aj-mcp-excluir", "Sesiones");
    $.clic("#aj-guardar");
    await $.esperar(() => $.texto("#aj-msg") === "Ajustes guardados.", 5000, "guardado");`);
  await captura("ajustes-mcp");
  const [, herr, busca, lee, excl, peligro] = mcp(
    ["tools/list"],
    ["buscar_notas", { consulta: '"río Sena"' }],
    ["leer_nota", { ruta: NOTA }],
    ["leer_nota", { ruta: "Sesiones/Gimnasio 2026-01-01" }],
    ["leer_nota", { ruta: "../fuera" }],
  );
  if (herr.result.tools.length !== 3) throw new Error("herramientas: " + JSON.stringify(herr.result));
  const b = textoMcp(busca), l = textoMcp(lee), x = textoMcp(excl), p = textoMcp(peligro);
  if (b.error || b.texto !== NOTA) throw new Error("buscar: " + JSON.stringify(b));
  if (l.error || !l.texto.includes("río Sena")) throw new Error("leer: " + JSON.stringify(l));
  if (!x.error || !x.texto.includes("excluida")) throw new Error("exclusión: " + JSON.stringify(x));
  if (!p.error) throw new Error("ruta peligrosa aceptada");
  return `3 herramientas · buscar «río Sena» → ${NOTA} · leer OK · Sesiones/ excluida · ../ rechazada`;
});

await paso("Gimnasio: añadir ejercicio y rechazar duplicado", async () => js(`
  $.ir("#gimnasio"); await $.esperar(() => $.visible("#vista-gimnasio"));
  $.escribir("#ej-nombre", "Sentadilla"); $.q("#ej-enfoque").value = "Fuerza"; $.escribir("#ej-objetivo", "2400"); $.enviar("#nuevo-ejercicio");
  await $.esperar(() => document.querySelectorAll(".ejercicio .ej-nombre").length >= 2, 5000, "tarjeta");
  $.escribir("#ej-nombre", "sentadilla"); $.escribir("#ej-objetivo", "100"); $.enviar("#nuevo-ejercicio");
  await $.esperar(() => $.texto("#gim-msg").startsWith("Ya existe"), 5000, "error duplicado");
  return $.texto("#gim-msg");`));

await paso("Gimnasio: REGISTRAR supera objetivo y SUBIR OBJETIVO", async () => {
  const r = await js(`
    const t = () => [...document.querySelectorAll("#ejercicios .ejercicio")].find((li) => li.querySelector(".ej-nombre").textContent === "Sentadilla");
    const f = t().querySelector(".ej-registro");
    for (const [k, v] of [["series", 5], ["reps", 5], ["peso", 100]]) f.elements[k].value = v;
    f.requestSubmit();
    await $.esperar(() => t().classList.contains("superado"), 5000, "objetivo superado");
    const antes = t().querySelector(".ej-cifras").textContent;
    t().querySelector(".ej-subir").click();
    await $.esperar(() => t().querySelector(".ej-cifras").textContent.includes("2625"), 5000, "objetivo 2625");
    return antes + " → " + t().querySelector(".ej-cifras").textContent;`);
  await captura("gimnasio");
  return r;
});

await paso("Gimnasio v0.2: RIR, PR en ámbar, descanso e historial", async () => {
  const r = await js(`
    const t = () => [...document.querySelectorAll("#ejercicios .ejercicio")].find((li) => li.querySelector(".ej-nombre").textContent === "Sentadilla");
    $.q("#descanso-seg").value = "60";
    const f = t().querySelector(".ej-registro");
    f.elements.peso.value = 110; f.elements.tipo.value = "rir"; f.elements.esfuerzo.value = 1;
    f.requestSubmit();
    await $.esperar(() => !t().querySelector(".pr").hidden, 5000, "PR");
    if (!$.visible("#descanso")) throw new Error("no arrancó el descanso");
    t().querySelector(".ej-toggle").click();
    await $.esperar(() => t().querySelector(".ej-historial li")?.textContent.includes("RIR 1"), 3000, "historial con RIR");
    $.clic("#descanso-saltar");
    return t().querySelector(".ej-prs").textContent;`);
  await captura("gimnasio-pr");
  return r;
});

await paso("Gimnasio: COACH responde con la bitácora", async () => js(`
  $.escribir("#coach-pregunta", ""); $.enviar("#coach-form");
  const t = await $.esperar(() => !$.q("#coach-respuesta").classList.contains("pensando") && $.texto("#coach-respuesta"), 180000, "respuesta coach");
  if (/Ollama no responde/.test(t)) throw new Error(t);
  return t.replace(/\\s+/g, " ").slice(0, 70) + "…";`));

await paso("Anotador: crear página y escribir por bloques (teclado real)", async () => {
  await js(`
    $.ir("#estudio"); await $.esperar(() => $.visible("#vista-estudio"));
    $.escribir("#nueva-pagina-ruta", "Plan E2E"); $.enviar("#nueva-pagina");
    await $.esperar(() => $.texto("#pagina-titulo") === "Plan E2E" && $.q("#bloques .texto")?.isContentEditable, 8000, "página nueva");
    $.q("#bloques .texto").focus();`);
  await teclear("# Objetivos");
  await tecla("Enter");
  await teclear("[] Repasar Rust");
  await tecla("Enter");
  await teclear("Terminar el anotador");
  await tecla("Enter");
  await tecla("Enter"); // lista vacía → párrafo
  await teclear("/sep");
  await tecla("Enter"); // menú «/» → Separador
  await teclear("> Ojo con el descanso");
  await new Promise((r) => setTimeout(r, 1200)); // autoguardado
  const md = await js(`return $.q("#estudio-editor").value`);
  await captura("anotador-bloques");
  const esperado = "# Objetivos\n- [ ] Repasar Rust\n- [ ] Terminar el anotador\n---\n> Ojo con el descanso";
  if (md !== esperado) throw new Error(JSON.stringify(md));
  return "título, tareas, separador y cita → Markdown correcto";
});

await paso("Anotador v0.2: plantilla + propiedades + callout/tabla/código", async () => {
  const r = await js(`
    await $.esperar(() => [...$.q("#plantilla").options].some((o) => o.value === "Resumen de Clase"), 8000, "plantillas de base");
    $.q("#plantilla").value = "Resumen de Clase";
    $.escribir("#nueva-pagina-ruta", "Clase E2E"); $.enviar("#nueva-pagina");
    await $.esperar(() => $.texto("#pagina-titulo") === "Clase E2E", 8000, "página desde plantilla");
    if ($.q('input[data-clave="estado"]').value !== "pendiente") throw new Error("propiedades no cargadas");
    const m = $.q('input[data-clave="materia"]'); m.value = "Física"; m.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 1200));
    const md = $.q("#estudio-editor").value;
    if (!md.startsWith("---\\nmateria: Física\\nestado: pendiente\\n")) throw new Error(JSON.stringify(md.slice(0, 80)));
    if (!$.q('#bloques .bloque[data-tipo="callout"][data-variante="WARN"]')) throw new Error("falta el callout de la plantilla");
    $.q("#plantilla").value = "";
    return "plantilla instanciada y propiedad sincronizada al YAML";`);
  await captura("anotador-plantilla");
  return r;
});

await paso("Anotador: marcar tarea y persistir cifrado", async () => js(`
  $.clic('[data-ruta="Anotador/Plan E2E"].pagina-enlace');
  await $.esperar(() => $.texto("#pagina-titulo") === "Plan E2E" && $.q("#bloques .casilla"), 8000, "página Plan E2E");
  $.q("#bloques .casilla").click();
  await new Promise((r) => setTimeout(r, 1200));
  $.clic('[data-ruta="${NOTA}"].pagina-enlace');
  await $.esperar(() => $.texto("#pagina-titulo") === "Geografia", 8000, "otra página");
  $.clic('[data-ruta="Anotador/Plan E2E"].pagina-enlace');
  await $.esperar(() => $.q("#estudio-editor").value.includes("- [x] Repasar Rust"), 8000, "tarea marcada releída");
  if (!$.q('#bloques .bloque[data-tipo="tarea"]').classList.contains("hecho")) throw new Error("no se ve tachada");
  return "tarea marcada y releída desde disco";`));

await paso("Anotador: «+» añade un bloque y abre el menú; eliminar página con aviso", async () => js(`
  $.clic('[data-ruta="Anotador/Plan E2E"].pagina-enlace');
  await $.esperar(() => $.texto("#pagina-titulo") === "Plan E2E" && $.q("#bloques .texto")?.isContentEditable, 8000, "Plan E2E");
  const antes = document.querySelectorAll("#bloques > .bloque").length;
  $.q("#bloques > .bloque").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await $.esperar(() => $.visible("#bloques .bloque-mas"), 2000, "botón +");
  $.clic("#bloques .bloque-mas");
  await $.esperar(() => $.visible("#bloques .menu-bloques"), 2000, "menú de bloques");
  if (document.querySelectorAll("#bloques > .bloque").length !== antes + 1) throw new Error("no añadió el bloque");
  $.q("#bloques .menu-bloques .opcion").click(); // elige el primer tipo
  $.escribir("#nueva-pagina-ruta", "Borrar E2E"); $.enviar("#nueva-pagina");
  await $.esperar(() => $.texto("#pagina-titulo") === "Borrar E2E" && $.visible("#eliminar-pagina"), 8000, "página a borrar");
  $.clic("#eliminar-pagina");
  await $.esperar(() => document.querySelector("dialog.dialogo[open]"), 3000, "aviso");
  document.querySelector("dialog.dialogo[open] .boton-critico").click();
  await $.esperar(() => $.texto("#pagina-titulo") === "Sin página" && !document.querySelector('[data-ruta="Anotador/Borrar E2E"]'), 8000, "página eliminada");
  return "bloque añadido con +; página eliminada";`));

await paso("Anotador: resaltar con la burbuja, vista formateada, Ctrl+A dos veces y clic derecho", async () => {
  await js(`
    $.clic('[data-ruta="Anotador/Plan E2E"].pagina-enlace');
    await $.esperar(() => $.texto("#pagina-titulo") === "Plan E2E" && $.q("#bloques .texto")?.isContentEditable, 8000, "Plan E2E");
    const t = $.q("#bloques > .bloque .texto"); t.focus();
    const r = document.createRange(); r.selectNodeContents(t); getSelection().removeAllRanges(); getSelection().addRange(r);
    await $.esperar(() => $.visible(".burbuja"), 2000, "burbuja");
    $.clic('.burbuja-boton[data-marca="=="]');
    if (t.textContent !== "==Objetivos==") throw new Error(JSON.stringify(t.textContent));
    document.querySelectorAll("#bloques > .bloque .texto")[1].focus();
    await $.esperar(() => $.q("#bloques > .bloque.con-vista .texto-vista mark")?.textContent === "Objetivos", 3000, "vista formateada");`);
  for (let i = 0; i < 2; i++)
    for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
  const r = await js(`
    const todos = document.querySelectorAll("#bloques > .bloque");
    await $.esperar(() => document.querySelectorAll("#bloques > .bloque.elegido").length === todos.length, 2000, "toda la página elegida");
    $.q("#bloques").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }));
    await $.esperar(() => $.visible(".menu-ia"), 2000, "menú de IA");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await new Promise((r) => setTimeout(r, 1200));
    if (!$.q("#estudio-editor").value.startsWith("# ==Objetivos==")) throw new Error(JSON.stringify($.q("#estudio-editor").value.slice(0, 40)));
    return todos.length + " bloques elegidos; resaltado guardado";`);
  await captura("anotador-formato");
  return r;
});

await paso("Pomodoro: INICIAR lo vuelve compacto y CANCELAR lo restaura", async () => {
  const r = await js(`
    $.clic('[data-ruta="${NOTA}"].pagina-enlace');
    await $.esperar(() => $.texto("#pagina-titulo") === "Geografia", 8000, "página de estudio");
    const grande = $.q(".estudio-reloj").getBoundingClientRect().height;
    $.escribir("#minutos", "1"); $.clic("#iniciar");
    await $.esperar(() => $.q("#vista-estudio").classList.contains("activo"), 3000, "bloque en curso");
    await new Promise((r) => setTimeout(r, 300));
    const chico = $.q(".estudio-reloj").getBoundingClientRect().height;
    if (!(chico < grande / 3)) throw new Error("no se encogió: " + grande + " → " + chico);
    $.clic("#cancelar");
    await $.esperar(() => $.visible("#iniciar") && !$.q("#vista-estudio").classList.contains("activo"), 3000, "cancelado");
    return Math.round(grande) + " px → " + Math.round(chico) + " px";`);
  return r;
});

await paso("Pomodoro: al terminar parpadea, registra la sesión y se sigue escribiendo", async () => {
  await js(`$.clic("#iniciar"); await $.esperar(() => $.visible("#cancelar"), 3000, "bloque en curso");`);
  await captura("pomodoro-compacto");
  const r = await js(`
    const m = await $.esperar(() => $.texto("#estudio-msg").startsWith("Sesión registrada") && $.texto("#estudio-msg"), 75000, "registro de la sesión");
    if (!$.visible("#iniciar")) throw new Error("no volvió al reposo");
    if (!$.q("#bloques .texto").isContentEditable) throw new Error("la página quedó ineditable");
    const s = await window.__TAURI_INTERNALS__.invoke("leer_nota", { ruta: m.replace("Sesión registrada en ", "") });
    if (!s.contenido.includes("duracion_minutos: 1")) throw new Error("registro: " + s.contenido);
    return m;`);
  const [, t] = mcp(["listar_notas", {}]);
  if (textoMcp(t).error) throw new Error("MCP: " + JSON.stringify(textoMcp(t)));
  await captura("pomodoro-terminado");
  return r + " · MCP sigue leyendo";
});

await paso("Sincronización WiFi: código de 6 dígitos que cambia cada 30 s, vínculo y código falso", async () => {
  const r = await js(`
    $.clic(".ajustes-enlace");
    await $.esperar(() => $.visible("#aj-sincro"), 5000, "sección de sincronización");
    const t = $.q("#aj-sincro-servidor"); t.checked = true; t.dispatchEvent(new Event("change"));
    await $.esperar(() => $.visible("#aj-sincro-vincular") && $.texto("#aj-sincro-dir").includes(":47999"), 8000, "recepción activa");
    // Sin abrir el vínculo, la PC no acepta códigos.
    $.escribir("#aj-sincro-direccion", "127.0.0.1:47999"); $.escribir("#aj-sincro-clave", "123456"); $.enviar("#aj-sincro-form");
    await $.esperar(() => $.texto("#aj-msg").includes("no acepta vínculos"), 20000, "vínculo cerrado");
    $.clic("#aj-sincro-desvincular");
    await $.esperar(() => $.visible("#aj-sincro-form"), 5000, "formulario");
    $.clic("#aj-sincro-vincular");
    // Que queden al menos 5 s del código para no cruzar el cambio de 30 s.
    await $.esperar(() => /^\\d{3} \\d{3}$/.test($.texto("#aj-sincro-codigo")) && /Cambia en ([5-9]|[1-3]\\d) s/.test($.texto("#aj-sincro-segundos")), 35000, "código de 6 dígitos");
    const codigo = $.texto("#aj-sincro-codigo").replace(" ", "");
    const malo = String((Number(codigo) + 1) % 1000000).padStart(6, "0");
    $.escribir("#aj-sincro-clave", malo); $.enviar("#aj-sincro-form");
    await $.esperar(() => $.texto("#aj-msg").includes("incorrecto"), 20000, "código falso rechazado");
    $.clic("#aj-sincro-desvincular");
    await $.esperar(() => $.visible("#aj-sincro-form"), 5000, "formulario");
    await $.esperar(() => /Cambia en ([5-9]|[1-3]\\d) s/.test($.texto("#aj-sincro-segundos")), 35000, "margen del código");
    const vigente = $.texto("#aj-sincro-codigo").replace(" ", "");
    $.escribir("#aj-sincro-clave", vigente); $.enviar("#aj-sincro-form");
    await $.esperar(() => $.texto("#aj-msg").startsWith("Vinculado"), 20000, "vinculado con el código vigente");
    $.clic("#aj-sincro-ahora");
    await $.esperar(() => $.texto("#aj-msg").startsWith("Listo"), 20000, "sincronizar ahora");
    const estado = $.texto("#aj-sincro-estado");
    $.clic("#aj-sincro-desvincular");
    const t2 = $.q("#aj-sincro-servidor"); t2.checked = false; t2.dispatchEvent(new Event("change"));
    return "código " + vigente.slice(0, 3) + "··· · falso rechazado · " + estado.slice(0, 60);`);
  await captura("sincronizacion");
  return r;
});

await paso("Sección IA: chat que responde, sin burbuja y con iconos limpios", async () => {
  const r = await js(`
    $.ir("#ia"); await $.esperar(() => $.visible("#vista-ia"));
    if (document.querySelector(".ia-burbuja")) throw new Error("la burbuja flotante debería haberse quitado");
    if (document.querySelectorAll("#ia-chat .chat-boton svg").length !== 4) throw new Error("faltan iconos SVG en el chat");
    const entrada = $.q("#ia-chat .chat-entrada");
    entrada.value = "Respond in English, one word: what color is the sky?";
    $.q("#ia-chat .chat-form").requestSubmit();
    const t = await $.esperar(() => {
      const m = [...document.querySelectorAll("#ia-chat .chat-ia:not(.pensando)")];
      return m.length && m[m.length - 1].textContent.trim();
    }, 180000, "respuesta del chat");
    if (/Ollama no responde/.test(t)) throw new Error(t);
    return t.replace(/\\s+/g, " ").slice(0, 60);`);
  return r;
});

await paso("Bóveda: tamaño de letra, MEJORAR con IA y reemplazar la nota", async () => js(`
  $.ir("#boveda"); await $.esperar(() => $.visible("#vista-boveda"));
  $.clic('[data-ruta="E2E/Otra"]');
  await $.esperar(() => $.texto("#nota-titulo") === "E2E/Otra" && !$.q("#editor").disabled, 8000, "nota Otra");
  const e = $.q("#editor");
  const antes = parseFloat(getComputedStyle(e).fontSize);
  const t = $.q(".selector-tamano"); t.value = "1.3"; t.dispatchEvent(new Event("change"));
  if (!(parseFloat(getComputedStyle(e).fontSize) > antes * 1.2)) throw new Error("el tamaño no cambió");
  t.value = "1"; t.dispatchEvent(new Event("change"));
  $.escribir("#editor", "ola, esto es una prueva de redaccion");
  $.clic('.ia-acciones > [data-accion="mejorar"]');
  await $.esperar(() => !$.q("#ia-respuesta").classList.contains("pensando") && $.visible("#ia-aplicar-fila"), 180000, "propuesta de la IA");
  const propuesta = $.texto("#ia-respuesta");
  $.clic("#ia-aplicar");
  if (e.value.trim() !== propuesta) throw new Error("no reemplazó: " + JSON.stringify(e.value.slice(0, 60)));
  return propuesta.slice(0, 60);`));

await paso("Bóveda: importar foto/PDF (sin clave de Gemini avisa cómo activarlo)", async () => js(`
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "apunte (1).png", { type: "image/png" }));
  const i = $.q("#importar-archivo"); i.files = dt.files; i.dispatchEvent(new Event("change"));
  const t = await $.esperar(() => { const x = $.texto("#importar-estado"); return !x.startsWith("Leyendo") && x; }, 60000, "resultado de importar");
  if (!/Gemini|Listo: Importados\\/apunte \\(1\\)/.test(t)) throw new Error(t);
  return t;`));

await paso("Pizarra: dibujar, deshacer y revisar con IA", async () => {
  const r = await js(`
    $.ir("#estudio"); await $.esperar(() => $.visible("#vista-estudio"));
    $.clic("#pizarra-boton");
    await $.esperar(() => $.visible("#pizarra-lienzo") && !$.visible(".pagina"), 3000, "pizarra abierta");
    const c = $.q("#pizarra-lienzo"); const b = c.getBoundingClientRect();
    const ev = (tipo, x, y) => c.dispatchEvent(new PointerEvent(tipo, { bubbles: true, pointerId: 1, clientX: b.left + x, clientY: b.top + y }));
    ev("pointerdown", 40, 40); for (let i = 1; i < 20; i++) ev("pointermove", 40 + i * 8, 40 + i * 3); ev("pointerup", 200, 100);
    const px = c.getContext("2d").getImageData(Math.round(80 * devicePixelRatio), Math.round(55 * devicePixelRatio), 1, 1).data;
    if (px[0] < 150) throw new Error("no se dibujó el trazo");
    $.clic('[data-accion="revisar"]');
    const t = await $.esperar(() => !$.q("#pizarra-salida").classList.contains("pensando") && $.texto("#pizarra-salida"), 120000, "respuesta");
    $.clic("#pizarra-boton");
    await $.esperar(() => $.visible(".pagina"), 3000, "volver a la página");
    return t.replace(/\\s+/g, " ").slice(0, 70);`);
  return r;
});

await paso("Calendario: valida el enlace, se conecta y aparece en Inicio; desconectar", async () => js(`
  $.ir("#ajustes"); await $.esperar(() => $.visible("#aj-calendario"));
  $.escribir("#aj-cal-url", "http://inseguro.com/a.ics"); $.enviar("#aj-cal-form");
  await $.esperar(() => $.texto("#aj-cal-estado").includes("https://"), 5000, "rechazo");
  $.escribir("#aj-cal-url", "https://127.0.0.1:9/basic.ics"); $.enviar("#aj-cal-form");
  await $.esperar(() => $.texto("#aj-cal-estado").startsWith("Conectado"), 5000, "conectado");
  $.ir(""); await $.esperar(() => $.visible("#cal-titulo") && $.texto("#cal-eventos"), 20000, "eventos en Inicio");
  const t = $.texto("#cal-eventos");
  $.ir("#ajustes"); await $.esperar(() => $.visible("#aj-cal-quitar"), 5000, "botón desconectar");
  $.clic("#aj-cal-quitar");
  await $.esperar(() => $.texto("#aj-cal-estado") === "Sin conectar.", 5000, "desconectado");
  return "Inicio: " + t.slice(0, 60);`));

await paso("Inicio: metas de estudio con contador, cronómetro y calendario", async () => {
  const r = await js(`
    $.ir(""); await $.esperar(() => $.visible("#mes-dias .mes-dia.hoy"), 5000, "calendario");
    const crear = async (nombre, tipo, objetivo, unidad) => {
      $.q("#meta-nueva-panel").open = true;
      $.escribir("#meta-nombre", nombre);
      $.q("#meta-tipo").value = tipo; $.q("#meta-tipo").dispatchEvent(new Event("change"));
      $.escribir("#meta-objetivo", String(objetivo));
      if (unidad) $.escribir("#meta-unidad", unidad);
      $.enviar("#meta-nueva");
      await $.esperar(() => [...document.querySelectorAll(".meta strong")].some((s) => s.textContent === nombre), 5000, "meta " + nombre);
    };
    await crear("Leer Cálculo", "contador", 300, "páginas");
    const meta = () => [...document.querySelectorAll(".meta")].find((m) => m.querySelector("strong").textContent === "Leer Cálculo");
    meta().querySelector(".meta-cuanto").value = "25";
    meta().querySelector('[aria-label="Sumar páginas"]').click();
    await $.esperar(() => meta().querySelector(".meta-cifra").textContent.startsWith("25 / 300 páginas"), 5000, "contador");
    if (!$.q("#mes-dias .mes-dia.hoy").classList.contains("con-avance")) throw new Error("el día no marca avance");
    await crear("Horas de física", "tiempo", 10);
    const crono = () => [...document.querySelectorAll(".meta")].find((m) => m.querySelector("strong").textContent === "Horas de física");
    crono().querySelector('[aria-pressed="false"]').click();
    await $.esperar(() => crono().querySelector('[aria-pressed="true"]'), 5000, "cronómetro en marcha");
    await $.esperar(() => crono().querySelector(".meta-crono").textContent >= "00:00:02", 5000, "cronómetro avanza");
    crono().querySelector('[aria-pressed="true"]').click();
    await $.esperar(() => crono().querySelector('[aria-pressed="false"]'), 5000, "cronómetro detenido");
    crono().querySelector(".carpeta-borrar").click();
    await $.esperar(() => document.querySelector("dialog.dialogo[open]"), 3000, "aviso");
    document.querySelector("dialog.dialogo[open] .boton-critico").click();
    await $.esperar(() => !crono(), 5000, "meta eliminada");
    return meta().querySelector(".meta-cifra").textContent;`);
  await captura("inicio-metas");
  return r;
});

await paso("Dashboard refleja la actividad", async () => {
  const r = await js(`
    $.ir(""); await $.esperar(() => $.texto("#m-sesiones") === "1" && $.texto("#racha-actual") !== "0", 8000, "resumen actualizado");
    return ["racha " + $.texto("#racha-actual"), $.texto("#m-sesiones") + " sesión", $.texto("#m-gim"), $.texto("#m-notas")].join(" · ");`);
  await captura("dashboard-final");
  return r;
});

await paso("Plantillas eliminadas no reaparecen", async () => js(`
  $.ir("#boveda"); await $.esperar(() => $.visible("#vista-boveda"));
  window.confirm = () => true;
  const sum = [...document.querySelectorAll("#arbol summary")].find((s) => s.querySelector("span")?.textContent === "_plantillas");
  sum.querySelector(".carpeta-borrar").click();
  await $.esperar(() => document.querySelector("dialog.dialogo[open]"), 3000, "aviso");
  document.querySelector("dialog.dialogo[open] .boton-critico").click();
  await $.esperar(() => ![...document.querySelectorAll("#arbol .nota")].some((b) => b.dataset.ruta.startsWith("_plantillas/")), 8000, "eliminadas");
  $.ir("#estudio"); await $.esperar(() => $.visible("#vista-estudio"));
  await new Promise((r) => setTimeout(r, 1500));
  $.ir("#boveda"); await new Promise((r) => setTimeout(r, 1500));
  if ([...document.querySelectorAll("#arbol .nota")].some((b) => b.dataset.ruta.startsWith("_plantillas/"))) throw new Error("volvieron a aparecer");
  return "siguen eliminadas";`));

await paso("Ctrl+A no selecciona toda la app, solo el texto que editas", async () => {
  const ctrlA = async () => { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 }); };
  await js(`$.ir("#boveda"); await $.esperar(() => $.visible("#vista-boveda")); document.activeElement?.blur(); getSelection().removeAllRanges();`);
  await ctrlA();
  const fuera = await js(`return getSelection().toString().length`);
  if (fuera) throw new Error("seleccionó la app: " + fuera + " caracteres");
  await js(`$.clic('[data-ruta="${NOTA}"]'); await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !$.q("#editor").disabled, 8000, "nota"); $.q("#editor").focus();`);
  await ctrlA();
  const r = await js(`const e = $.q("#editor"); return e.selectionStart === 0 && e.selectionEnd === e.value.length && e.value.length > 0;`);
  if (!r) throw new Error("no seleccionó el texto de la nota");
  return "fuera de un campo: nada; en la nota: toda la nota";
});

await paso("Anotador: con el ratón real, el «+» aparece y se puede alcanzar", async () => {
  const pos = await js(`
    $.ir("#estudio"); await $.esperar(() => $.visible("#vista-estudio"));
    $.clic('[data-ruta="Anotador/Plan E2E"].pagina-enlace');
    await $.esperar(() => $.texto("#pagina-titulo") === "Plan E2E" && $.q("#bloques .texto")?.isContentEditable, 8000, "Plan E2E");
    const b = $.q("#bloques > .bloque").getBoundingClientRect();
    return { x: b.left + 40, y: b.top + 14 };`);
  const mover = (x, y) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await mover(pos.x, pos.y);
  for (let x = pos.x; x >= pos.x - 62; x -= 6) await mover(x, pos.y); // camino hasta el «+», pasando por el borde
  const r = await js(`
    await new Promise((r) => setTimeout(r, 200));
    if (!$.visible("#bloques .bloque-mas")) throw new Error("el + desapareció antes de alcanzarlo");
    return document.elementFromPoint(${pos.x - 62}, ${pos.y})?.className;`);
  if (r !== "bloque-mas") throw new Error("bajo el ratón hay: " + r);
  return "el + sigue visible bajo el ratón";
});

await paso("Inicio: hábitos del mes (marcar y persistir) y panel enlazado con nota", async () => {
  const r = await js(`
    $.ir(""); await $.esperar(() => $.visible("#habitos-tabla"));
    $.escribir("#habito-nombre", "Leer"); $.enviar("#habito-nuevo");
    const hoy = new Date().getDate();
    const casilla = () => document.querySelector('#habitos-tabla input[aria-label="Leer · día ' + hoy + '"]');
    await $.esperar(casilla, 5000, "fila del hábito");
    casilla().click();
    await $.esperar(() => casilla().checked && $.texto("#habitos-tabla .habito-total").startsWith("1/"), 5000, "día marcado");
    $.ir("#boveda"); await $.esperar(() => $.visible("#vista-boveda"));
    $.ir(""); await $.esperar(() => casilla()?.checked, 5000, "sigue marcado al volver");
    $.q("#fuente-nueva-panel").open = true;
    $.escribir("#fuente-nombre", "Noticias"); $.q("#fuente-tipo").value = "noticias"; $.escribir("#fuente-valor", "http://inseguro.example/rss"); $.enviar("#fuente-nueva");
    await $.esperar(() => $.texto("#fuentes-msg").includes("https://"), 5000, "http rechazado");
    $.escribir("#fuente-nombre", "Bitcoin"); $.q("#fuente-tipo").value = "cripto"; $.escribir("#fuente-valor", "bitcoin"); $.escribir("#fuente-nota", "Finanzas/Bitcoin"); $.enviar("#fuente-nueva");
    const t = await $.esperar(() => {
      const v = document.querySelector("#fuentes-lista .fuente-valor");
      return v && v.textContent !== "Actualizando…" && v.textContent + " · " + $.texto("#fuentes-lista .fuente-estado");
    }, 25000, "valor de Bitcoin (o sin conexión)");
    $.q("#fuentes-lista").scrollIntoView({ block: "start" });
    return "hábito marcado y guardado · " + t;`);
  await captura("inicio-panel");
  await js(`$.clic("#fuentes-lista .fuente .boton");
    await $.esperar(() => $.texto("#nota-titulo") === "Finanzas/Bitcoin", 8000, "nota enlazada abierta");`);
  return r;
});

await paso("Bóveda: red de ideas a mano (clic derecho, conectar arrastrando, etiqueta y abrir nota)", async () => {
  const base = await js(`
    $.clic("#redes-abrir"); await $.esperar(() => $.visible("#red-lienzo"), 3000, "lienzo");
    $.clic("#red-nueva"); await $.esperar(() => $.visible(".red-flotante"), 3000, "nombre");
    $.q(".red-flotante input").value = "Geografía"; $.q(".red-flotante").requestSubmit();
    await $.esperar(() => $.q("#red-sel").value === "Geografía", 5000, "red creada");
    const r = $.q("#red-lienzo").getBoundingClientRect(); return { x: r.left, y: r.top };`);
  const raton = (type, x, y, extra = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });
  const derecho = async (x, y) => { await raton("mousePressed", x, y, { button: "right" }); await raton("mouseReleased", x, y, { button: "right" }); };
  const [A, B] = [{ x: base.x + 160, y: base.y + 150 }, { x: base.x + 440, y: base.y + 260 }];
  await derecho(A.x, A.y);
  await js(`[...document.querySelectorAll(".menu-ia .opcion")].find((b) => b.textContent === "Nuevo nodo").click();
    await $.esperar(() => $.visible(".red-flotante")); $.q(".red-flotante input").value = "Francia"; $.q(".red-flotante").requestSubmit();
    await $.esperar(() => document.querySelectorAll(".red-nodo").length === 1, 3000, "nodo de texto");`);
  await derecho(B.x, B.y);
  await js(`[...document.querySelectorAll(".menu-ia .opcion")].find((b) => b.textContent === "Vincular una nota…").click();
    await $.esperar(() => $.visible(".red-flotante")); $.q(".red-flotante input").value = "${NOTA}"; $.q(".red-flotante").requestSubmit();
    await $.esperar(() => document.querySelectorAll(".red-nodo").length === 2, 3000, "nodo con nota");
    await new Promise((r) => requestAnimationFrame(r));`);
  // Mayús + arrastrar de un nodo a otro: conexión.
  await raton("mousePressed", A.x, A.y, { modifiers: 8 });
  for (let i = 1; i <= 8; i++) await raton("mouseMoved", A.x + ((B.x - A.x) * i) / 8, A.y + ((B.y - A.y) * i) / 8, { modifiers: 8 });
  await raton("mouseReleased", B.x, B.y, { modifiers: 8 });
  await js(`await $.esperar(() => document.querySelectorAll(".red-arista").length === 1, 3000, "conexión");`);
  await derecho((A.x + B.x) / 2, (A.y + B.y) / 2);
  await js(`[...document.querySelectorAll(".menu-ia .opcion")].find((b) => b.textContent === "Etiquetar conexión").click();
    await $.esperar(() => $.visible(".red-flotante")); $.q(".red-flotante input").value = "capital de"; $.q(".red-flotante").requestSubmit();
    await $.esperar(() => $.texto(".red-etiqueta") === "capital de", 3000, "etiqueta");`);
  await captura("bóveda-red");
  return js(`
    await $.esperar(() => $.texto("#red-msg") === "Guardada y cifrada", 5000, "guardado");
    const [red] = await window.__TAURI_INTERNALS__.invoke("redes_listar");
    if (red.nodos.length !== 2 || red.aristas[0]?.etiqueta !== "capital de" || red.nodos[1].nota !== "${NOTA}") throw new Error(JSON.stringify(red));
    document.querySelector(".red-nodo.con-nota").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !$.visible("#redes"), 5000, "nota abierta desde la red");
    return "2 nodos · conexión «capital de» · guardada cifrada · doble clic abre la nota";`);
});

await paso("Bóveda: hoja de cálculo con fórmulas, guardada como tabla Markdown", async () => js(`
  $.escribir("#nueva-ruta", "Gastos"); $.escribir("#nueva-carpeta", "E2E"); $.q("#nueva-tipo").value = "hoja"; $.enviar("#nueva-nota");
  await $.esperar(() => $.texto("#nota-titulo") === "E2E/Gastos" && $.visible("#hoja-grid"), 8000, "hoja abierta");
  if (!$.q("#modo").disabled) throw new Error("LEER debería estar desactivado en una hoja");
  const celda = (r) => $.q('#hoja-tabla input[aria-label="' + r + '"]');
  for (const [r, v] of [["A1", "10"], ["A2", "32.5"], ["A3", "=SUMA(A1:A2)"], ["B1", "=A3/0"]]) {
    const c = celda(r); c.focus(); c.value = v; c.dispatchEvent(new Event("input")); c.blur();
  }
  await $.esperar(() => /^42[.,]5$/.test(celda("A3").value) && celda("B1").value === "#DIV/0", 3000, "fórmulas calculadas");
  $.clic("#doc-fila");
  await $.esperar(() => document.querySelector('#hoja-tabla input[aria-label="A6"]'), 3000, "fila nueva");
  const contenido = await $.esperar(async () => {
    const n = await window.__TAURI_INTERNALS__.invoke("leer_nota", { ruta: "E2E/Gastos" });
    return n.contenido.includes("| =SUMA(A1:A2) |") && n.contenido;
  }, 5000, "guardado cifrado");
  if (!contenido.startsWith("---\\ntipo: hoja\\n---\\n| A | B | C | D |")) throw new Error(contenido.slice(0, 80));
  return "A3 = " + celda("A3").value + " · B1 = #DIV/0 · 6 filas guardadas";`));

await paso("Bóveda: presentación con diapositivas y modo PRESENTAR", async () => {
  const r = await js(`
    $.escribir("#nueva-ruta", "Clase"); $.escribir("#nueva-carpeta", "E2E"); $.q("#nueva-tipo").value = "presentacion"; $.enviar("#nueva-nota");
    await $.esperar(() => $.texto("#nota-titulo") === "E2E/Clase" && $.visible("#doc-presentar"), 8000, "presentación abierta");
    $.clic("#doc-diapositiva");
    $.clic("#doc-presentar");
    await $.esperar(() => $.visible("#pres-diapo") && $.texto("#pres-num") === "1 / 3", 3000, "primera diapositiva");
    const titulo = $.texto("#pres-diapo h1");
    const tecla = (key) => $.q("#presentacion").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    tecla("ArrowRight"); tecla("ArrowRight"); tecla("ArrowRight");
    await $.esperar(() => $.texto("#pres-num") === "3 / 3" && $.texto("#pres-diapo h2") === "Nueva diapositiva", 3000, "última diapositiva");
    return titulo + " → 3 / 3";`);
  await captura("presentacion");
  await js(`$.q("#presentacion").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await $.esperar(() => !$.visible("#presentacion"), 3000, "salir con Esc");`);
  return r;
});

await paso("Bóveda: [[nota#sección]] lleva al título", async () => js(`
  const e = $.q("#editor");
  $.clic('[data-ruta="E2E/Gastos"]'); await $.esperar(() => $.texto("#nota-titulo") === "E2E/Gastos");
  $.clic('[data-ruta="${NOTA}"]'); await $.esperar(() => $.texto("#nota-titulo") === "${NOTA}" && !e.disabled, 8000, "nota");
  const antes = e.value;
  e.value = antes + "\\n\\n## Parte dos\\n\\nVer [[${NOTA}#Parte dos]]\\n"; e.dispatchEvent(new Event("input"));
  $.clic("#modo");
  const a = await $.esperar(() => document.querySelector('#lectura a[data-seccion="Parte dos"]'), 3000, "enlace con sección");
  if (a.textContent !== "${NOTA} › Parte dos") throw new Error(a.textContent);
  a.click();
  const h = await $.esperar(() => [...document.querySelectorAll("#lectura h2")].find((x) => x.textContent === "Parte dos"), 5000, "título de la sección");
  const arriba = Math.round(h.getBoundingClientRect().top - $.q("#lectura").closest(".hoja").getBoundingClientRect().top);
  $.clic("#modo");
  e.value = antes; e.dispatchEvent(new Event("input")); // deja la nota como estaba
  return "enlace «" + a.textContent + "» · título a " + arriba + " px del borde";`));

await paso("Sin errores en la consola", async () => {
  if (erroresConsola.length) throw new Error(erroresConsola.slice(0, 3).join(" | "));
  return "0 errores";
});

const fallos = resultados.filter((r) => !r.ok).length;
console.log(`\n${resultados.length - fallos}/${resultados.length} pasos OK · capturas en ${salida}`);
writeFileSync(join(salida, "resultado.json"), JSON.stringify(resultados, null, 2));
ws.close();
process.exit(fallos ? 1 : 0);
