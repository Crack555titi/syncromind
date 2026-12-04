// Sincronización automática con la PC vinculada (por WiFi): al abrir, cada minuto y al volver a la app.
// Si llegan cambios, avisa con el evento "syncromind:sincronizado" para que las vistas se refresquen.
import { invoke } from "@tauri-apps/api/core";

export interface Resumen { recibidas: string[]; enviadas: number; borradas: string[] }
export interface EstadoSincro {
  servidor: boolean;
  escuchando: boolean;
  direccion: string | null;
  codigo: string | null;
  segundos: number;
  par: string | null;
  ultima: number | null;
  error: string | null;
  movil: boolean;
}

let enCurso: Promise<Resumen> | null = null;

/** Una sincronización a la vez; lanza el error si falla. */
export function sincronizar(): Promise<Resumen> {
  enCurso ??= invoke<Resumen>("sincro_ahora")
    .then((r) => {
      if (r.recibidas.length || r.enviadas || r.borradas.length) window.dispatchEvent(new CustomEvent("syncromind:sincronizado", { detail: r }));
      return r;
    })
    .finally(() => (enCurso = null));
  return enCurso;
}

async function siVinculado() {
  try {
    if ((await invoke<EstadoSincro>("sincro_estado")).par) await sincronizar();
  } catch {
    /* PC apagada o fuera de casa: se reintenta en el próximo ciclo; el error queda en Ajustes */
  }
}

export function iniciarSincronizacionAutomatica() {
  setTimeout(siVinculado, 3000);
  setInterval(siVinculado, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && siVinculado());
}
