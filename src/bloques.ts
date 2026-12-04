// Editor por bloques al estilo Notion sobre un <textarea> oculto que guarda el Markdown
// (así reutiliza el autoguardado cifrado de editor.ts). Todo lo editable es contenteditable="plaintext-only":
// el navegador nunca inserta HTML, ni al pegar. Arriba, las propiedades (frontmatter YAML) como en Notion.
import { renderizarLinea } from "./markdown";
import { atajo, crudoDesde, parsear, separar, serializar, unir, type Bloque, type Propiedades, type Tipo, type Variante } from "./bloques-md";

type Opcion = Tipo | "aviso";
const MENU: [Opcion, string, string][] = [
  ["p", "Texto", "Párrafo simple"],
  ["h1", "Título 1", "Encabezado grande"],
  ["h2", "Título 2", "Encabezado mediano"],
  ["h3", "Título 3", "Encabezado pequeño"],
  ["lista", "Lista", "Lista con viñetas"],
  ["tarea", "Checklist", "Casilla para marcar"],
  ["callout", "Callout nota", "> [!NOTE] destacado"],
  ["aviso", "Callout aviso", "> [!WARN] advertencia"],
  ["tabla", "Tabla", "Filas y columnas editables"],
  ["codigo", "Código", "Bloque con lenguaje"],
  ["cita", "Cita", "Texto citado"],
  ["divisor", "Separador", "Línea divisoria"],
];
const PLACEHOLDER: Partial<Record<Tipo, string>> = { h1: "Título 1", h2: "Título 2", h3: "Título 3", lista: "Lista", tarea: "Tarea", cita: "Cita", callout: "Escribe el callout…", codigo: "// código" };
const PROPS_BASE = ["materia", "estado", "fecha", "tags"];
const ETIQUETA_PROP: Record<string, string> = { materia: "Materia", estado: "Estado", fecha: "Fecha", tags: "Etiquetas" };

export function crearBloques(raiz: HTMLElement, fuente: HTMLTextAreaElement, propsEl: HTMLElement) {
  const menu = document.createElement("div");
  menu.className = "menu-bloques";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  let menuBloque: HTMLElement | null = null;
  let menuIndice = 0;
  let editable = false;
  let clavesOriginales = new Set<string>();
  let crudo: string | undefined; // frontmatter que no se sabe reescribir: se guarda intacto

  const bloques = () => [...raiz.querySelectorAll<HTMLElement>(":scope > .bloque")];
  const textoDe = (b: HTMLElement) => b.querySelector<HTMLElement>(":scope > .texto, :scope > .codigo-cuerpo > .texto");
  const tipoDe = (b: HTMLElement) => b.dataset.tipo as Tipo;
  const editableAttr = () => (editable ? "plaintext-only" : "false");

  function leer(b: HTMLElement): Bloque {
    const tipo = tipoDe(b);
    if (tipo === "tabla")
      return { tipo, texto: "", filas: [...b.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll<HTMLElement>(".celda")].map((c) => c.textContent ?? "")) };
    return {
      tipo,
      texto: textoDe(b)?.textContent ?? "",
      hecho: b.querySelector<HTMLInputElement>(".casilla")?.checked,
      variante: b.dataset.variante as Variante | undefined,
      lenguaje: b.querySelector<HTMLInputElement>(".lenguaje")?.value.trim(),
    };
  }

  // ---- Propiedades ----
  function leerProps(): Propiedades {
    return [...propsEl.querySelectorAll<HTMLInputElement>("input[data-clave]")]
      .map((i) => [i.dataset.clave!, i.value.trim()] as [string, string])
      .filter(([k, v]) => v || clavesOriginales.has(k)); // las vacías nuevas no ensucian el archivo
  }

  function pintarProps(props: Propiedades | null) {
    clavesOriginales = new Set((props ?? []).map(([k]) => k));
    const valores = new Map(props ?? []);
    const claves = [...PROPS_BASE, ...(props ?? []).map(([k]) => k).filter((k) => !PROPS_BASE.includes(k))];
    propsEl.replaceChildren(...claves.map((k) => {
      const fila = document.createElement("label");
      fila.className = "propiedad";
      const nombre = document.createElement("span");
      nombre.textContent = ETIQUETA_PROP[k] ?? k;
      const input = document.createElement("input");
      input.className = "campo-prop";
      input.dataset.clave = k;
      input.type = k === "fecha" && (!valores.get(k) || /^\d{4}-\d{2}-\d{2}$/.test(valores.get(k)!)) ? "date" : "text";
      input.value = valores.get(k) ?? "";
      input.placeholder = k === "tags" ? "rust, examen…" : "Vacío";
      input.disabled = !editable || !!crudo;
      if (crudo) input.title = "Propiedades avanzadas: edítalas en la Bóveda (texto) para no perder datos.";
      fila.append(nombre, input);
      return fila;
    }));
  }
  propsEl.addEventListener("input", () => sincronizar());

  function sincronizar() {
    fuente.value = unir(leerProps(), serializar(bloques().map(leer)), crudo);
    fuente.dispatchEvent(new Event("input")); // dispara el autoguardado
  }

  // ---- Creación de bloques ----
  function crearTexto(texto: string, placeholder: string) {
    const t = document.createElement("div");
    t.className = "texto";
    t.contentEditable = editableAttr();
    t.dataset.placeholder = placeholder;
    t.textContent = texto;
    return t;
  }

  function boton(texto: string, clase: string, accion: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = clase;
    b.textContent = texto;
    b.disabled = !editable;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", accion);
    return b;
  }

  function crear(b: Bloque): HTMLElement {
    const el = document.createElement("div");
    el.className = "bloque";
    el.dataset.tipo = b.tipo;
    switch (b.tipo) {
      case "divisor":
        el.tabIndex = 0;
        el.append(document.createElement("hr"));
        return el;
      case "tarea": {
        const c = document.createElement("input");
        c.type = "checkbox";
        c.className = "casilla";
        c.checked = !!b.hecho;
        c.disabled = !editable;
        c.setAttribute("aria-label", "Marcar tarea");
        el.classList.toggle("hecho", c.checked);
        el.append(c);
        break;
      }
      case "callout": {
        el.dataset.variante = b.variante ?? "NOTE";
        const etiqueta = boton(b.variante === "WARN" ? "AVISO" : "NOTA", "callout-etiqueta", () => {
          el.dataset.variante = el.dataset.variante === "WARN" ? "NOTE" : "WARN";
          etiqueta.textContent = el.dataset.variante === "WARN" ? "AVISO" : "NOTA";
          sincronizar();
        });
        etiqueta.title = "Cambiar entre nota y aviso";
        el.append(etiqueta);
        break;
      }
      case "codigo": {
        const cuerpo = document.createElement("div");
        cuerpo.className = "codigo-cuerpo";
        const lang = document.createElement("input");
        lang.className = "lenguaje";
        lang.placeholder = "lenguaje";
        lang.value = b.lenguaje ?? "";
        lang.disabled = !editable;
        lang.setAttribute("aria-label", "Lenguaje del código");
        lang.addEventListener("input", (e) => (e.stopPropagation(), sincronizar()));
        cuerpo.append(lang, crearTexto(b.texto, PLACEHOLDER.codigo!));
        el.append(cuerpo);
        return el;
      }
      case "tabla":
        pintarTabla(el, b.filas?.length ? b.filas : [["Columna 1", "Columna 2"], ["", ""]]);
        return el;
    }
    el.append(crearTexto(b.texto, PLACEHOLDER[b.tipo] ?? "Escribe '/' para ver los bloques"));
    pintarVista(el);
    return el;
  }

  // Formato en línea (**negrita**, ==resaltado==, <u>subrayado</u>…): mientras no se edita el bloque se ve formateado;
  // al enfocarlo vuelve el texto crudo. Lo que se guarda es siempre el texto crudo.
  const MARCAS = /\*\*|==|<\/?u>|~~|`|\*\S|\[\[/;
  function pintarVista(b: HTMLElement) {
    const t = textoDe(b);
    if (!t || tipoDe(b) === "codigo") return;
    const con = MARCAS.test(t.textContent ?? "") && document.activeElement !== t;
    let v = b.querySelector<HTMLElement>(":scope > .texto-vista");
    if (con) {
      if (!v) {
        v = document.createElement("div");
        v.className = "texto-vista";
        t.after(v);
      }
      v.innerHTML = renderizarLinea(t.textContent ?? ""); // saneado con DOMPurify
    }
    b.classList.toggle("con-vista", con);
  }

  function pintarTabla(el: HTMLElement, filas: string[][]) {
    const tabla = document.createElement("table");
    filas.forEach((f, i) => {
      const tr = document.createElement("tr");
      for (const valor of f) {
        const c = document.createElement(i === 0 ? "th" : "td");
        const celda = crearTexto(valor, "");
        celda.classList.add("celda");
        c.append(celda);
        tr.append(c);
      }
      tabla.append(tr);
    });
    const cambiar = (fn: (f: string[][]) => string[][]) => () => {
      pintarTabla(el, fn(leer(el).filas!));
      sincronizar();
    };
    const acciones = document.createElement("div");
    acciones.className = "tabla-acciones";
    acciones.append(
      boton("+ FILA", "boton boton-chico", cambiar((f) => [...f, f[0].map(() => "")])),
      boton("+ COLUMNA", "boton boton-chico", cambiar((f) => f.map((r, i) => [...r, i ? "" : `Columna ${r.length + 1}`]))),
      boton("− FILA", "boton boton-chico", cambiar((f) => (f.length > 2 ? f.slice(0, -1) : f))),
      boton("− COLUMNA", "boton boton-chico", cambiar((f) => (f[0].length > 1 ? f.map((r) => r.slice(0, -1)) : f))),
    );
    el.replaceChildren(tabla, acciones);
  }

  function caret(t: HTMLElement): number {
    const sel = getSelection();
    if (!sel?.rangeCount || !t.contains(sel.anchorNode)) return 0;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(t);
    r.setEnd(sel.anchorNode!, sel.anchorOffset);
    return r.toString().length;
  }

  function enfocarTexto(t: HTMLElement, pos: number | "fin") {
    t.closest(".bloque")?.classList.remove("con-vista"); // un elemento oculto no puede recibir el foco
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

  function enfocar(b: HTMLElement, pos: number | "fin" = "fin") {
    const t = textoDe(b) ?? b.querySelector<HTMLElement>(".celda");
    return t ? enfocarTexto(t, pos) : b.focus();
  }

  function convertir(b: HTMLElement, opcion: Opcion, texto = textoDe(b)?.textContent ?? ""): HTMLElement {
    const tipo: Tipo = opcion === "aviso" ? "callout" : opcion;
    const nuevo = crear({ tipo, texto, variante: opcion === "aviso" ? "WARN" : "NOTE" });
    b.replaceWith(nuevo);
    if (tipo === "divisor" || tipo === "tabla") {
      const p = crear({ tipo: "p", texto: "" });
      nuevo.after(p);
      if (tipo === "divisor") enfocar(p);
      else enfocar(nuevo);
    } else enfocar(nuevo);
    sincronizar();
    return nuevo;
  }

  function salirA(b: HTMLElement) {
    const p = crear({ tipo: "p", texto: "" });
    b.after(p);
    enfocar(p, 0);
    sincronizar();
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
    menu.replaceChildren(...ops.map(([opcion, nombre, desc], i) => {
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
      o.addEventListener("click", () => elegir(opcion));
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

  function elegir(opcion: Opcion) {
    const b = menuBloque;
    cerrarMenu();
    if (b) convertir(b, opcion, "");
  }

  // ---- Eventos ----
  raiz.addEventListener("input", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".texto");
    const b = t?.closest<HTMLElement>(".bloque");
    if (!t || !b) return;
    if (t.classList.contains("celda") || tipoDe(b) === "codigo") return sincronizar();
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

  // ---- Vista formateada: clic → editar en ese punto ----
  raiz.addEventListener("mousedown", (e) => {
    const v = (e.target as HTMLElement).closest<HTMLElement>(".texto-vista");
    if (!v || !editable || (e.target as HTMLElement).closest("a")) return;
    e.preventDefault();
    const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    let visibles = Infinity;
    if (r && v.contains(r.startContainer)) {
      const antes = document.createRange();
      antes.selectNodeContents(v);
      antes.setEnd(r.startContainer, r.startOffset);
      visibles = antes.toString().length;
    }
    const t = textoDe(v.closest<HTMLElement>(".bloque")!)!;
    enfocarTexto(t, crudoDesde(t.textContent ?? "", visibles));
  });
  raiz.addEventListener("focusin", (e) => (e.target as HTMLElement).classList.contains("texto") && (e.target as HTMLElement).closest(".bloque")?.classList.remove("con-vista"));
  raiz.addEventListener("focusout", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    if (b && (e.target as HTMLElement).classList.contains("texto")) setTimeout(() => b.isConnected && pintarVista(b));
  });

  // ---- Formato de la selección: burbuja y atajos (Ctrl+B/I/U, Ctrl+Shift+H) ----
  function textoSeleccionado() {
    const s = getSelection();
    if (!s?.rangeCount || s.isCollapsed) return null;
    const t = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement)?.closest<HTMLElement>(".texto");
    return t && raiz.contains(t) && t.contains(s.focusNode) ? s : null;
  }
  function envolverSeleccion(abre: string, cierra = abre) {
    const s = textoSeleccionado();
    if (!s || !editable) return;
    const txt = s.toString();
    document.execCommand("insertText", false, abre + txt + cierra); // dispara input → autoguardado
  }
  const burbuja = document.createElement("div");
  burbuja.className = "burbuja";
  burbuja.setAttribute("role", "toolbar");
  burbuja.setAttribute("aria-label", "Formato del texto seleccionado");
  burbuja.hidden = true;
  for (const [txt, titulo, abre, cierra] of [
    ["B", "Negrita (Ctrl+B)", "**", "**"], ["I", "Cursiva (Ctrl+I)", "*", "*"], ["U", "Subrayado (Ctrl+U)", "<u>", "</u>"],
    ["Resaltar", "Resaltar (Ctrl+Shift+H)", "==", "=="], ["</>", "Código", "`", "`"],
  ]) {
    const b = boton(txt, "burbuja-boton", () => envolverSeleccion(abre, cierra));
    b.title = titulo;
    b.dataset.marca = abre;
    burbuja.append(b);
  }
  document.addEventListener("selectionchange", () => {
    const s = textoSeleccionado();
    if (!s || !editable) return void (burbuja.hidden = true);
    const r = s.getRangeAt(0).getBoundingClientRect();
    const base = raiz.getBoundingClientRect();
    burbuja.hidden = false;
    burbuja.style.top = `${r.top - base.top - burbuja.offsetHeight - 6}px`;
    burbuja.style.left = `${Math.max(0, r.left - base.left)}px`;
  });

  // ---- Seleccionar varios bloques (arrastrando de uno a otro, o Ctrl+A dos veces) ----
  let elegidos: HTMLElement[] = [];
  let arrastreDesde: HTMLElement | null = null;
  raiz.tabIndex = -1; // recibe las teclas mientras hay bloques elegidos
  function soltarBloques() {
    elegidos.forEach((b) => b.classList.remove("elegido"));
    elegidos = [];
  }
  function elegirBloques(lista: HTMLElement[]) {
    soltarBloques();
    elegidos = lista;
    lista.forEach((b) => b.classList.add("elegido"));
    getSelection()?.removeAllRanges();
    burbuja.hidden = true;
    raiz.focus({ preventScroll: true });
  }
  const markdownElegido = () => serializar(elegidos.map(leer));
  raiz.addEventListener("mousedown", (e) => {
    soltarBloques();
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    arrastreDesde = e.button === 0 && b?.parentElement === raiz ? b : null;
  });
  raiz.addEventListener("mousemove", (e) => {
    if (!arrastreDesde || !(e.buttons & 1)) return void (arrastreDesde = null);
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    if (!b || b.parentElement !== raiz || b === arrastreDesde) return;
    const lista = bloques();
    const [i, j] = [lista.indexOf(arrastreDesde), lista.indexOf(b)].sort((x, y) => x - y);
    elegirBloques(lista.slice(i, j + 1));
  });
  document.addEventListener("mouseup", () => (arrastreDesde = null));
  raiz.addEventListener("keydown", (e) => {
    if (!elegidos.length || e.target !== raiz) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === "c" || k === "x")) {
      e.preventDefault();
      navigator.clipboard.writeText(markdownElegido()).catch(() => {});
      if (k === "c" || !editable) return;
    } else if ((e.ctrlKey || e.metaKey) && k === "a") return void e.preventDefault();
    else if (!(e.key === "Backspace" || e.key === "Delete") || !editable) return soltarBloques();
    e.preventDefault();
    const sig = (elegidos[elegidos.length - 1].nextElementSibling ?? elegidos[0].previousElementSibling) as HTMLElement | null;
    elegidos.forEach((b) => b.remove());
    elegidos = [];
    const destino = sig?.classList.contains("bloque") ? sig : bloques()[0] ?? raiz.insertBefore(crear({ tipo: "p", texto: "" }), raiz.firstChild);
    enfocar(destino, 0);
    sincronizar();
  });

  raiz.addEventListener("keydown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    if (!b || !editable || (e.target as HTMLElement).classList.contains("lenguaje")) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      const t = textoDe(b);
      if (k === "a" && t && (getSelection()?.toString().length ?? 0) >= (t.textContent?.length ?? 0)) {
        e.preventDefault(); // segundo Ctrl+A: toda la página
        return elegirBloques(bloques());
      }
      const marca = e.shiftKey ? { h: ["==", "=="] }[k] : { b: ["**", "**"], i: ["*", "*"], u: ["<u>", "</u>"] }[k];
      if (marca) {
        e.preventDefault();
        return envolverSeleccion(marca[0], marca[1]);
      }
    }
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
    const tipo = tipoDe(b);

    // Tabla: Enter baja a la celda de abajo (o crea fila); sin saltos dentro de una celda.
    const celda = (e.target as HTMLElement).closest<HTMLElement>(".celda");
    if (celda && e.key === "Enter") {
      e.preventDefault();
      const td = celda.parentElement as HTMLTableCellElement;
      const tr = td.parentElement as HTMLTableRowElement;
      let abajo = tr.nextElementSibling as HTMLTableRowElement | null;
      if (!abajo) {
        pintarTabla(b, [...leer(b).filas!, [...tr.children].map(() => "")]);
        sincronizar();
        abajo = b.querySelectorAll("tr")[tr.rowIndex + 1] as HTMLTableRowElement;
      }
      return enfocarTexto(abajo.children[td.cellIndex].querySelector<HTMLElement>(".celda")!, "fin");
    }
    if (celda) return;

    // Código: Enter es salto de línea; Ctrl+Enter o Esc salen del bloque; Tab sangra.
    if (tipo === "codigo") {
      if ((e.key === "Enter" && (e.ctrlKey || e.metaKey)) || e.key === "Escape") {
        e.preventDefault();
        return salirA(b);
      }
      if (e.key === "Tab") {
        e.preventDefault();
        document.execCommand("insertText", false, "  ");
      }
      if (e.key === "Backspace" && !textoDe(b)?.textContent) {
        e.preventDefault();
        convertir(b, "p", "");
      }
      return;
    }

    const t = textoDe(b);
    const pos = t ? caret(t) : 0;
    const texto = t?.textContent ?? "";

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
      } else if (!textoDe(previo!) || previo!.dataset.tipo === "codigo") {
        if (!texto) b.remove(); // párrafo vacío tras una tabla/código/divisor: se borra
        else if (previo!.dataset.tipo === "divisor") previo!.remove();
        enfocar(previo!, "fin");
      } else {
        const tp = textoDe(previo!)!;
        const largo = tp.textContent?.length ?? 0;
        tp.textContent = (tp.textContent ?? "") + texto;
        b.remove();
        enfocar(previo!, largo);
      }
      return sincronizar();
    }
    if (e.key === "ArrowUp" && pos === 0 && b.previousElementSibling?.classList.contains("bloque")) {
      e.preventDefault();
      enfocar(b.previousElementSibling as HTMLElement);
    }
    if (e.key === "ArrowDown" && pos === texto.length && b.nextElementSibling?.classList.contains("bloque")) {
      e.preventDefault();
      enfocar(b.nextElementSibling as HTMLElement, 0);
    }
  });

  // Pegar varias líneas fuera de código/tabla crea bloques (texto plano).
  raiz.addEventListener("paste", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".texto");
    const b = t?.closest<HTMLElement>(".bloque");
    const pegado = e.clipboardData?.getData("text/plain") ?? "";
    if (!t || !b || !pegado.includes("\n") || t.classList.contains("celda") || tipoDe(b) === "codigo") return;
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
    if (!raiz.contains(e.relatedTarget as Node)) {
      cerrarMenu();
      soltarBloques();
    }
  });

  // "+" al pasar el ratón por un bloque: añade uno debajo y abre el menú de tipos (el teclado usa "/").
  let sobre: HTMLElement | null = null;
  const mas = boton("+", "bloque-mas", () => {
    if (!sobre || !editable) return;
    const p = crear({ tipo: "p", texto: "" });
    sobre.after(p);
    enfocar(p);
    abrirMenu(p);
  });
  mas.tabIndex = -1;
  mas.title = "Añadir un bloque debajo";
  mas.setAttribute("aria-label", mas.title);
  mas.hidden = true;
  raiz.addEventListener("mouseover", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".bloque");
    if (!b || b.parentElement !== raiz || !editable) return;
    sobre = b;
    mas.style.top = `${b.offsetTop + 2}px`;
    mas.hidden = false;
  });
  // Se esconde con un respiro: así da tiempo a llevar el ratón hasta el «+», que está fuera del texto.
  let esconder: number | undefined;
  raiz.addEventListener("mouseleave", () => (esconder = window.setTimeout(() => (mas.hidden = true), 600)));
  raiz.addEventListener("mouseenter", () => clearTimeout(esconder));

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
    /** Vuelve a pintar propiedades y bloques desde el Markdown del textarea. */
    cargar() {
      cerrarMenu();
      const s = separar(fuente.value);
      crudo = s.crudo;
      pintarProps(s.props);
      const { cuerpo } = s;
      mas.hidden = true;
      soltarBloques();
      burbuja.hidden = true;
      raiz.replaceChildren(...parsear(cuerpo).map(crear), menu, mas, burbuja);
    },
    fijarEditable(si: boolean) {
      editable = si;
      raiz.querySelectorAll<HTMLElement>(".texto").forEach((t) => (t.contentEditable = si ? "plaintext-only" : "false"));
      raiz.querySelectorAll<HTMLInputElement | HTMLButtonElement>(".casilla, .lenguaje, button").forEach((c) => (c.disabled = !si));
      propsEl.querySelectorAll<HTMLInputElement>("input").forEach((i) => (i.disabled = !si || !!crudo));
      if (!si) {
        cerrarMenu();
        soltarBloques();
        burbuja.hidden = true;
      }
    },
    /** Recuerda la selección actual y devuelve con qué reemplazarla más tarde (texto de la IA). */
    capturar(): ((md: string) => void) | null {
      if (elegidos.length) {
        const lista = [...elegidos];
        return (md) => {
          if (!lista[0].isConnected) return;
          lista[0].before(...parsear(md).map(crear));
          lista.forEach((b) => b.remove());
          soltarBloques();
          sincronizar();
        };
      }
      const s = textoSeleccionado();
      if (!s) return null;
      const rango = s.getRangeAt(0).cloneRange();
      const t = (rango.startContainer instanceof Element ? rango.startContainer : rango.startContainer.parentElement)!.closest<HTMLElement>(".texto")!;
      return (md) => {
        if (!t.isConnected) return;
        rango.deleteContents();
        rango.insertNode(document.createTextNode(md.replace(/\s*\n+\s*/g, " "))); // un bloque es una sola línea
        t.normalize();
        sincronizar();
        pintarVista(t.closest(".bloque")!);
      };
    },
    /** Texto seleccionado ahora (o el Markdown de los bloques elegidos), para el menú de IA. */
    seleccion() {
      return elegidos.length ? markdownElegido() : textoSeleccionado()?.toString() ?? "";
    },
  };
}
