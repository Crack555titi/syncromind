// Actualización automática (escritorio): al abrir, busca en syncromind-releases una versión más nueva,
// la descarga (firmada: Tauri verifica la firma con la clave pública de tauri.conf.json), la instala y reinicia.
// Sin conexión o en el móvil (sin plugin) no hace nada.
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

const banner = document.getElementById("actualizacion")!;
const texto = document.getElementById("actualizacion-texto")!;
const barra = document.getElementById("actualizacion-relleno")!;

export async function buscarActualizacion() {
  // En desarrollo (`tauri dev`, E2E) nunca: instalaría el release encima de la app real.
  if (import.meta.env.DEV) return;
  let update;
  try {
    update = await check();
  } catch {
    return; // sin red, sin plugin (móvil) o servidor caído: se reintenta en el próximo arranque
  }
  if (!update) return;
  banner.hidden = false;
  texto.textContent = `Actualizando SyncroMind a la versión ${update.version}…`;
  let total = 0;
  let bajado = 0;
  try {
    await update.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      if (ev.event === "Progress") bajado += ev.data.chunkLength;
      if (total) barra.style.width = `${Math.min(100, (bajado / total) * 100)}%`;
      if (ev.event === "Finished") texto.textContent = "Instalando y reiniciando…";
    });
    await relaunch();
  } catch (e) {
    texto.textContent = `No se pudo actualizar: ${e}`;
    setTimeout(() => (banner.hidden = true), 8000);
  }
}
