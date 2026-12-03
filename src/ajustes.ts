// Ajustes de IA: modelo de Ollama, clave BYOK de Gemini (al llavero del sistema) y respaldo opcional.
import { invoke } from "@tauri-apps/api/core";

interface Config { modelo_ollama: string; modelo_gemini: string; respaldo_gemini: boolean }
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
const msg = $("aj-msg");

const mostrar = (t: unknown) => (msg.textContent = t ? String(t) : "");

function pintar(e: Estado) {
  // En el móvil no hay Ollama: solo Gemini con la clave del usuario.
  $("aj-ollama").hidden = e.movil;
  $("aj-respaldo-fila").hidden = e.movil;
  $("aj-movil").hidden = !e.movil;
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
}

async function guardarConfig() {
  const config: Config = {
    modelo_ollama: modeloOllama.value.trim(),
    modelo_gemini: modeloGemini.value.trim(),
    respaldo_gemini: respaldo.checked,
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

export async function montarAjustes() {
  try {
    pintar(await invoke<Estado>("ia_estado"));
  } catch (e) {
    mostrar(e);
  }
}
