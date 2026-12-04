// Bóveda al estilo Obsidian: explorador plegable con búsqueda, edición/lectura, [[enlaces]] y enlaces entrantes.
// Cifrado y hash ocurren en Rust. El texto se edita como texto plano; la lectura pasa por markdown.ts (saneado).
import { invoke } from "@tauri-apps/api/core";
import { confirmar } from "./confirmar";
import "./fuente";
import { menuIa } from "./menu-ia";
import { montarRedes } from "./redes";
import { prepararDocumento } from "./docs-ui";
import { nuevoDocumento } from "./documentos";
import { base64, fijarNotaAbierta } from "./chat";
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
const nuevaCarpeta = $<HTMLInputElement>("nueva-carpeta");
const eliminarNota = $<HTMLButtonElement>("eliminar-nota");
const formato = $("formato");
const formatoTitulo = $<HTMLSelectElement>("formato-titulo");
const formatoTag = $<HTMLInputElement>("formato-tag");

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
  const doc = prepararDocumento(editor, ed.ruta);
  if (doc === "hoja") leyendo = false; // la grilla es la vista de la hoja
  modo.disabled = !ed.ruta || doc === "hoja";
  editor.hidden = leyendo || doc === "hoja";
  formato.hidden = leyendo || !ed.ruta || doc === "hoja";
  lectura.hidden = !leyendo;
  if (leyendo) lectura.innerHTML = renderizar(editor.value); // saneado con DOMPurify
  salirDeVersion();
}

async function abrir(ruta: string) {
  cifrado.hidden = true;
  ocultarCandado();
  const nota = await ed.abrir(ruta);
  const actual = ed.ruta ?? ruta;
  fijarNotaAbierta(ed.ruta);
  tituloNota.textContent = actual;
  tituloInline.textContent = actual.split("/").pop()!;
  marcarActiva(ed.ruta);
  iaBotones.forEach((b) => (b.disabled = !nota));
  iaRespuesta.hidden = true;
  modo.disabled = !nota;
  eliminarNota.disabled = !nota;
  formato.hidden = !nota || leyendo;
  if (!nota) prepararDocumento(editor, null);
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
    $("tags-existentes").replaceChildren(...lista.map(([tag]) => new Option(`#${tag}`)));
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
      const n = document.createElement("span");
      n.textContent = nombre;
      const borrar = document.createElement("button");
      borrar.type = "button";
      borrar.className = "carpeta-borrar";
      borrar.textContent = "×";
      borrar.title = `Eliminar la carpeta «${ruta}»`;
      borrar.setAttribute("aria-label", borrar.title);
      borrar.addEventListener("click", (e) => {
        e.preventDefault(); // no plegar la carpeta
        e.stopPropagation();
        borrarCarpeta(ruta);
      });
      sum.append(n, borrar);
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
    const carpetas = new Set(rutas.flatMap((r) => r.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
    $("carpetas-existentes").replaceChildren(...[...carpetas].sort().map((c) => new Option(c)));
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

/** [[nota#sección]]: lleva al título con ese texto (en lectura o en edición). */
function irASeccion(seccion: string) {
  const s = seccion.trim().toLowerCase();
  if (leyendo) {
    const h = [...lectura.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((x) => x.textContent!.trim().toLowerCase() === s);
    return h?.scrollIntoView({ block: "start" });
  }
  const lineas = editor.value.split("\n");
  const i = lineas.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s+/, "").trim().toLowerCase() === s);
  if (i < 0) return;
  const pos = lineas.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
  editor.focus();
  editor.setSelectionRange(pos, pos + lineas[i].length);
  editor.scrollTop = (i / lineas.length) * editor.scrollHeight - 40;
}

/** [[destino]] → ruta existente (exacta o por nombre, sin mayúsculas); si no existe, se crea como en Obsidian. */
async function seguirEnlace(destino: string, seccion?: string) {
  const d = destino.toLowerCase();
  const ruta = rutas.find((r) => r.toLowerCase() === d) ?? rutas.find((r) => r.split("/").pop()!.toLowerCase() === d);
  if (ruta) {
    await abrir(ruta);
    if (seccion) irASeccion(seccion);
    return;
  }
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
  if (a.dataset.nota) seguirEnlace(a.dataset.nota, a.dataset.seccion);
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
  const carpeta = nuevaCarpeta.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const titulo = nuevaRuta.value.trim().replace(/\\/g, "/");
  const ruta = carpeta ? `${carpeta}/${titulo}` : titulo;
  try {
    await invoke<string>("crear_nota", { ruta });
    const tipo = (document.getElementById("nueva-tipo") as HTMLSelectElement).value as "" | "hoja" | "presentacion";
    if (tipo) await invoke("guardar_nota", { ruta, contenido: nuevoDocumento(tipo, titulo.split("/").pop()!) });
    nuevaRuta.value = "";
    nuevaCarpeta.value = "";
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

const aplicarFila = $("ia-aplicar-fila");
let propuesta: { ruta: string; texto: string } | null = null;

async function preguntarIa(accion: string) {
  const ruta = ed.ruta;
  if (!ruta) return;
  aplicarFila.hidden = true;
  iaBotones.forEach((b) => (b.disabled = true)); // ya ocupado mientras se guarda
  iaRespuesta.classList.add("pensando");
  await ed.guardar(); // la IA lee lo último escrito
  const t = await consultar(iaRespuesta, iaBotones, "ia_nota", { ruta, accion, pregunta: iaPregunta.value });
  // MEJORAR / DAR FORMATO proponen un texto nuevo: se aplica solo si el usuario lo pide.
  propuesta = t && (accion === "mejorar" || accion === "formato") ? { ruta, texto: t } : null;
  aplicarFila.hidden = !propuesta;
}
$("ia-aplicar").addEventListener("click", () => {
  if (!propuesta || propuesta.ruta !== ed.ruta) return;
  fijarModo(false);
  escribir(0, editor.value.length, propuesta.texto); // como si se tecleara: Ctrl+Z lo deshace
  propuesta = null;
  aplicarFila.hidden = true;
});

// ---- Importar foto de apuntes o PDF → nota con el texto (Gemini) ----
const importarArchivo = $<HTMLInputElement>("importar-archivo");
const importarEstado = $("importar-estado");
$("importar").addEventListener("click", () => importarArchivo.click());
importarArchivo.addEventListener("change", async () => {
  const f = importarArchivo.files?.[0];
  importarArchivo.value = "";
  if (!f) return;
  const boton = $<HTMLButtonElement>("importar");
  boton.disabled = true;
  importarEstado.hidden = false;
  importarEstado.textContent = `Leyendo «${f.name}» con IA… (puede tardar)`;
  try {
    const ruta = await invoke<string>("importar_archivo", { nombre: f.name, mime: f.type || "application/octet-stream", datos: await base64(f) });
    importarEstado.textContent = `Listo: ${ruta}`;
    await refrescarArbol();
    await abrir(ruta);
  } catch (e) {
    importarEstado.textContent = String(e);
  } finally {
    boton.disabled = false;
  }
});
document.querySelectorAll<HTMLButtonElement>(".ia-acciones > button").forEach((b) =>
  b.addEventListener("click", () => preguntarIa(b.dataset.accion!)));
$("ia-form").addEventListener("submit", (e) => {
  e.preventDefault();
  preguntarIa("preguntar");
});

window.addEventListener("syncromind:sincronizado", (e) => {
  const { recibidas, borradas } = (e as CustomEvent<{ recibidas: string[]; borradas: string[] }>).detail;
  const ruta = ed.ruta;
  if (ruta && borradas.includes(ruta)) cerrarNota(); // la borraron en el otro dispositivo
  else if (ruta && !ed.sucio && recibidas.includes(ruta)) abrir(ruta);
  if (!vista.hidden) refrescarArbol();
});

// ---- Eliminar para siempre (con aviso) ----
function cerrarNota() {
  ed.cerrar();
  fijarNotaAbierta(null);
  tituloNota.textContent = "Selecciona o crea una nota";
  tituloInline.textContent = "";
  [modo, eliminarNota, ...iaBotones].forEach((b) => (b.disabled = true));
  formato.hidden = true;
  cifrado.hidden = true;
  ocultarCandado();
  fijarModo(false);
  actualizarConteo();
  [salientes, enlaces, menciones, versiones].forEach((el) => el.replaceChildren());
  grafo.replaceChildren();
}

const AVISO = "Se perderá para siempre, junto con todas sus versiones anteriores, y no se puede deshacer. Si tienes dispositivos vinculados, también se borrará en ellos.";

eliminarNota.addEventListener("click", async () => {
  const ruta = ed.ruta;
  if (!ruta || !(await confirmar(`¿Eliminar «${ruta.split("/").pop()}»?`, AVISO))) return;
  try {
    cerrarNota();
    await ed.guardar(); // espera un guardado en curso para que no vuelva a crear la nota
    await invoke("eliminar_nota", { ruta });
  } catch (e) {
    mostrarError(e);
  }
  await refrescarArbol();
});

async function borrarCarpeta(carpeta: string) {
  const n = rutas.filter((r) => r.startsWith(carpeta + "/")).length;
  if (!(await confirmar(`¿Eliminar la carpeta «${carpeta}»?`, `Se eliminarán ${n} nota(s). ${AVISO}`))) return;
  try {
    if (ed.ruta?.startsWith(carpeta + "/")) {
      cerrarNota();
      await ed.guardar();
    }
    await invoke<number>("eliminar_carpeta", { carpeta });
  } catch (e) {
    mostrarError(e);
  }
  await refrescarArbol();
}

// ---- Barra de formato: Markdown sin tener que saberlo ----
/** Reemplaza [ini, fin) por `texto` como si se tecleara (deja deshacer con Ctrl+Z y dispara el autoguardado). */
function escribir(ini: number, fin: number, texto: string) {
  editor.focus();
  editor.setSelectionRange(ini, fin);
  document.execCommand("insertText", false, texto);
}

function envolver(marca: string, cierre = marca) {
  const { selectionStart: a, selectionEnd: b, value } = editor;
  const sel = value.slice(a, b);
  if (sel.startsWith(marca) && sel.endsWith(cierre) && sel.length >= marca.length + cierre.length) {
    escribir(a, b, sel.slice(marca.length, -cierre.length)); // quitar
    return editor.setSelectionRange(a, b - marca.length - cierre.length);
  }
  escribir(a, b, marca + sel + cierre);
  editor.setSelectionRange(a + marca.length, b + marca.length);
}

/** Líneas que toca la selección: [inicio, fin). */
function lineas() {
  const { selectionStart: a, selectionEnd: b, value } = editor;
  const ini = value.lastIndexOf("\n", a - 1) + 1;
  const f = value.indexOf("\n", b);
  return [ini, f < 0 ? value.length : f] as const;
}

/** Pone o quita `prefijo` en cada línea seleccionada (lista, tarea, cita). */
function alternarLinea(prefijo: string) {
  const [ini, fin] = lineas();
  const ls = editor.value.slice(ini, fin).split("\n");
  const todas = ls.every((l) => l.startsWith(prefijo));
  const nuevo = ls.map((l) => (todas ? l.slice(prefijo.length) : prefijo + l.replace(/^(- \[[ x]\] |- |> )/, ""))).join("\n");
  escribir(ini, fin, nuevo);
}

function estiloTitulo(prefijo: string) {
  const [ini, fin] = lineas();
  escribir(ini, fin, editor.value.slice(ini, fin).split("\n").map((l) => prefijo + l.replace(/^#{1,6} /, "")).join("\n"));
}

function reflejarTitulo() {
  const [ini] = lineas();
  const m = editor.value.slice(ini).match(/^(#{1,3}) /);
  formatoTitulo.value = m ? m[1] + " " : "";
}

formato.addEventListener("mousedown", (e) => {
  if ((e.target as HTMLElement).closest("button")) e.preventDefault(); // conserva la selección del editor
});
formato.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
  if (!ed.ruta) return;
  const { envolver: m, cierre, linea, insertar } = b.dataset;
  if (m) envolver(m, cierre);
  else if (linea) alternarLinea(linea);
  else if (insertar) escribir(editor.selectionStart, editor.selectionEnd, insertar.replace(/\\n/g, "\n"));
}));
formatoTitulo.addEventListener("change", () => ed.ruta && estiloTitulo(formatoTitulo.value));
for (const ev of ["keyup", "mouseup"]) editor.addEventListener(ev, reflejarTitulo);

formatoTag.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const tag = formatoTag.value.trim().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_/-]/gu, "");
  formatoTag.value = "";
  if (!tag || !ed.ruta) return;
  const pos = editor.selectionEnd;
  const antes = editor.value[pos - 1];
  escribir(pos, pos, `${antes && !/\s/.test(antes) ? " " : ""}#${tag} `);
});

editor.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const marca = e.shiftKey ? { h: ["==", "=="] }[k] : { b: ["**", "**"], i: ["*", "*"], u: ["<u>", "</u>"] }[k];
  if (marca) {
    e.preventDefault();
    envolver(marca[0], marca[1]);
  }
});

// Clic derecho sobre una selección: preguntarle a la IA (en edición o en lectura).
menuIa(editor, () => ed.ruta, () => editor.value.slice(editor.selectionStart, editor.selectionEnd), () => {
  const [a, b, ruta] = [editor.selectionStart, editor.selectionEnd, ed.ruta];
  return (texto) => ed.ruta === ruta && escribir(a, b, texto);
});
menuIa(lectura, () => ed.ruta, () => {
  const s = getSelection();
  return s && lectura.contains(s.anchorNode) ? s.toString() : "";
});

// ---- Redes de ideas: el lienzo reemplaza al editor mientras está abierto ----
const redesBoton = document.getElementById("redes-abrir") as HTMLButtonElement;
function mostrarRedes(si: boolean) {
  document.getElementById("vista-boveda")!.classList.toggle("con-red", si);
  document.getElementById("redes")!.hidden = !si;
  redesBoton.setAttribute("aria-pressed", String(si));
  if (si) invoke<string[]>("listar_notas").then((n) => montarRedes(n, (ruta) => { mostrarRedes(false); abrir(ruta); }));
}
redesBoton.addEventListener("click", () => mostrarRedes(redesBoton.getAttribute("aria-pressed") !== "true"));
document.getElementById("redes-cerrar")!.addEventListener("click", () => mostrarRedes(false));

let pendiente: string | null = null;

/** Abre una nota desde otra sección (p. ej. el panel del Inicio). Si no existe, la crea vacía. */
export async function abrirEnBoveda(ruta: string) {
  const notas = await invoke<string[]>("listar_notas");
  if (!notas.includes(ruta)) {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    await invoke("crear_nota", { ruta, plantilla: null, fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` });
  }
  pendiente = ruta;
  location.hash = "boveda";
}

export function montarBoveda() {
  refrescarArbol();
  if (pendiente) { mostrarRedes(false); abrir(pendiente); }
  else if (ed.ruta) pintarConexiones(ed.ruta);
  pendiente = null;
}
