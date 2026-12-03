// Editor por bloques al estilo Notion sobre un <textarea> oculto que guarda el Markdown
// (así reutiliza el autoguardado cifrado de editor.ts). Cada bloque es contenteditable="plaintext-only":
// el navegador nunca inserta HTML, ni al pegar.
import { atajo, parsear, serializar, type Bloque, type Tipo } from "./bloques-md";

const MENU: [Tipo, string, string][] = [
  ["p", "Texto", "Párrafo simple"],
  ["h1", "Título 1", "Encabezado grande"],
  ["h2", "Título 2", "Encabezado mediano"],
  ["h3", "Título 3", "Encabezado pequeño"],
  ["lista", "Lista", "Lista con viñetas"],
  ["tarea", "Tarea", "Casilla para marcar"],
  ["cita", "Cita", "Texto destacado"],
  ["divisor", "Separador", "Línea divisoria"],
];
const PLACEHOLDER: Partial<Record<Tipo, string>> = { h1: "Título 1", h2: "Título 2", h3: "Título 3", lista: "Lista", tarea: "Tarea", cita: "Cita" };

export function crearBloques(raiz: HTMLElement, fuente: HTMLTextAreaElement) {
  const menu = document.createElement("div");
  menu.className = "menu-bloques";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  let menuBloque: HTMLElement | null = null;
  let menuIndice = 0;
  let editable = false;

  const bloques = () => [...raiz.querySelectorAll<HTMLElement>(":scope > .bloque")];
  const textoDe = (b: HTMLElement) => b.querySelector<HTMLElement>(".texto");
  const tipoDe = (b: HTMLElement) => b.dataset.tipo as Tipo;

  function leer(b: HTMLElement): Bloque {
    return { tipo: tipoDe(b), texto: textoDe(b)?.textContent ?? "", hecho: b.querySelector<HTMLInputElement>(".casilla")?.checked };
  }

  function sincronizar() {
    fuente.value = serializar(bloques().map(leer));
    fuente.dispatchEvent(new Event("input")); // dispara el autoguardado
  }

  function crear(b: Bloque): HTMLElement {
    const el = document.createElement("div");
    el.className = "bloque";
    el.dataset.tipo = b.tipo;
    if (b.tipo === "divisor") {
      el.tabIndex = 0;
      el.append(document.createElement("hr"));
      return el;
    }
    if (b.tipo === "tarea") {
      const c = document.createElement("input");
      c.type = "checkbox";
      c.className = "casilla";
      c.checked = !!b.hecho;
      c.disabled = !editable;
      c.setAttribute("aria-label", "Marcar tarea");
      el.classList.toggle("hecho", c.checked);
      el.append(c);
    }
    const t = document.createElement("div");
    t.className = "texto";
    t.contentEditable = editable ? "plaintext-only" : "false";
    t.dataset.placeholder = PLACEHOLDER[b.tipo] ?? "Escribe '/' para ver los bloques";
    t.textContent = b.texto;
    el.append(t);
    return el;
  }

  function caret(t: HTMLElement): number {
    const sel = getSelection();
    if (!sel?.rangeCount || !t.contains(sel.anchorNode)) return 0;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(t);
    r.setEnd(sel.anchorNode!, sel.anchorOffset);
    return r.toString().length;
  }

  function enfocar(b: HTMLElement, pos: number | "fin" = "fin") {
    const t = textoDe(b);
    if (!t) return b.focus();
    t.focus();
    const n = t.firstChild ?? t;
    const len = t.textContent?.length ?? 0;
    const p = pos === "fin" ? len : Math.min(pos, len);
    const r = document.createRange();
    r.setStart(n, n === t ? 0 : p);
    r.collapse(true);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
  }

  function convertir(b: HTMLElement, tipo: Tipo, texto = textoDe(b)?.textContent ?? ""): HTMLElement {
    const nuevo = crear({ tipo, texto });
    b.replaceWith(nuevo);
    if (tipo === "divisor") {
      const p = crear({ tipo: "p", texto: "" });
      nuevo.after(p);
      enfocar(p);
    } else enfocar(nuevo);
    sincronizar();
    return nuevo;
  }

  // ---- Menú "/" ----
  function opcionesMenu() {
    const filtro = (textoDe(menuBloque!)?.textContent ?? "").slice(1).toLowerCase();
    return MENU.filter(([, nombre]) => nombre.toLowerCase().includes(filtro));
  }

  function pintarMenu() {
    const ops = opcionesMenu();
    if (!ops.length) return cerrarMenu();
    menuIndice = Math.min(menuIndice, ops.length - 1);
    menu.replaceChildren(...ops.map(([tipo, nombre, desc], i) => {
      const o = document.createElement("button");
      o.type = "button";
      o.className = "opcion" + (i === menuIndice ? " activa" : "");
      o.setAttribute("role", "option");
      o.setAttribute("aria-selected", String(i === menuIndice));
      const n = document.createElement("span");
      n.textContent = nombre;
      const d = document.createElement("small");
      d.textContent = desc;
      o.append(n, d);
      o.addEventListener("mousedown", (e) => e.preventDefault());
      o.addEventListener("click", () => elegir(tipo));
      return o;
    }));
    menu.style.top = `${menuBloque!.offsetTop + menuBloque!.offsetHeight + 4}px`;
    menu.style.left = `${menuBloque!.offsetLeft}px`;
    menu.hidden = false;
  }

  function abrirMenu(b: HTMLElement) {
    menuBloque = b;
    menuIndice = 0;
    pintarMenu();
  }

  function cerrarMenu() {
    menu.hidden = true;
    menuBloque = null;
  }

  function elegir(tipo: Tipo) {
    const b = menuBloque;
    cerrarMenu();
    if (b) convertir(b, tipo, "");
  }

  // ---- Eventos ----
  raiz.addEventListener("input", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".texto");
    const b = t?.closest<HTMLElement>(".bloque");
    if (!t || !b) return;
    const texto = t.textContent ?? "";
    if (texto.startsWith("/")) {
      if (menuBloque !== b) abrirMenu(b);
      else pintarMenu();
    } else if (menuBloque) cerrarMenu();
    const a = tipoDe(b) === "p" ? atajo(texto) : null;
    if (a) return void convertir(b, a.tipo, a.resto);
    sincronizar();
  });

  raiz.addEventListener("change", (e) => {
    const c = e.target as HTMLInputElement;
    if (!c.classList.contains("casilla")) return;
    c.closest(".bloque")!.classList.toggle("hecho", c.checked);
    sincronizar();
  });

  raiz.addEventListener("keydown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    if (!b || !editable) return;
    if (menuBloque) {
      const n = opcionesMenu().length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        menuIndice = (menuIndice + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        return pintarMenu();
      }
      if (e.key === "Enter") {
        e.preventDefault();
        return elegir(opcionesMenu()[menuIndice][0]);
      }
      if (e.key === "Escape") return cerrarMenu();
    }
    const t = textoDe(b);
    const pos = t ? caret(t) : 0;
    const texto = t?.textContent ?? "";
    const tipo = tipoDe(b);

    if (e.key === "Enter") {
      e.preventDefault(); // también Shift+Enter: un bloque nunca contiene saltos de línea
      if ((tipo === "lista" || tipo === "tarea") && !texto) return void convertir(b, "p"); // salir de la lista
      if (t) t.textContent = texto.slice(0, pos);
      const nuevo = crear({ tipo: tipo === "lista" || tipo === "tarea" ? tipo : "p", texto: texto.slice(pos) });
      b.after(nuevo);
      enfocar(nuevo, 0);
      return sincronizar();
    }
    if ((e.key === "Backspace" && (tipo === "divisor" || pos === 0) && !getSelection()?.toString()) || (e.key === "Delete" && tipo === "divisor")) {
      const previo = b.previousElementSibling as HTMLElement | null;
      if (tipo !== "p" && tipo !== "divisor") {
        e.preventDefault();
        return void convertir(b, "p");
      }
      if (!previo && tipo !== "divisor") return;
      e.preventDefault();
      if (tipo === "divisor") {
        const sig = (b.nextElementSibling ?? previo) as HTMLElement | null;
        b.remove();
        if (sig) enfocar(sig, 0);
      } else if (previo!.dataset.tipo === "divisor") previo!.remove();
      else {
        const tp = textoDe(previo!)!;
        const largo = tp.textContent?.length ?? 0;
        tp.textContent = (tp.textContent ?? "") + texto;
        b.remove();
        enfocar(previo!, largo);
      }
      return sincronizar();
    }
    if (e.key === "ArrowUp" && pos === 0 && b.previousElementSibling) {
      e.preventDefault();
      enfocar(b.previousElementSibling as HTMLElement);
    }
    if (e.key === "ArrowDown" && pos === texto.length && b.nextElementSibling) {
      e.preventDefault();
      enfocar(b.nextElementSibling as HTMLElement, 0);
    }
  });

  // Pegar varias líneas crea un bloque por línea (texto plano).
  raiz.addEventListener("paste", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".texto");
    const b = t?.closest<HTMLElement>(".bloque");
    const pegado = e.clipboardData?.getData("text/plain") ?? "";
    if (!t || !b || !pegado.includes("\n")) return;
    e.preventDefault();
    const pos = caret(t);
    const texto = t.textContent ?? "";
    const [primera, ...resto] = parsear(pegado);
    t.textContent = texto.slice(0, pos) + primera.texto;
    let ultimo = b;
    for (const nb of resto) {
      const el = crear(nb);
      ultimo.after(el);
      ultimo = el;
    }
    const tu = textoDe(ultimo);
    const fin = tu?.textContent?.length ?? 0;
    if (tu) tu.textContent += texto.slice(pos);
    enfocar(ultimo, fin);
    sincronizar();
  });

  raiz.addEventListener("focusout", (e) => {
    if (!raiz.contains(e.relatedTarget as Node)) cerrarMenu();
  });

  // Clic en el espacio libre bajo los bloques: seguir escribiendo al final (como Notion).
  raiz.addEventListener("click", (e) => {
    if (e.target !== raiz || !editable) return;
    const lista = bloques();
    const ultimo = lista[lista.length - 1];
    if (ultimo && tipoDe(ultimo) === "p" && !textoDe(ultimo)?.textContent) return enfocar(ultimo);
    const p = crear({ tipo: "p", texto: "" });
    raiz.append(p);
    enfocar(p);
  });

  return {
    /** Vuelve a pintar los bloques desde el Markdown del textarea. */
    cargar() {
      cerrarMenu();
      raiz.replaceChildren(...parsear(fuente.value).map(crear), menu);
    },
    fijarEditable(si: boolean) {
      editable = si;
      raiz.querySelectorAll<HTMLElement>(".texto").forEach((t) => (t.contentEditable = si ? "plaintext-only" : "false"));
      raiz.querySelectorAll<HTMLInputElement>(".casilla").forEach((c) => (c.disabled = !si));
      if (!si) cerrarMenu();
    },
  };
}
