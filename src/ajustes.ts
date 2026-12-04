// Ajustes de IA: modelo de Ollama, clave BYOK de Gemini (al llavero del sistema) y respaldo opcional.
import { invoke } from "@tauri-apps/api/core";
import { sincronizar, type EstadoSincro } from "./sincro";

interface Config { modelo_ollama: string; modelo_gemini: string; respaldo_gemini: boolean; preferir_gemini: boolean; mcp_activo: boolean; mcp_excluir: string[] }
interface Estado extends Config { clave_gemini: boolean; ollama_ok: boolean; modelos: string[]; movil: boolean }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ollamaEstado = $("aj-ollama-estado");
const modeloOllama = $<HTMLInputElement>("aj-modelo-ollama");
const modelos = $("aj-modelos");
const claveEstado = $("aj-clave-estado");
const claveForm = $<HTMLFormElement>("aj-clave-form");
const clave = $<HTMLInputElement>("aj-clave");
const borrar = $<HTMLButtonElement>("aj-borrar");
const modeloGemini = $<HTMLInputElement>("aj-modelo-gemini");
const respaldo = $<HTMLInputElement>("aj-respaldo");
const preferir = $<HTMLInputElement>("aj-preferir");
const msg = $("aj-msg");
const mcp = $<HTMLInputElement>("aj-mcp");
const mcpExcluir = $<HTMLInputElement>("aj-mcp-excluir");
const mcpConfig = $("aj-mcp-config");

const mostrar = (t: unknown) => (msg.textContent = t ? String(t) : "");

function pintar(e: Estado) {
  // En el móvil no hay Ollama: solo Gemini con la clave del usuario.
  $("aj-ollama").hidden = e.movil;
  $("aj-respaldo-fila").hidden = e.movil;
  $("aj-movil").hidden = !e.movil;
  $("aj-mcp-bloque").hidden = e.movil; // el servidor MCP es de escritorio
  mcp.checked = e.mcp_activo;
  mcpExcluir.value = e.mcp_excluir.join(", ");
  ollamaEstado.textContent = e.ollama_ok
    ? `Conectado · ${e.modelos.length} modelo(s) instalado(s)`
    : "No responde en 127.0.0.1:11434. Abre Ollama para usar la IA local.";
  ollamaEstado.classList.toggle("ok", e.ollama_ok);
  modelos.replaceChildren(...e.modelos.map((m) => new Option(m, m)));
  modeloOllama.value = e.modelo_ollama;
  modeloGemini.value = e.modelo_gemini;
  claveEstado.textContent = e.clave_gemini ? "Clave guardada en el llavero del sistema." : "Sin clave guardada.";
  borrar.hidden = !e.clave_gemini;
  respaldo.disabled = !e.clave_gemini;
  respaldo.checked = e.clave_gemini && e.respaldo_gemini;
  preferir.disabled = !e.clave_gemini;
  preferir.checked = e.preferir_gemini;
  $("aj-preferir-fila").hidden = e.movil; // en el móvil siempre es Gemini
}

async function guardarConfig() {
  const config: Config = {
    modelo_ollama: modeloOllama.value.trim(),
    modelo_gemini: modeloGemini.value.trim(),
    respaldo_gemini: respaldo.checked,
    preferir_gemini: preferir.checked,
    mcp_activo: mcp.checked,
    mcp_excluir: mcpExcluir.value.split(",").map((c) => c.trim().replace(/\/+$/, "")).filter(Boolean),
  };
  try {
    await invoke("ia_configurar", { config });
    mostrar("Ajustes guardados.");
  } catch (e) {
    mostrar(e);
  }
}

claveForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await invoke("ia_guardar_clave", { clave: clave.value });
    clave.value = ""; // no se conserva en la interfaz
    mostrar("Clave guardada en el llavero del sistema.");
    await montarAjustes();
  } catch (e) {
    mostrar(e);
  }
});

borrar.addEventListener("click", async () => {
  try {
    await invoke("ia_borrar_clave");
    respaldo.checked = false;
    await guardarConfig();
    await montarAjustes();
    mostrar("Clave borrada.");
  } catch (e) {
    mostrar(e);
  }
});

$("aj-guardar").addEventListener("click", guardarConfig);

$("aj-mcp-copiar").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(mcpConfig.textContent ?? "");
    mostrar("Configuración copiada. Pégala en tu cliente MCP y reinícialo.");
  } catch {
    mostrar("No se pudo copiar: selecciona el texto y cópialo a mano.");
  }
});

async function pintarConfigMcp() {
  try {
    const exe = await invoke<string>("mcp_comando");
    mcpConfig.textContent = JSON.stringify({ mcpServers: { syncromind: { command: exe, args: ["--mcp"] } } }, null, 2);
  } catch {
    mcpConfig.textContent = "";
  }
}

// ---- Sincronización por WiFi ----
const relativo = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
function hace(ms: number) {
  const min = Math.round((ms - Date.now()) / 60000);
  return Math.abs(min) < 60 ? relativo.format(min, "minute") : relativo.format(Math.round(min / 60), "hour");
}

let refrescoCodigo: number | undefined;

async function pintarSincro() {
  try {
    const e = await invoke<EstadoSincro>("sincro_estado");
    $("aj-sincro-pc").hidden = e.movil; // el celular solo se vincula; recibe la PC
    $<HTMLInputElement>("aj-sincro-servidor").checked = e.servidor;
    $("aj-sincro-datos").hidden = !e.servidor;
    $("aj-sincro-dir").textContent = e.escuchando ? e.direccion ?? "(sin red)" : "no se pudo abrir el puerto";
    // Código de 6 dígitos: solo mientras el vínculo está abierto; cambia cada 30 s.
    $("aj-sincro-codigo-caja").hidden = !e.codigo;
    $("aj-sincro-vincular").hidden = !!e.codigo;
    $("aj-sincro-codigo").textContent = e.codigo ? `${e.codigo.slice(0, 3)} ${e.codigo.slice(3)}` : "";
    $("aj-sincro-cuenta").style.width = `${(e.segundos / 30) * 100}%`;
    $("aj-sincro-segundos").textContent = e.codigo ? `Cambia en ${e.segundos} s` : "";
    clearTimeout(refrescoCodigo);
    if (e.codigo && !$("vista-ajustes").hidden) refrescoCodigo = window.setTimeout(pintarSincro, 1000);
    $("aj-sincro-form").hidden = !!e.par;
    $("aj-sincro-vinculado").hidden = !e.par;
    $("aj-sincro-estado").textContent = e.par
      ? `Vinculado con ${e.par} · ${e.ultima ? `última sincronización ${hace(e.ultima)}` : "todavía sin sincronizar"}${e.error ? ` · ${e.error}` : ""}`
      : "";
  } catch (err) {
    mostrar(err);
  }
}

$<HTMLInputElement>("aj-sincro-servidor").addEventListener("change", async (ev) => {
  try {
    await invoke("sincro_servidor", { activar: (ev.target as HTMLInputElement).checked });
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});
$("aj-sincro-vincular").addEventListener("click", async () => {
  try {
    await invoke("sincro_abrir_vinculo");
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});
$("aj-sincro-nuevo").addEventListener("click", async () => {
  if (!confirm("¿Desvincular todos los dispositivos? Tendrán que volver a vincularse con un código nuevo.")) return;
  try {
    await invoke("sincro_nuevo_codigo");
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});
$<HTMLFormElement>("aj-sincro-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  mostrar("Vinculando y sincronizando…");
  try {
    const r = await invoke<{ recibidas: string[]; enviadas: number }>("sincro_vincular", {
      direccion: $<HTMLInputElement>("aj-sincro-direccion").value,
      codigo: $<HTMLInputElement>("aj-sincro-clave").value,
    });
    $<HTMLInputElement>("aj-sincro-clave").value = "";
    if (r.recibidas.length || r.enviadas) window.dispatchEvent(new CustomEvent("syncromind:sincronizado", { detail: r }));
    mostrar(`Vinculado. Recibidas ${r.recibidas.length} nota(s), enviadas ${r.enviadas}.`);
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});
$("aj-sincro-ahora").addEventListener("click", async () => {
  mostrar("Sincronizando…");
  try {
    const r = await sincronizar();
    mostrar(`Listo: recibidas ${r.recibidas.length} nota(s), enviadas ${r.enviadas}.`);
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});
$("aj-sincro-desvincular").addEventListener("click", async () => {
  if (!confirm("¿Desvincular este dispositivo? Las notas se quedan; solo deja de sincronizar.")) return;
  try {
    await invoke("sincro_desvincular");
  } catch (e) {
    mostrar(e);
  }
  pintarSincro();
});

// ---- Google Calendar (enlace iCal secreto, solo lectura) ----
const calEstado = $("aj-cal-estado");
const calUrl = $<HTMLInputElement>("aj-cal-url");
const calQuitar = $<HTMLButtonElement>("aj-cal-quitar");

async function pintarCalendario() {
  try {
    const si = await invoke<boolean>("calendario_conectado");
    calEstado.textContent = si ? "Conectado ✓" : "Sin conectar.";
    calEstado.classList.toggle("ok", si);
    calQuitar.hidden = !si;
  } catch (e) {
    calEstado.textContent = String(e);
  }
}
$("aj-cal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await invoke("calendario_guardar", { url: calUrl.value });
    calUrl.value = "";
    await pintarCalendario();
    calEstado.textContent = "Conectado ✓ · Mira tus próximos eventos en Inicio.";
  } catch (err) {
    calEstado.textContent = String(err);
  }
});
calQuitar.addEventListener("click", async () => {
  await invoke("calendario_guardar", { url: "" }).catch(() => {});
  pintarCalendario();
});

export async function montarAjustes() {
  pintarSincro();
  pintarCalendario();
  pintarConfigMcp();
  try {
    pintar(await invoke<Estado>("ia_estado"));
  } catch (e) {
    mostrar(e);
  }
}
