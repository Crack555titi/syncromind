// Redes de información a mano (Bóveda): clic derecho para crear nodos o vincular notas, arrastrar para mover,
// arrastrar desde el punto del borde (o Mayús + arrastrar) para conectar, y etiquetar las conexiones.
// Rust valida y guarda cifrado; aquí todo texto se pinta con textContent.
import { invoke } from "@tauri-apps/api/core";
import { confirmar } from "./confirmar";

interface Nodo { id: number; x: number; y: number; texto: string; nota: string | null }
interface Arista { de: number; a: number; etiqueta: string }
interface Red { nombre: string; nodos: Nodo[]; aristas: Arista[] }

const SVG = "http://www.w3.org/2000/svg";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const lienzo = document.getElementById("red-lienzo") as unknown as SVGSVGElement;
const capa = document.createElementNS(SVG, "g");
lienzo.append(capa);
const sel = $<HTMLSelectElement>("red-sel");
const msg = $("red-msg");

let redes: Red[] = [];
let red: Red | null = null;
let vista = { x: 0, y: 0 };
let notas: string[] = [];
let abrirNota: (ruta: string) => void = () => {};
let conectarDesde: number | null = null;
let guardado: number | undefined;

// ---------- Menú contextual y campo flotante ----------
const menu = document.createElement("div");
menu.className = "menu-ia";
menu.setAttribute("role", "menu");
menu.hidden = true;
const flotante = document.createElement("form");
flotante.className = "menu-ia red-flotante";
flotante.hidden = true;
const campo = Object.assign(document.createElement("input"), { className: "campo", maxLength: 200 });
const listaNotas = Object.assign(document.createElement("datalist"), { id: "red-notas" });
flotante.append(campo, listaNotas);
document.body.append(menu, flotante);

function situar(el: HTMLElement, x: number, y: number) {
  el.hidden = false;
  const { width, height } = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  el.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
}

function abrirMenu(x: number, y: number, opciones: [string, () => void][]) {
  menu.replaceChildren(...opciones.map(([t, f]) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "opcion", textContent: t });
    b.setAttribute("role", "menuitem");
    b.addEventListener("click", () => { menu.hidden = true; f(); });
    return b;
  }));
  situar(menu, x, y);
  (menu.firstElementChild as HTMLElement | null)?.focus();
}

/** Pide un texto en un campo junto al cursor. `conNotas` sugiere notas de la Bóveda. */
function pedir(x: number, y: number, inicial: string, ayuda: string, max: number, conNotas: boolean): Promise<string | null> {
  campo.value = inicial;
  campo.placeholder = ayuda;
  campo.maxLength = max;
  campo.setAttribute("aria-label", ayuda);
  if (conNotas) {
    listaNotas.replaceChildren(...notas.map((n) => new Option(n)));
    campo.setAttribute("list", "red-notas");
  } else campo.removeAttribute("list");
  situar(flotante, x, y);
  campo.focus();
  campo.select();
  return new Promise((ok) => {
    const fin = (v: string | null) => {
      flotante.hidden = true;
      flotante.onsubmit = campo.onkeydown = campo.onblur = null;
      ok(v);
    };
    flotante.onsubmit = (e) => { e.preventDefault(); fin(campo.value.trim()); };
    campo.onkeydown = (e) => { if (e.key === "Escape") fin(null); };
    campo.onblur = () => fin(null);
  });
}

addEventListener("pointerdown", (e) => { if (!menu.contains(e.target as Node)) menu.hidden = true; });
addEventListener("keydown", (e) => { if (e.key === "Escape") { menu.hidden = true; conectarDesde = null; pintar(); } });

// ---------- Guardar ----------
function cambiado() {
  clearTimeout(guardado);
  msg.textContent = "Guardando…";
  guardado = window.setTimeout(async () => {
    if (!red) return;
    try {
      redes = await invoke<Red[]>("redes_guardar", { red });
      msg.textContent = "Guardada y cifrada";
    } catch (e) {
      msg.textContent = String(e);
    }
  }, 500);
}

// ---------- Dibujo ----------
const el = (tag: string, attrs: Record<string, string | number>) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};
const nodo = (id: number) => red!.nodos.find((n) => n.id === id)!;

function pintar() {
  capa.setAttribute("transform", `translate(${vista.x},${vista.y})`);
  $("red-vacia").hidden = !!red?.nodos.length;
  if (!red) return capa.replaceChildren();
  const aristas = red.aristas.map((a, i) => {
    const [p, q] = [nodo(a.de), nodo(a.a)];
    const g = el("g", { class: "red-arista" });
    g.append(el("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: "red-linea" }));
    g.append(el("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: "red-toque" })); // zona amplia para el clic
    if (a.etiqueta) {
      const t = el("text", { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - 6, class: "red-etiqueta", "text-anchor": "middle" });
      t.textContent = a.etiqueta;
      g.append(t);
    }
    g.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      abrirMenu(e.clientX, e.clientY, [
        [a.etiqueta ? "Cambiar etiqueta" : "Etiquetar conexión", async () => {
          const v = await pedir(e.clientX, e.clientY, a.etiqueta, "Etiqueta: causa, parte de, ejemplo…", 60, false);
          if (v !== null) { a.etiqueta = v; pintar(); cambiado(); }
        }],
        ["Eliminar conexión", () => { red!.aristas.splice(i, 1); pintar(); cambiado(); }],
      ]);
    });
    return g;
  });
  const nodos = red.nodos.map((n) => {
    const g = el("g", { class: `red-nodo${n.nota ? " con-nota" : ""}${conectarDesde === n.id ? " origen" : ""}`, transform: `translate(${n.x},${n.y})`, tabindex: 0 });
    g.dataset.id = String(n.id);
    const t = el("text", { "text-anchor": "middle", y: 5 });
    t.textContent = n.texto || (n.nota?.split("/").pop() ?? "");
    const caja = el("rect", { rx: 8, y: -16, height: 32 });
    const puerto = el("circle", { r: 5, cy: 0, class: "red-puerto" });
    g.append(caja, t, puerto);
    requestAnimationFrame(() => {
      const w = Math.max(60, (t as SVGTextElement).getComputedTextLength() + 28);
      caja.setAttribute("x", String(-w / 2));
      caja.setAttribute("width", String(w));
      puerto.setAttribute("cx", String(w / 2));
    });
    return g;
  });
  capa.replaceChildren(...aristas, ...nodos);
}

// ---------- Interacción ----------
const punto = (e: MouseEvent) => {
  const r = lienzo.getBoundingClientRect();
  return { x: e.clientX - r.left - vista.x, y: e.clientY - r.top - vista.y };
};
const nodoBajo = (e: Event) => (e.target as Element).closest<SVGGElement>(".red-nodo");

function conectar(de: number, a: number) {
  if (!red || de === a || red.aristas.some((x) => (x.de === de && x.a === a) || (x.de === a && x.a === de))) return;
  red.aristas.push({ de, a, etiqueta: "" });
  cambiado();
}

function nuevoId() {
  return Math.max(0, ...red!.nodos.map((n) => n.id)) + 1;
}

lienzo.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (!red) return;
  const g = nodoBajo(e);
  const p = punto(e);
  if (!g) {
    return abrirMenu(e.clientX, e.clientY, [
      ["Nuevo nodo", async () => {
        const v = await pedir(e.clientX, e.clientY, "", "Texto del nodo", 200, false);
        if (v) { red!.nodos.push({ id: nuevoId(), x: p.x, y: p.y, texto: v, nota: null }); pintar(); cambiado(); }
      }],
      ["Vincular una nota…", async () => {
        const v = await pedir(e.clientX, e.clientY, "", "Nota: escribe para buscar", 200, true);
        if (!v) return;
        if (!notas.includes(v)) return void (msg.textContent = `No existe la nota «${v}».`);
        red!.nodos.push({ id: nuevoId(), x: p.x, y: p.y, texto: "", nota: v });
        pintar();
        cambiado();
      }],
    ]);
  }
  const n = nodo(Number(g.dataset.id));
  abrirMenu(e.clientX, e.clientY, [
    ...(n.nota ? [["Abrir nota", () => abrirNota(n.nota!)] as [string, () => void]] : []),
    ["Cambiar texto", async () => {
      const v = await pedir(e.clientX, e.clientY, n.texto, n.nota ? "Texto (vacío = nombre de la nota)" : "Texto del nodo", 200, false);
      if (v !== null && (v || n.nota)) { n.texto = v; pintar(); cambiado(); }
    }],
    ["Conectar con…", () => { conectarDesde = n.id; msg.textContent = "Haz clic en el nodo que quieres conectar (Esc cancela)."; pintar(); }],
    ["Eliminar nodo", () => {
      red!.nodos = red!.nodos.filter((x) => x.id !== n.id);
      red!.aristas = red!.aristas.filter((a) => a.de !== n.id && a.a !== n.id);
      pintar();
      cambiado();
    }],
  ]);
});

// Arrastre: mover un nodo, tender una conexión (punto del borde o Mayús) o desplazar el lienzo.
let arrastre: { tipo: "mover" | "unir" | "vista"; id?: number; dx: number; dy: number; movido: boolean; linea?: SVGLineElement } | null = null;

lienzo.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !red) return;
  const g = nodoBajo(e);
  const p = punto(e);
  if (g && conectarDesde !== null) {
    conectar(conectarDesde, Number(g.dataset.id));
    conectarDesde = null;
    msg.textContent = "";
    return pintar();
  }
  lienzo.setPointerCapture(e.pointerId);
  if (!g) return void (arrastre = { tipo: "vista", dx: e.clientX - vista.x, dy: e.clientY - vista.y, movido: false });
  const n = nodo(Number(g.dataset.id));
  if (e.shiftKey || (e.target as Element).classList.contains("red-puerto")) {
    const linea = el("line", { x1: n.x, y1: n.y, x2: p.x, y2: p.y, class: "red-linea red-tendiendo" }) as SVGLineElement;
    capa.prepend(linea);
    arrastre = { tipo: "unir", id: n.id, dx: 0, dy: 0, movido: false, linea };
  } else arrastre = { tipo: "mover", id: n.id, dx: p.x - n.x, dy: p.y - n.y, movido: false };
});

lienzo.addEventListener("pointermove", (e) => {
  if (!arrastre || !red) return;
  arrastre.movido = true;
  const p = punto(e);
  if (arrastre.tipo === "vista") {
    vista = { x: e.clientX - arrastre.dx, y: e.clientY - arrastre.dy };
    capa.setAttribute("transform", `translate(${vista.x},${vista.y})`);
  } else if (arrastre.tipo === "mover") {
    const n = nodo(arrastre.id!);
    n.x = Math.round(p.x - arrastre.dx);
    n.y = Math.round(p.y - arrastre.dy);
    pintar();
  } else {
    arrastre.linea!.setAttribute("x2", String(p.x));
    arrastre.linea!.setAttribute("y2", String(p.y));
  }
});

lienzo.addEventListener("pointerup", (e) => {
  const a = arrastre;
  arrastre = null;
  if (!a || !red) return;
  if (a.tipo === "unir") {
    a.linea!.remove();
    const destino = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest<SVGGElement>(".red-nodo");
    if (destino) conectar(a.id!, Number(destino.dataset.id));
    pintar();
  } else if (a.tipo === "mover" && a.movido) cambiado();
});

lienzo.addEventListener("dblclick", (e) => {
  const g = nodoBajo(e);
  const n = g && red ? nodo(Number(g.dataset.id)) : null;
  if (n?.nota) abrirNota(n.nota);
});

// ---------- Redes: elegir, crear, eliminar ----------
function elegir(nombre: string | null) {
  red = redes.find((r) => r.nombre === nombre) ?? null;
  vista = { x: 0, y: 0 };
  conectarDesde = null;
  sel.replaceChildren(...redes.map((r) => new Option(r.nombre, r.nombre)));
  sel.value = red?.nombre ?? "";
  $<HTMLButtonElement>("red-eliminar").disabled = !red;
  msg.textContent = red ? "" : "Crea una red para empezar.";
  pintar();
}

sel.addEventListener("change", () => elegir(sel.value));

$("red-nueva").addEventListener("click", async (e) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const nombre = await pedir(r.left, r.bottom + 6, "", "Nombre de la red", 60, false);
  if (!nombre) return;
  if (redes.some((x) => x.nombre === nombre)) return elegir(nombre);
  try {
    redes = await invoke<Red[]>("redes_guardar", { red: { nombre, nodos: [], aristas: [] } });
    elegir(nombre);
  } catch (err) {
    msg.textContent = String(err);
  }
});

$("red-eliminar").addEventListener("click", async () => {
  if (!red || !(await confirmar(`¿Eliminar la red «${red.nombre}»?`, "Se perderá para siempre. Las notas vinculadas no se tocan."))) return;
  try {
    redes = await invoke<Red[]>("redes_eliminar", { nombre: red.nombre });
    elegir(redes[0]?.nombre ?? null);
  } catch (err) {
    msg.textContent = String(err);
  }
});

/** Carga las redes al abrir el lienzo. `abrir` abre una nota en el editor. */
export async function montarRedes(notasBoveda: string[], abrir: (ruta: string) => void) {
  notas = notasBoveda;
  abrirNota = abrir;
  try {
    redes = await invoke<Red[]>("redes_listar");
    elegir(red?.nombre ?? redes[0]?.nombre ?? null);
  } catch (e) {
    msg.textContent = String(e);
  }
}
