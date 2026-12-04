// Anotador estilo Notion (páginas + editor por bloques) con Pomodoro. El tiempo y el bloqueo los decide Rust;
// aquí solo se dibuja. El Pomodoro se encoge a un widget al activarse y vuelve grande al bloquearse:
// parpadeo ámbar, página al 20 % e ineditable hasta resolver el micro-reto.
import { invoke } from "@tauri-apps/api/core";
import { crearBloques } from "./bloques";
import { confirmar } from "./confirmar";
import "./fuente";
import { menuIa } from "./menu-ia";
import { fijarNotaAbierta } from "./chat";
import { montarPizarra } from "./pizarra";
import { crearEditor } from "./editor";

interface Vista {
  restante_ms: number;
  total_ms: number;
  activo: boolean;
  bloqueado: boolean;
  reto: string | null;
  reto_ia: boolean;
  nota: string | null;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const seccion = $("vista-estudio");
const paginas = $("paginas");
const formPagina = $<HTMLFormElement>("nueva-pagina");
const nuevaPagina = $<HTMLInputElement>("nueva-pagina-ruta");
const paginaRuta = $("pagina-ruta");
const paginaTitulo = $("pagina-titulo");
const paginaVacia = $("pagina-vacia");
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
const retoBoton = reto.querySelector<HTMLButtonElement>("button")!;
const msg = $("estudio-msg");

const CIRC = 2 * Math.PI * 54;
let fin = 0;
let total = 1;
let tic: number | undefined;
let preGuardado = false;
let bloqueadoAntes = false;

const mostrar = (texto: unknown) => (msg.textContent = texto ? String(texto) : "");
const ed = crearEditor(editor, { guardado: () => mostrar(""), error: mostrar });
const bloques = crearBloques($("bloques"), editor, $("propiedades"));
const plantilla = $<HTMLSelectElement>("plantilla");
let bloqueado = false;
$("bloques").addEventListener("focusout", () => ed.guardar());
menuIa($("bloques"), () => (bloqueado ? null : ed.ruta), () => bloques.seleccion(), () => bloques.capturar());

// Pizarra: reemplaza la página mientras está abierta.
const pizarraBoton = $<HTMLButtonElement>("pizarra-boton");
const pizarra = montarPizarra($<HTMLCanvasElement>("pizarra-lienzo"), $("pizarra-controles"), $("pizarra-salida"));
pizarraBoton.addEventListener("click", () => {
  const abierta = pizarraBoton.getAttribute("aria-pressed") !== "true";
  pizarraBoton.setAttribute("aria-pressed", String(abierta));
  pizarraBoton.textContent = abierta ? "VOLVER A LA PÁGINA" : "PIZARRA";
  $("pizarra").hidden = !abierta;
  document.querySelector<HTMLElement>(".pagina")!.hidden = abierta;
  if (abierta) pizarra.ajustar();
});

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
  seccion.classList.toggle("activo", v.activo); // Pomodoro compacto mientras corre
  bloqueado = v.bloqueado;
  eliminarPagina.hidden = !ed.ruta || bloqueado;
  bloques.fijarEditable(!v.bloqueado && !!ed.ruta);
  minutos.disabled = v.activo || v.bloqueado;
  iniciar.hidden = v.activo || v.bloqueado;
  cancelar.hidden = !v.activo;
  reto.hidden = !v.bloqueado;
  retoTexto.textContent = v.reto ?? "";
  // Pregunta de repaso de la IA: respuesta libre; cuenta aritmética: código numérico.
  retoCodigo.inputMode = v.reto_ia ? "text" : "numeric";
  retoCodigo.placeholder = v.reto_ia ? "Tu respuesta" : "Código";
  retoCodigo.classList.toggle("respuesta-libre", v.reto_ia);
  const recienBloqueado = v.bloqueado && !bloqueadoAntes;
  bloqueadoAntes = v.bloqueado;
  if (recienBloqueado) {
    reloj.classList.add("parpadeo"); // una sola vez, en ámbar
    retoCodigo.focus();
    if (!v.reto_ia && v.nota) prepararRetoIa();
  }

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

/** Pide a la IA una pregunta de repaso sobre la nota; si no responde, se queda la cuenta. */
async function prepararRetoIa() {
  mostrar("Preparando una pregunta de repaso sobre tu nota…");
  try {
    pintar(await invoke<Vista>("preparar_reto_ia"));
  } catch {
    /* la cuenta aritmética sigue siendo válida */
  }
  mostrar("");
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

async function abrirPagina(ruta: string) {
  const nota = await ed.abrir(ruta);
  const actual = ed.ruta;
  fijarNotaAbierta(actual);
  paginaVacia.hidden = !!actual;
  paginaRuta.textContent = actual ? actual.split("/").slice(0, -1).join(" / ") : "";
  paginaTitulo.textContent = actual ? actual.split("/").pop()! : "Sin página";
  $("propiedades").hidden = !actual;
  eliminarPagina.hidden = !actual || bloqueado;
  bloques.cargar();
  bloques.fijarEditable(!!nota && !bloqueado);
  paginas.querySelectorAll<HTMLButtonElement>(".nota").forEach((b) => b.classList.toggle("activa", b.dataset.ruta === actual));
  if (nota) (document.querySelector<HTMLElement>("#bloques .texto") ?? null)?.focus();
}

async function refrescarPlantillas() {
  const lista = await invoke<string[]>("listar_plantillas");
  const elegida = plantilla.value;
  plantilla.replaceChildren(new Option("Página vacía", ""), ...lista.map((p) => new Option(`Plantilla: ${p}`, p)));
  plantilla.value = lista.includes(elegida) ? elegida : "";
}

async function refrescarPaginas() {
  await refrescarPlantillas().catch(() => {}); // crea las de base la primera vez
  const rutas = await invoke<string[]>("listar_notas");
  paginas.replaceChildren(...rutas.map((r) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "nota pagina-enlace";
    b.dataset.ruta = r;
    b.title = r;
    const nombre = document.createElement("span");
    nombre.textContent = r.split("/").pop()!;
    const carpeta = document.createElement("small");
    carpeta.textContent = r.split("/").slice(0, -1).join(" / ");
    b.append(nombre, carpeta);
    b.classList.toggle("activa", r === ed.ruta);
    b.addEventListener("click", () => abrirPagina(r));
    return b;
  }));
}

function etiquetaLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

reloj.addEventListener("animationend", () => reloj.classList.remove("parpadeo"));
minutos.addEventListener("input", () => dibujar(minutosElegidos() * 60000, minutosElegidos() * 60000));

// Nueva página: sin carpeta, va a «Anotador/».
formPagina.addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombre = nuevaPagina.value.trim().replace(/\\/g, "/");
  const ruta = nombre.includes("/") ? nombre : `Anotador/${nombre}`;
  try {
    const p = (n: number) => String(n).padStart(2, "0");
    const d = new Date();
    await invoke("crear_nota", { ruta, plantilla: plantilla.value || null, fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` });
    nuevaPagina.value = "";
    await refrescarPaginas();
    await abrirPagina(ruta);
  } catch (err) {
    mostrar(err);
  }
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
  retoBoton.disabled = true;
  if (!retoCodigo.inputMode.startsWith("n")) mostrar("Comprobando tu respuesta…");
  try {
    const ruta = await invoke<string>("resolver_reto", { codigo: retoCodigo.value, etiqueta: etiquetaLocal() });
    retoCodigo.value = "";
    await sincronizar();
    await ed.guardar(); // reintenta lo que no se pudo guardar durante el bloqueo
    mostrar(`Sesión registrada en ${ruta}`);
  } catch (err) {
    mostrar(err);
    await sincronizar(); // si la IA falló, el reto vuelve a ser la cuenta
    retoCodigo.select();
  } finally {
    retoBoton.disabled = false;
  }
});

window.addEventListener("syncromind:sincronizado", (e) => {
  const { recibidas, borradas } = (e as CustomEvent<{ recibidas: string[]; borradas: string[] }>).detail;
  const ruta = ed.ruta;
  if (ruta && borradas.includes(ruta)) cerrarPagina();
  else if (ruta && !ed.sucio && !bloqueado && recibidas.includes(ruta)) abrirPagina(ruta);
  if (!bloqueado && !seccion.hidden) refrescarPaginas().catch(mostrar);
});

const eliminarPagina = $<HTMLButtonElement>("eliminar-pagina");

function cerrarPagina() {
  ed.cerrar();
  fijarNotaAbierta(null);
  paginaVacia.hidden = false;
  paginaRuta.textContent = "";
  paginaTitulo.textContent = "Sin página";
  $("propiedades").hidden = true;
  eliminarPagina.hidden = true;
  bloques.cargar();
  bloques.fijarEditable(false);
}

eliminarPagina.addEventListener("click", async () => {
  const ruta = ed.ruta;
  if (!ruta || bloqueado) return;
  const ok = await confirmar(`¿Eliminar «${ruta.split("/").pop()}»?`,
    "Se perderá para siempre, junto con todas sus versiones anteriores, y no se puede deshacer. Si tienes dispositivos vinculados, también se borrará en ellos.");
  if (!ok) return;
  try {
    cerrarPagina();
    await ed.guardar(); // espera un guardado en curso para que no vuelva a crear la página
    await invoke("eliminar_nota", { ruta });
    await refrescarPaginas();
  } catch (err) {
    mostrar(err);
  }
});

export async function montarEstudio() {
  try {
    const v = await invoke<Vista>("estado_estudio");
    pintar(v);
    if (!v.bloqueado) await refrescarPaginas();
  } catch (e) {
    mostrar(e);
  }
}
