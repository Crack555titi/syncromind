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
    /** Hay cambios escritos que todavía no se guardaron. */
    get sucio() { return sucio; },
    guardar,
    /** Olvida la nota abierta sin guardarla (se eliminó). Tras esto, `await guardar()` espera a que acabe un guardado en curso. */
    cerrar() {
      clearTimeout(temporizador);
      sucio = false;
      actual = null;
      el.value = "";
      el.disabled = true;
    },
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

/** Posición (px, relativa al textarea) justo debajo del cursor: copia el texto en un div espejo invisible. */
function bajoElCursor(ta: HTMLTextAreaElement) {
  const cs = getComputedStyle(ta);
  const espejo = document.createElement("div");
  for (const p of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingLeft", "paddingRight", "boxSizing", "tabSize"] as const)
    espejo.style[p] = cs[p];
  Object.assign(espejo.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", width: `${ta.clientWidth}px` });
  espejo.textContent = ta.value.slice(0, ta.selectionEnd);
  const marca = document.createElement("span");
  marca.textContent = "​";
  espejo.append(marca);
  document.body.append(espejo);
  const pos = { top: marca.offsetTop - ta.scrollTop + (parseFloat(cs.lineHeight) || 20), left: Math.min(marca.offsetLeft, ta.clientWidth - 260) };
  espejo.remove();
  return pos;
}

/** Autocompletado de `[[` con los nombres de las notas, como en Obsidian (↑ ↓ Enter/Tab, Esc). */
export function autocompletarEnlaces(ta: HTMLTextAreaElement, rutas: () => string[]) {
  const menu = document.createElement("div");
  menu.className = "menu-bloques";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  ta.parentElement!.append(menu);
  let opciones: string[] = [];
  let indice = 0;

  const consulta = () => ta.value.slice(0, ta.selectionEnd).match(/\[\[([^\]\n|#]*)$/)?.[1];

  function cerrar() {
    menu.hidden = true;
    opciones = [];
  }

  function pintar() {
    const q = consulta();
    if (q === undefined) return cerrar();
    const lq = q.toLowerCase();
    opciones = rutas().filter((r) => r.toLowerCase().includes(lq)).slice(0, 8);
    if (!opciones.length) return cerrar();
    indice = Math.min(indice, opciones.length - 1);
    menu.replaceChildren(...opciones.map((r, i) => {
      const o = document.createElement("button");
      o.type = "button";
      o.className = "opcion" + (i === indice ? " activa" : "");
      o.setAttribute("role", "option");
      o.setAttribute("aria-selected", String(i === indice));
      const n = document.createElement("span");
      n.textContent = r.split("/").pop()!;
      const d = document.createElement("small");
      d.textContent = r;
      o.append(n, d);
      o.addEventListener("mousedown", (e) => e.preventDefault());
      o.addEventListener("click", () => elegir(r));
      return o;
    }));
    const { top, left } = bajoElCursor(ta);
    menu.style.top = `${ta.offsetTop + top}px`;
    menu.style.left = `${ta.offsetLeft + Math.max(0, left)}px`;
    menu.hidden = false;
  }

  function elegir(ruta: string) {
    const q = consulta() ?? "";
    const nombre = ruta.split("/").pop()!;
    // Nombre corto si no hay otra nota con el mismo nombre; si no, la ruta completa.
    const destino = rutas().filter((r) => r.split("/").pop()!.toLowerCase() === nombre.toLowerCase()).length > 1 ? ruta : nombre;
    const inicio = ta.selectionEnd - q.length;
    const tras = ta.value.slice(ta.selectionEnd).startsWith("]]") ? 2 : 0;
    ta.setRangeText(`${destino}]]`, inicio, ta.selectionEnd + tras, "end");
    ta.dispatchEvent(new Event("input")); // autoguardado
    cerrar();
  }

  ta.addEventListener("input", () => { indice = 0; pintar(); });
  ta.addEventListener("blur", cerrar);
  ta.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      indice = (indice + (e.key === "ArrowDown" ? 1 : opciones.length - 1)) % opciones.length;
      pintar();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      elegir(opciones[indice]);
    } else if (e.key === "Escape") cerrar();
  });
}
