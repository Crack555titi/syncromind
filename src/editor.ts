// Editor de nota con autoguardado cifrado (Rust). Compartido por Bóveda y Estudio.
// El contenido solo se maneja como texto (value), nunca como HTML: sin superficie XSS.
import { invoke } from "@tauri-apps/api/core";

export interface Nota { contenido: string; sha256: string }

export function crearEditor(el: HTMLTextAreaElement, on: { guardado(sha: string): void; error(e: unknown): void }) {
  let actual: string | null = null;
  let sucio = false;
  let temporizador: number | undefined;
  // Los guardados se encadenan: abrir otra nota espera al guardado en curso (p. ej. el del blur).
  let cola: Promise<void> = Promise.resolve();

  // shortcut: autoguardado tras 600 ms; cerrar la ventana justo tras teclear puede perder lo último. Guardar en onCloseRequested si molesta.
  async function guardarAhora() {
    clearTimeout(temporizador);
    if (!actual || !sucio) return;
    sucio = false;
    try {
      on.guardado(await invoke<string>("guardar_nota", { ruta: actual, contenido: el.value }));
    } catch (e) {
      sucio = true;
      on.error(e);
    }
  }
  const guardar = () => (cola = cola.then(guardarAhora));

  el.addEventListener("input", () => {
    sucio = true;
    clearTimeout(temporizador);
    temporizador = window.setTimeout(guardar, 600);
  });
  el.addEventListener("blur", guardar);

  return {
    get ruta() { return actual; },
    guardar,
    /** Abre `ruta`; devuelve null si no se pudo guardar la anterior o leer la nueva (el error ya se notificó). */
    async abrir(ruta: string): Promise<Nota | null> {
      await guardar();
      if (sucio) return null; // no abandonar una nota que no se pudo guardar
      actual = null;
      el.disabled = true;
      try {
        const nota = await invoke<Nota>("leer_nota", { ruta });
        el.value = nota.contenido;
        actual = ruta;
        el.disabled = false;
        return nota;
      } catch (e) {
        el.value = "";
        on.error(e);
        return null;
      }
    },
  };
}
