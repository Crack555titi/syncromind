// Interfaz de hojas de cálculo y presentaciones en la Bóveda. El textarea del editor sigue siendo la fuente:
// la grilla escribe ahí la tabla Markdown y lanza `input`, así el autoguardado cifrado y las versiones funcionan igual.
import { csv, diapositivas, escribirHoja, evaluar, leerHoja, letra, partir, tipoDoc, type TipoDoc } from "./documentos";
import { renderizar } from "./markdown";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const barra = $("doc-barra");
const grid = $("hoja-grid");
const tabla = $<HTMLTableElement>("hoja-tabla");
const pres = $("presentacion");
const diapo = $("pres-diapo");
const numero = $("pres-num");
const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

let editor: HTMLTextAreaElement;
let celdas: string[][] = [[""]];
let actual: TipoDoc = null;
let titulo = "";

const mostrado = (f: number, c: number) => {
  const v = evaluar(celdas, f, c);
  return typeof v === "number" ? num.format(v) : v;
};

function escribir() {
  editor.value = partir(editor.value)[0] + escribirHoja(celdas);
  editor.dispatchEvent(new Event("input")); // autoguardado
}

function pintarHoja() {
  const cab = document.createElement("tr");
  cab.append(document.createElement("th"));
  celdas[0].forEach((_, c) => cab.append(Object.assign(document.createElement("th"), { scope: "col", textContent: letra(c) })));
  const filas = celdas.map((fila, f) => {
    const tr = document.createElement("tr");
    tr.append(Object.assign(document.createElement("th"), { scope: "row", textContent: String(f + 1) }));
    fila.forEach((crudo, c) => {
      const td = document.createElement("td");
      const input = Object.assign(document.createElement("input"), { className: "celda", value: mostrado(f, c), maxLength: 500 });
      input.setAttribute("aria-label", `${letra(c)}${f + 1}`);
      input.classList.toggle("numero", typeof evaluar(celdas, f, c) === "number");
      input.classList.toggle("formula", crudo.startsWith("="));
      input.addEventListener("focus", () => { input.value = celdas[f][c]; input.select(); });
      input.addEventListener("input", () => { celdas[f][c] = input.value; escribir(); });
      input.addEventListener("blur", () => pintarValores());
      input.addEventListener("keydown", (e) => {
        const mover = { Enter: [1, 0], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
        if (!mover) return;
        e.preventDefault();
        tabla.querySelector<HTMLInputElement>(`input[aria-label="${letra(c)}${f + 1 + mover[0]}"]`)?.focus();
      });
      td.append(input);
      tr.append(td);
    });
    return tr;
  });
  const [thead, tbody] = [document.createElement("thead"), document.createElement("tbody")];
  thead.append(cab);
  tbody.append(...filas);
  tabla.replaceChildren(thead, tbody);
}

/** Recalcula lo que muestran las celdas que no se están editando. */
function pintarValores() {
  tabla.querySelectorAll<HTMLInputElement>("input.celda").forEach((input) => {
    if (input === document.activeElement) return;
    const [, col, fila] = input.getAttribute("aria-label")!.match(/^([A-Z]+)(\d+)$/)!;
    const c = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const f = Number(fila) - 1;
    input.value = mostrado(f, c);
    input.classList.toggle("numero", typeof evaluar(celdas, f, c) === "number");
    input.classList.toggle("formula", celdas[f][c].startsWith("="));
  });
}

$("doc-fila").addEventListener("click", () => {
  if (celdas.length >= 500) return;
  celdas.push(Array(celdas[0].length).fill(""));
  escribir();
  pintarHoja();
});
$("doc-columna").addEventListener("click", () => {
  if (celdas[0].length >= 52) return;
  celdas.forEach((f) => f.push(""));
  escribir();
  pintarHoja();
});
$("doc-csv").addEventListener("click", () => {
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(new Blob([csv(celdas, mostrado)], { type: "text/csv;charset=utf-8" })),
    download: `${titulo || "hoja"}.csv`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Presentación ----------
let indice = 0;
let lista: string[] = [];

function pintarDiapo() {
  diapo.innerHTML = renderizar(lista[indice]); // saneado con DOMPurify
  numero.textContent = `${indice + 1} / ${lista.length}`;
}

function presentar() {
  lista = diapositivas(partir(editor.value)[1]);
  indice = 0;
  pres.hidden = false;
  pres.focus();
  pres.requestFullscreen?.().catch(() => {}); // si no se puede, ocupa la ventana igual
  pintarDiapo();
}

function salir() {
  pres.hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

$("doc-presentar").addEventListener("click", presentar);
$("doc-diapositiva").addEventListener("click", () => {
  editor.value = `${editor.value.replace(/\s*$/, "")}\n\n---\n\n## Nueva diapositiva\n\n`;
  editor.dispatchEvent(new Event("input"));
  editor.focus();
  editor.setSelectionRange(editor.value.length, editor.value.length);
  editor.scrollTop = editor.scrollHeight;
});
pres.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return salir();
  const paso = ({ ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 } as Record<string, number>)[e.key];
  if (!paso) return;
  e.preventDefault();
  indice = Math.min(lista.length - 1, Math.max(0, indice + paso));
  pintarDiapo();
});
pres.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("a")) return e.preventDefault();
  indice = Math.min(lista.length - 1, indice + (e.clientX < innerWidth / 3 ? -1 : 1));
  indice = Math.max(0, indice);
  pintarDiapo();
});
$("pres-salir").addEventListener("click", (e) => { e.stopPropagation(); salir(); });
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !pres.hidden) pres.hidden = true; });

/**
 * Se llama al abrir una nota o cambiar de modo. Devuelve el tipo de documento: si es una hoja,
 * la grilla reemplaza al editor de texto.
 */
export function prepararDocumento(ed: HTMLTextAreaElement, ruta: string | null): TipoDoc {
  editor = ed;
  actual = ruta ? tipoDoc(ed.value) : null;
  titulo = ruta?.split("/").pop() ?? "";
  barra.hidden = !actual;
  barra.dataset.tipo = actual ?? "";
  $("doc-tipo").textContent = actual === "hoja" ? "HOJA DE CÁLCULO" : "PRESENTACIÓN";
  grid.hidden = actual !== "hoja";
  if (actual === "hoja") {
    celdas = leerHoja(partir(ed.value)[1]);
    pintarHoja();
  }
  return actual;
}
