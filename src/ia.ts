// Consulta a la IA (Ollama local o Gemini BYOK, resuelto en Rust) y muestra la respuesta como texto plano.
import { invoke } from "@tauri-apps/api/core";

export async function consultar(
  salida: HTMLElement,
  controles: Iterable<HTMLButtonElement>,
  cmd: string,
  args: Record<string, unknown>,
) {
  const botones = [...controles];
  botones.forEach((b) => (b.disabled = true));
  salida.hidden = false;
  salida.classList.add("pensando");
  salida.textContent = "Pensando… (la IA local puede tardar unos segundos)";
  try {
    salida.textContent = await invoke<string>(cmd, args); // textContent: nunca se interpreta como HTML
  } catch (e) {
    salida.textContent = String(e);
  } finally {
    salida.classList.remove("pensando");
    botones.forEach((b) => (b.disabled = false));
  }
}
