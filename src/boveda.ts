// Bóveda al estilo Obsidian: explorador plegable con búsqueda, edición/lectura, [[enlaces]] y enlaces entrantes.
// Cifrado y hash ocurren en Rust. El texto se edita como texto plano; la lectura pasa por markdown.ts (saneado).
import { invoke } from "@tauri-apps/api/core";
import { autocompletarEnlaces, crearEditor } from "./editor";
import { dibujarGrafo } from "./grafo";
import { consultar } from "./ia";
import { renderizar } from "./markdown";

interface Carpeta { [nombre: string]: Carpeta | string }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const vista = $("vista-boveda");
const arbol = $("arbol");
const buscar = $<HTMLInputElement>("buscar-nota");
const editor = $<HTMLTextAreaElement>("editor");
const lectura = $("lectura");
const modo = $<HTMLButtonElement>("modo");
const tituloNota = $("nota-titulo");
const tituloInline = $("titulo-inline");
const conteo = $("conteo");
const enlaces = $("enlaces");
const salientes = $("salientes");
const menciones = $("menciones");
const etiquetasEl = $("etiquetas");
const grafo = document.getElementById("grafo") as unknown as SVGSVGElement;
const versiones = $("versiones");
const versionesPanel = $<HTMLDetailsElement>("versiones-panel");
const banner = $("version-banner");
const bannerTexto = $("version-texto");
const candado = $<HTMLButtonElement>("candado");
const hash = $("hash");
const cifrado = $("cifrado");
const error = $("error");
const form = $<HTMLFormElement>("nueva-nota");
const nuevaRuta = $<HTMLInputElement>("nueva-ruta");

let rutas: string[] = [];
const cerradas = new Set<string>(); // carpetas plegadas por el usuario
let leyendo = false;
let viendoVersion: number | null = null; // id de la versión anterior que se está mirando
let resultados: string[] | null = null; // resultado de la búsqueda avanzada (null = sin filtro)

interface Enlace { destino: string; ruta: string | null }
interface Conexiones { salientes: Enlace[]; entrantes: string[]; menciones: string[] }
interface Version { id: number; bytes: number }

function mostrarError(e: unknown) {
  error.textContent = String(e);
  error.hidden = false;
}

function marcarIntegra(sha: string) {
  hash.textContent = `SHA-256 · ${sha}`;
  cifrado.hidden = false;
  error.hidden = true;
}

let esperaConexiones: number | undefined;
const ed = crearEditor(editor, {
  guardado(sha) {
    marcarIntegra(sha);
    // Enlaces y #etiquetas cambian al escribir: refrescar los paneles sin saturar (como mucho cada 2 s).
    clearTimeout(esperaConexiones);
    esperaConexiones = window.setTimeout(() => {
      if (ed.ruta) pintarConexiones(ed.ruta);
      pintarEtiquetas();
      if (versionesPanel.open) pintarVersiones();
    }, 2000);
  },
  error(e) {
    cifrado.hidden = true;
    mostrarError(e);
  },
});

function actualizarConteo() {
  const palabras = editor.value.trim().split(/\s+/).filter(Boolean).length;
  conteo.textContent = ed.ruta ? `${palabras} palabras · ${editor.value.length} caracteres` : "";
}

/** Alterna Edición ↔ Lectura (Ctrl+E, como en Obsidian). */
function fijarModo(lectura_: boolean) {
  leyendo = lectura_ && !!ed.ruta;
  modo.textContent = leyendo ? "EDITAR" : "LEER";
  modo.setAttribute("aria-pressed", String(leyendo));
  editor.hidden = leyendo;
  lectura.hidden = !leyendo;
  if (leyendo) lectura.innerHTML = renderizar(editor.value); // saneado con DOMPurify
  salirDeVersion();
}

async function abrir(ruta: string) {
  cifrado.hidden = true;
  ocultarCandado();
  const nota = await ed.abrir(ruta);
  const actual = ed.ruta ?? ruta;
  tituloNota.textContent = actual;
  tituloInline.textContent = actual.split("/").pop()!;
  marcarActiva(ed.ruta);
  iaBotones.forEach((b) => (b.disabled = !nota));
  iaRespuesta.hidden = true;
  modo.disabled = !nota;
  actualizarConteo();
  if (!nota) return;
  marcarIntegra(nota.sha256);
  fijarModo(leyendo);
  if (!leyendo) editor.focus();
  pintarConexiones(ruta);
  if (versionesPanel.open) pintarVersiones();
}

async function pintarConexiones(ruta: string) {
  try {
    const c = await invoke<Conexiones>("conexiones", { ruta });
    if (ed.ruta !== ruta) return; // se abrió otra nota mientras tanto
    const lista = (el: HTMLElement, items: HTMLElement[], vacioTxt: string) => el.replaceChildren(...(items.length ? items : [vacio(vacioTxt)]));
    lista(salientes, c.salientes.map((e) => {
      const b = botonNota(e.ruta ?? e.destino, e.destino);
      if (!e.ruta) {
        b.classList.add("fantasma");
        b.title = `Crear «${e.destino}»`;
        b.onclick = () => seguirEnlace(e.destino); // nota inexistente: se crea al abrirla
      }
      return b;
    }), "Esta nota no enlaza a otras.");
    lista(enlaces, c.entrantes.map((r) => botonNota(r)), "Ninguna nota enlaza aquí.");
    lista(menciones, c.menciones.map((r) => botonNota(r)), "Sin menciones sueltas.");
    const vecinos = [
      ...c.salientes.map((e) => ({ ruta: e.ruta ?? e.destino, etiqueta: (e.ruta ?? e.destino).split("/").pop()!, existe: !!e.ruta })),
      ...c.entrantes.filter((r) => !c.salientes.some((e) => e.ruta === r)).map((r) => ({ ruta: r, etiqueta: r.split("/").pop()!, existe: true })),
    ];
    dibujarGrafo(grafo, ruta.split("/").pop()!, vecinos, (v) => (v.existe ? abrir(v.ruta) : seguirEnlace(v.ruta)));
  } catch {
    [salientes, enlaces, menciones].forEach((el) => el.replaceChildren());
  }
}

async function pintarEtiquetas() {
  try {
    const lista = await invoke<[string, number][]>("etiquetas");
    etiquetasEl.replaceChildren(...(lista.length ? lista.map(([tag, n]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "etiqueta";
      b.textContent = `#${tag}`;
      b.title = `${n} nota(s)`;
      b.addEventListener("click", () => {
        buscar.value = `#${tag}`;
        buscar.dispatchEvent(new Event("input"));
      });
      return b;
    }) : [vacio("Sin etiquetas. Escribe #tag en una nota.")]));
  } catch {
    etiquetasEl.replaceChildren();
  }
}

// ---- Versiones anteriores (snapshots en .history/) ----
const fechaHora = new Intl.DateTimeFormat("es", { dateStyle: "short", timeStyle: "short" });

async function pintarVersiones() {
  const ruta = ed.ruta;
  if (!ruta) return versiones.replaceChildren(vacio("Abre una nota."));
  try {
    const lista = await invoke<Version[]>("historial_nota", { ruta });
    versiones.replaceChildren(...(lista.length ? lista.map((v) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "nota";
      b.textContent = `${fechaHora.format(new Date(v.id))} · ${(v.bytes / 1024).toFixed(1)} KB`;
      b.addEventListener("click", () => verVersion(ruta, v.id));
      return b;
    }) : [vacio("Aún no hay versiones: se guardan solas ante cambios grandes o cada 5 min de edición.")]));
  } catch (e) {
    mostrarError(e);
  }
}

async function verVersion(ruta: string, id: number) {
  try {
    const texto = await invoke<string>("leer_version", { ruta, id });
    viendoVersion = id;
    bannerTexto.textContent = `Versión del ${fechaHora.format(new Date(id))} (solo lectura)`;
    banner.hidden = false;
    editor.hidden = true;
    lectura.hidden = false;
    lectura.innerHTML = renderizar(texto); // saneado con DOMPurify
  } catch (e) {
    mostrarError(e);
  }
}

function salirDeVersion() {
  if (viendoVersion === null) return;
  viendoVersion = null;
  banner.hidden = true;
}

$("version-volver").addEventListener("click", () => {
  salirDeVersion();
  fijarModo(leyendo);
});
$("version-restaurar").addEventListener("click", async () => {
  const ruta = ed.ruta;
  if (!ruta || viendoVersion === null) return;
  if (!confirm("¿Restaurar esta versión? La actual se guarda antes como versión anterior.")) return;
  try {
    await ed.guardar(); // no perder lo último escrito
    await invoke("restaurar_version", { ruta, id: viendoVersion });
    salirDeVersion();
    await abrir(ruta);
    pintarVersiones();
  } catch (e) {
    mostrarError(e);
  }
});
versionesPanel.addEventListener("toggle", () => versionesPanel.open && pintarVersiones());

function botonNota(ruta: string, texto = ruta) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "nota";
  b.textContent = texto;
  b.title = ruta;
  b.dataset.ruta = ruta;
  b.addEventListener("click", () => abrir(ruta));
  return b;
}

function construir(lista: string[]): Carpeta {
  const raiz: Carpeta = {};
  for (const ruta of lista) {
    const partes = ruta.split("/");
    let nodo = raiz;
    for (const p of partes.slice(0, -1)) nodo = (typeof nodo[p] === "object" ? nodo[p] : (nodo[p] = {})) as Carpeta;
    nodo[partes[partes.length - 1]] = ruta;
  }
  return raiz;
}

function pintar(nodo: Carpeta, prefijo = ""): HTMLUListElement {
  const ul = document.createElement("ul");
  const entradas = Object.entries(nodo).sort(([a, x], [b, y]) =>
    typeof x === typeof y ? a.localeCompare(b) : typeof x === "object" ? -1 : 1);
  for (const [nombre, valor] of entradas) {
    const li = document.createElement("li");
    if (typeof valor === "string") li.append(botonNota(valor, nombre));
    else {
      const ruta = prefijo + nombre;
      const det = document.createElement("details");
      det.open = !cerradas.has(ruta) || !!buscar.value; // al buscar se muestran todas
      det.addEventListener("toggle", () => (det.open ? cerradas.delete(ruta) : cerradas.add(ruta)));
      const sum = document.createElement("summary");
      sum.className = "carpeta";
      sum.textContent = nombre;
      det.append(sum, pintar(valor, ruta + "/"));
      li.append(det);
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

function pintarArbol() {
  const filtro = buscar.value.trim();
  const lista = filtro ? (resultados ?? rutas.filter((r) => r.toLowerCase().includes(filtro.toLowerCase()))) : rutas;
  arbol.replaceChildren(lista.length ? pintar(construir(lista)) : vacio(filtro ? "Sin coincidencias." : "Sin notas todavía."));
  marcarActiva(ed.ruta);
}

async function refrescarArbol() {
  try {
    rutas = await invoke<string[]>("listar_notas");
    pintarArbol();
    pintarEtiquetas();
  } catch (e) {
    mostrarError(e);
  }
}

function vacio(texto: string) {
  const p = document.createElement("p");
  p.className = "modulo-desc";
  p.textContent = texto;
  return p;
}

/** [[destino]] → ruta existente (exacta o por nombre, sin mayúsculas); si no existe, se crea como en Obsidian. */
async function seguirEnlace(destino: string) {
  const d = destino.toLowerCase();
  const ruta = rutas.find((r) => r.toLowerCase() === d) ?? rutas.find((r) => r.split("/").pop()!.toLowerCase() === d);
  if (ruta) return abrir(ruta);
  try {
    await invoke("crear_nota", { ruta: destino });
    await refrescarArbol();
    await abrir(destino);
  } catch (e) {
    mostrarError(e);
  }
}

lectura.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault(); // ningún enlace navega fuera de la app
  if (a.dataset.nota) seguirEnlace(a.dataset.nota);
});

modo.addEventListener("click", () => fijarModo(!leyendo));
vista.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === "e") {
    e.preventDefault();
    fijarModo(!leyendo);
  }
});
// Búsqueda: filtro instantáneo por ruta y, tras una pausa, búsqueda avanzada en Rust (#tag, "frase", dias:N).
let esperaBusqueda: number | undefined;
buscar.addEventListener("input", () => {
  resultados = null;
  pintarArbol();
  clearTimeout(esperaBusqueda);
  const q = buscar.value.trim();
  if (!q) return;
  esperaBusqueda = window.setTimeout(async () => {
    try {
      const r = await invoke<string[]>("buscar_notas", { consulta: q });
      if (buscar.value.trim() !== q) return;
      resultados = r;
      pintarArbol();
    } catch (e) {
      mostrarError(e);
    }
  }, 250);
});
autocompletarEnlaces(editor, () => rutas);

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

editor.addEventListener("input", () => {
  actualizarCandado();
  actualizarConteo();
});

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

// Asistente IA sobre la nota abierta (se envía la ruta; Rust lee y descifra la nota).
const iaBotones = document.querySelectorAll<HTMLButtonElement>(".ia-panel button");
const iaRespuesta = $("ia-respuesta");
const iaPregunta = $<HTMLInputElement>("ia-pregunta");

function preguntarIa(accion: string) {
  if (!ed.ruta) return;
  consultar(iaRespuesta, iaBotones, "ia_nota", { ruta: ed.ruta, accion, pregunta: iaPregunta.value });
}
document.querySelectorAll<HTMLButtonElement>(".ia-acciones > button").forEach((b) =>
  b.addEventListener("click", () => preguntarIa(b.dataset.accion!)));
$("ia-form").addEventListener("submit", (e) => {
  e.preventDefault();
  preguntarIa("preguntar");
});

window.addEventListener("syncromind:sincronizado", (e) => {
  const ruta = ed.ruta;
  if (ruta && !ed.sucio && (e as CustomEvent<{ recibidas: string[] }>).detail.recibidas.includes(ruta)) abrir(ruta);
});

export function montarBoveda() {
  refrescarArbol();
  if (ed.ruta) pintarConexiones(ed.ruta);
}
