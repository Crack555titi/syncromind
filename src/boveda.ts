// Bóveda: árbol de notas + editor Markdown. Todo el cifrado y el hash ocurren en Rust.
// El contenido se edita como texto plano y nunca se inserta como HTML (solo textContent/value): sin superficie XSS.
import { invoke } from "@tauri-apps/api/core";
import { crearEditor } from "./editor";

interface Carpeta { [nombre: string]: Carpeta | string }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const arbol = $("arbol");
const editor = $<HTMLTextAreaElement>("editor");
const tituloNota = $("nota-titulo");
const candado = $<HTMLButtonElement>("candado");
const hash = $("hash");
const cifrado = $("cifrado");
const error = $("error");
const form = $<HTMLFormElement>("nueva-nota");
const nuevaRuta = $<HTMLInputElement>("nueva-ruta");

function mostrarError(e: unknown) {
  error.textContent = String(e);
  error.hidden = false;
}

function marcarIntegra(sha: string) {
  hash.textContent = `SHA-256 · ${sha}`;
  cifrado.hidden = false;
  error.hidden = true;
}

const ed = crearEditor(editor, {
  guardado: marcarIntegra,
  error(e) {
    cifrado.hidden = true;
    mostrarError(e);
  },
});

async function abrir(ruta: string) {
  cifrado.hidden = true;
  ocultarCandado();
  const nota = await ed.abrir(ruta);
  tituloNota.textContent = ed.ruta ?? ruta;
  marcarActiva(ed.ruta);
  if (!nota) return;
  marcarIntegra(nota.sha256);
  editor.focus();
}

function construir(rutas: string[]): Carpeta {
  const raiz: Carpeta = {};
  for (const ruta of rutas) {
    const partes = ruta.split("/");
    let nodo = raiz;
    for (const p of partes.slice(0, -1)) nodo = (typeof nodo[p] === "object" ? nodo[p] : (nodo[p] = {})) as Carpeta;
    nodo[partes[partes.length - 1]] = ruta;
  }
  return raiz;
}

function pintar(nodo: Carpeta): HTMLUListElement {
  const ul = document.createElement("ul");
  const entradas = Object.entries(nodo).sort(([a, x], [b, y]) =>
    typeof x === typeof y ? a.localeCompare(b) : typeof x === "object" ? -1 : 1);
  for (const [nombre, valor] of entradas) {
    const li = document.createElement("li");
    if (typeof valor === "string") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "nota";
      b.textContent = nombre;
      b.dataset.ruta = valor;
      b.addEventListener("click", () => abrir(valor));
      li.append(b);
    } else {
      const s = document.createElement("span");
      s.className = "carpeta";
      s.textContent = nombre;
      li.append(s, pintar(valor));
    }
    ul.append(li);
  }
  return ul;
}

function marcarActiva(ruta: string | null) {
  arbol.querySelectorAll<HTMLButtonElement>(".nota").forEach((b) => {
    b.classList.toggle("activa", b.dataset.ruta === ruta);
    if (b.dataset.ruta === ruta) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
}

async function refrescarArbol() {
  try {
    const rutas = await invoke<string[]>("listar_notas");
    arbol.replaceChildren(rutas.length ? pintar(construir(rutas)) : vacio());
    marcarActiva(ed.ruta);
  } catch (e) {
    mostrarError(e);
  }
}

function vacio() {
  const p = document.createElement("p");
  p.className = "modulo-desc";
  p.textContent = "Sin notas todavía.";
  return p;
}

// Candado: aparece al seleccionar texto y despliega el hash SHA-256 del archivo.
function ocultarCandado() {
  candado.hidden = true;
  hash.hidden = true;
  candado.setAttribute("aria-expanded", "false");
}

function actualizarCandado() {
  if (ed.ruta && editor.selectionStart !== editor.selectionEnd) candado.hidden = false;
  else ocultarCandado();
}

for (const ev of ["select", "mouseup", "keyup"]) editor.addEventListener(ev, actualizarCandado);
candado.addEventListener("mousedown", (e) => e.preventDefault()); // conserva la selección
candado.addEventListener("click", () => {
  hash.hidden = !hash.hidden;
  candado.setAttribute("aria-expanded", String(!hash.hidden));
});

editor.addEventListener("input", actualizarCandado);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const ruta = nuevaRuta.value.trim().replace(/\\/g, "/");
  try {
    await invoke<string>("crear_nota", { ruta });
    nuevaRuta.value = "";
    await refrescarArbol();
    await abrir(ruta);
  } catch (err) {
    mostrarError(err);
  }
});

export function montarBoveda() {
  refrescarArbol();
}
