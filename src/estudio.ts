// Estudio: nota activa a la izquierda, cronómetro a la derecha. El tiempo y el bloqueo los decide Rust;
// aquí solo se dibuja. Al llegar a cero: parpadeo ámbar, nota al 20 % e ineditable hasta resolver el micro-reto.
import { invoke } from "@tauri-apps/api/core";
import { crearEditor } from "./editor";

interface Vista {
  restante_ms: number;
  total_ms: number;
  activo: boolean;
  bloqueado: boolean;
  reto: string | null;
  nota: string | null;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const seccion = $("vista-estudio");
const select = $<HTMLSelectElement>("estudio-select");
const editor = $<HTMLTextAreaElement>("estudio-editor");
const reloj = document.getElementById("reloj")!;
const arco = document.getElementById("arco")!;
const tiempo = $("tiempo");
const minutos = $<HTMLInputElement>("minutos");
const iniciar = $<HTMLButtonElement>("iniciar");
const cancelar = $<HTMLButtonElement>("cancelar");
const reto = $<HTMLFormElement>("reto");
const retoTexto = $("reto-texto");
const retoCodigo = $<HTMLInputElement>("reto-codigo");
const msg = $("estudio-msg");

const CIRC = 2 * Math.PI * 54;
let fin = 0;
let total = 1;
let tic: number | undefined;
let preGuardado = false;
let bloqueadoAntes = false;

const mostrar = (texto: unknown) => (msg.textContent = texto ? String(texto) : "");
const ed = crearEditor(editor, { guardado: () => mostrar(""), error: mostrar });

function dibujar(restante: number, tot: number) {
  const s = Math.ceil(Math.max(restante, 0) / 1000);
  tiempo.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  arco.style.strokeDashoffset = String(CIRC * (1 - Math.max(restante, 0) / tot));
}

function minutosElegidos() {
  return Math.min(120, Math.max(1, Math.round(Number(minutos.value)) || 25));
}

function pintar(v: Vista) {
  seccion.classList.toggle("bloqueado", v.bloqueado);
  editor.disabled = v.bloqueado || !ed.ruta;
  select.disabled = v.activo || v.bloqueado;
  minutos.disabled = v.activo || v.bloqueado;
  iniciar.hidden = v.activo || v.bloqueado;
  cancelar.hidden = !v.activo;
  reto.hidden = !v.bloqueado;
  retoTexto.textContent = v.reto ?? "";
  if (v.bloqueado && !bloqueadoAntes) {
    reloj.classList.add("parpadeo"); // una sola vez, en ámbar
    retoCodigo.focus();
  }
  bloqueadoAntes = v.bloqueado;

  clearInterval(tic);
  if (v.activo) {
    total = v.total_ms;
    fin = performance.now() + v.restante_ms;
    preGuardado = false;
    tic = window.setInterval(avanzar, 250);
    dibujar(v.restante_ms, total);
  } else if (v.bloqueado) dibujar(0, 1);
  else dibujar(minutosElegidos() * 60000, minutosElegidos() * 60000);
}

async function avanzar() {
  const restante = fin - performance.now();
  if (restante < 1500 && !preGuardado) {
    preGuardado = true;
    ed.guardar(); // guarda antes de que Rust bloquee la Bóveda
  }
  if (restante > 0) return dibujar(restante, total);
  clearInterval(tic);
  dibujar(0, total);
  await sincronizar();
}

async function sincronizar() {
  try {
    pintar(await invoke<Vista>("estado_estudio"));
  } catch (e) {
    mostrar(e);
  }
}

async function refrescarNotas(v: Vista) {
  const rutas = await invoke<string[]>("listar_notas");
  const vacia = new Option("— sin nota —", "");
  select.replaceChildren(vacia, ...rutas.map((r) => new Option(r, r)));
  select.value = ed.ruta ?? v.nota ?? "";
}

function etiquetaLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

reloj.addEventListener("animationend", () => reloj.classList.remove("parpadeo"));
minutos.addEventListener("input", () => dibujar(minutosElegidos() * 60000, minutosElegidos() * 60000));

select.addEventListener("change", async () => {
  if (!select.value) return;
  const nota = await ed.abrir(select.value);
  editor.disabled = !nota;
  if (!nota) select.value = ed.ruta ?? "";
});

iniciar.addEventListener("click", async () => {
  try {
    mostrar("");
    pintar(await invoke<Vista>("iniciar_estudio", { nota: ed.ruta, minutos: minutosElegidos() }));
  } catch (e) {
    mostrar(e);
  }
});

cancelar.addEventListener("click", async () => {
  try {
    pintar(await invoke<Vista>("cancelar_estudio"));
  } catch (e) {
    mostrar(e);
  }
});

reto.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const ruta = await invoke<string>("resolver_reto", { codigo: retoCodigo.value, etiqueta: etiquetaLocal() });
    retoCodigo.value = "";
    await sincronizar();
    await ed.guardar(); // reintenta lo que no se pudo guardar durante el bloqueo
    mostrar(`Sesión registrada en ${ruta}`);
  } catch (err) {
    mostrar(err);
    retoCodigo.select();
  }
});

export async function montarEstudio() {
  try {
    const v = await invoke<Vista>("estado_estudio");
    pintar(v);
    if (!v.bloqueado) await refrescarNotas(v);
  } catch (e) {
    mostrar(e);
  }
}
