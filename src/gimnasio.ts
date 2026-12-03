// Gimnasio: tarjetas por ejercicio con barra de carga (azul acero) y objetivo de sobrecarga (ámbar),
// descanso entre series, esfuerzo RIR/RPE, historial con récords (PR) y rutinas.
// Los datos y su validación viven en Rust; aquí solo se pinta con textContent / atributos (sin HTML).
import { invoke } from "@tauri-apps/api/core";
import { consultar } from "./ia";

interface Registro { fecha: string; series: number; reps: number; peso: number; rir?: number; rpe?: number }
interface Ejercicio { nombre: string; enfoque: string; objetivo: number; registros: Registro[] }
interface Rutina { nombre: string; ejercicios: string[] }
interface Bitacora { ejercicios: Ejercicio[]; rutinas: Rutina[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const lista = $("ejercicios");
const plantilla = $<HTMLTemplateElement>("tpl-ejercicio");
const nuevo = $<HTMLFormElement>("nuevo-ejercicio");
const msg = $("gim-msg");
const rutinaSel = $<HTMLSelectElement>("rutina-sel");
const rutinaForm = $<HTMLFormElement>("rutina-form");
const descansoSeg = $<HTMLSelectElement>("descanso-seg");
const SVG = "http://www.w3.org/2000/svg";

const kg = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
const tonelaje = (r: Registro) => r.series * r.reps * r.peso;
const mostrar = (t: unknown) => (msg.textContent = t ? String(t) : "");
const abiertos = new Set<string>(); // tarjetas con el historial desplegado
let bitacora: Bitacora = { ejercicios: [], rutinas: [] };

function fechaLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Porcentajes de la barra: relleno hasta el último tonelaje y marca del objetivo, con 15 % de margen. */
export function escala(ultimo: number, objetivo: number) {
  const tope = Math.max(ultimo, objetivo) * 1.15 || 1;
  return { relleno: (ultimo / tope) * 100, marca: (objetivo / tope) * 100, superado: ultimo >= objetivo && ultimo > 0 };
}

/** Récords: mejor peso y mejor tonelaje; `nuevo` = el último registro superó a todos los anteriores. */
export function records(registros: Registro[]) {
  if (!registros.length) return null;
  const mejor = (f: (r: Registro) => number, rs: Registro[]) => rs.reduce((a, b) => (f(b) > f(a) ? b : a));
  const peso = mejor((r) => r.peso, registros);
  const ton = mejor(tonelaje, registros);
  const previos = registros.slice(0, -1);
  const ult = registros[registros.length - 1];
  const nuevo = previos.length > 0 && (ult.peso > Math.max(...previos.map((r) => r.peso)) || tonelaje(ult) > Math.max(...previos.map(tonelaje)));
  return { peso, ton, nuevo };
}

const esfuerzo = (r: Registro) => (r.rir !== undefined ? `RIR ${r.rir}` : r.rpe !== undefined ? `RPE ${r.rpe}` : "");

async function llamar(cmd: string, args: Record<string, unknown>) {
  try {
    pintar(await invoke<Bitacora>(cmd, args));
    mostrar("");
    return true;
  } catch (e) {
    mostrar(e);
    return false;
  }
}

// ---- Descanso entre series: barra azul acero que pasa a ámbar al terminar ----
let finDescanso = 0;
let totalDescanso = 1;
let ticDescanso: number | undefined;
const descanso = $("descanso");
descansoSeg.value = localStorage.getItem("syncromind.descanso") ?? "90"; // preferencia, no es un dato sensible
descansoSeg.addEventListener("change", () => localStorage.setItem("syncromind.descanso", descansoSeg.value));

function iniciarDescanso() {
  totalDescanso = Number(descansoSeg.value) * 1000;
  finDescanso = performance.now() + totalDescanso;
  descanso.hidden = false;
  descanso.classList.remove("terminado");
  clearInterval(ticDescanso);
  ticDescanso = window.setInterval(tickDescanso, 200);
  tickDescanso();
}

function tickDescanso() {
  const resta = Math.max(0, finDescanso - performance.now());
  const s = Math.ceil(resta / 1000);
  $("descanso-tiempo").textContent = resta > 0 ? `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : "¡SIGUIENTE SERIE!";
  $("descanso-relleno").style.width = `${(1 - resta / totalDescanso) * 100}%`;
  if (resta <= 0) {
    clearInterval(ticDescanso);
    descanso.classList.add("terminado"); // fin del temporizador → ámbar
  }
}

$("descanso-saltar").addEventListener("click", () => {
  clearInterval(ticDescanso);
  descanso.hidden = true;
});

// ---- Evolución del tonelaje (últimos 10 registros) ----
function dibujarEvolucion(svg: SVGSVGElement, registros: Registro[], pr: Registro | undefined) {
  const rs = registros.slice(-10);
  if (rs.length < 2) return svg.replaceChildren();
  const [min, max] = [Math.min(...rs.map(tonelaje)), Math.max(...rs.map(tonelaje))];
  const pts = rs.map((r, i) => [10 + (i * 280) / (rs.length - 1), 52 - ((tonelaje(r) - min) / (max - min || 1)) * 44] as const);
  const linea = document.createElementNS(SVG, "polyline");
  linea.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
  linea.setAttribute("class", "evolucion-linea");
  svg.setAttribute("aria-label", `Evolución del tonelaje: ${rs.map((r) => kg.format(tonelaje(r))).join(", ")} kg`);
  svg.replaceChildren(linea, ...pts.map(([x, y], i) => {
    const c = document.createElementNS(SVG, "circle");
    c.setAttribute("cx", String(x));
    c.setAttribute("cy", String(y));
    c.setAttribute("r", "3");
    c.setAttribute("class", rs[i] === pr ? "evolucion-punto pr" : "evolucion-punto");
    return c;
  }));
}

function tarjeta(ej: Ejercicio) {
  const li = (plantilla.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  const q = <T extends Element>(s: string) => li.querySelector(s) as T;
  const ultimo = ej.registros[ej.registros.length - 1];
  const t = ultimo ? tonelaje(ultimo) : 0;
  const e = escala(t, ej.objetivo);
  const rec = records(ej.registros);

  const toggle = q<HTMLButtonElement>(".ej-toggle");
  toggle.textContent = ej.nombre;
  q<HTMLElement>(".pr").hidden = !rec?.nuevo; // récord recién superado → ámbar
  q(".ej-enfoque").textContent = ej.enfoque;
  q(".ej-cifras").textContent = `${kg.format(t)} / ${kg.format(ej.objetivo)} KG`;
  const carga = q<HTMLElement>(".carga");
  carga.setAttribute("aria-valuemax", String(ej.objetivo));
  carga.setAttribute("aria-valuenow", String(t));
  carga.setAttribute("aria-label", `${ej.nombre}: último tonelaje ${kg.format(t)} kg de ${kg.format(ej.objetivo)} kg objetivo`);
  q<HTMLElement>(".carga-relleno").style.width = `${e.relleno}%`;
  q<HTMLElement>(".carga-objetivo").style.left = `${e.marca}%`;
  li.classList.toggle("superado", e.superado);

  // Historial (últimas 5 sesiones), récords y evolución al desplegar.
  const detalle = q<HTMLElement>(".ej-detalle");
  const abrir = (si: boolean) => {
    detalle.hidden = !si;
    toggle.setAttribute("aria-expanded", String(si));
    if (si) abiertos.add(ej.nombre);
    else abiertos.delete(ej.nombre);
  };
  toggle.addEventListener("click", () => abrir(!!detalle.hidden));
  q(".ej-prs").textContent = rec
    ? `PR peso: ${kg.format(rec.peso.peso)} kg (${rec.peso.fecha}) · PR tonelaje: ${kg.format(tonelaje(rec.ton))} kg (${rec.ton.fecha})`
    : "Todavía sin registros.";
  q(".ej-historial").replaceChildren(...ej.registros.slice(-5).reverse().map((r) => {
    const item = document.createElement("li");
    item.textContent = `${r.fecha} · ${r.series}×${r.reps}×${kg.format(r.peso)} kg = ${kg.format(tonelaje(r))} kg${esfuerzo(r) ? ` · ${esfuerzo(r)}` : ""}`;
    return item;
  }));
  dibujarEvolucion(q<SVGSVGElement>(".evolucion"), ej.registros, rec?.ton);
  abrir(abiertos.has(ej.nombre));

  const form = q<HTMLFormElement>(".ej-registro");
  const campos = form.elements as HTMLFormControlsCollection & Record<"series" | "reps" | "peso" | "esfuerzo", HTMLInputElement> & { tipo: HTMLSelectElement };
  if (ultimo) {
    campos.series.value = String(ultimo.series);
    campos.reps.value = String(ultimo.reps);
    campos.peso.value = String(ultimo.peso);
    if (ultimo.rpe !== undefined) campos.tipo.value = "rpe";
  }
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const valor = campos.esfuerzo.value === "" ? undefined : Number(campos.esfuerzo.value);
    const serie = {
      series: Number(campos.series.value),
      reps: Number(campos.reps.value),
      peso: Number(campos.peso.value),
      rir: campos.tipo.value === "rir" ? valor : undefined,
      rpe: campos.tipo.value === "rpe" ? valor : undefined,
    };
    if (await llamar("gimnasio_registrar", { nombre: ej.nombre, serie, fecha: fechaLocal() })) iniciarDescanso();
  });

  // Sobrecarga progresiva: al superar el objetivo se ofrece subirlo un 5 % sobre lo logrado.
  const subir = q<HTMLButtonElement>(".ej-subir");
  subir.hidden = !e.superado;
  subir.addEventListener("click", () =>
    llamar("gimnasio_objetivo", { nombre: ej.nombre, objetivo: Math.ceil(t * 1.05) }));
  return li;
}

function pintar(b: Bitacora) {
  bitacora = b;
  // Rutinas en el selector (se conserva la elegida si sigue existiendo).
  const elegida = rutinaSel.value;
  rutinaSel.replaceChildren(new Option("Todos los ejercicios", ""), ...b.rutinas.map((r) => new Option(r.nombre, r.nombre)));
  rutinaSel.value = b.rutinas.some((r) => r.nombre === elegida) ? elegida : "";
  $("rutina-borrar").hidden = !rutinaSel.value;

  if (!b.ejercicios.length) {
    const p = document.createElement("li");
    p.className = "modulo-desc";
    p.textContent = "Añade tu primer ejercicio con su tonelaje objetivo (series × reps × kg).";
    return lista.replaceChildren(p);
  }
  // Con una rutina elegida se precargan solo sus ejercicios, en su orden.
  const rutina = b.rutinas.find((r) => r.nombre === rutinaSel.value);
  const visibles = rutina ? rutina.ejercicios.map((n) => b.ejercicios.find((e) => e.nombre === n)!).filter(Boolean) : b.ejercicios;
  lista.replaceChildren(...visibles.map(tarjeta));
}

rutinaSel.addEventListener("change", () => pintar(bitacora));

$("rutina-nueva").addEventListener("click", () => {
  const actual = bitacora.rutinas.find((r) => r.nombre === rutinaSel.value);
  $<HTMLInputElement>("rutina-nombre").value = actual?.nombre ?? "";
  $("rutina-ejercicios").replaceChildren(...bitacora.ejercicios.map((e) => {
    const l = document.createElement("label");
    l.className = "aj-check";
    const c = document.createElement("input");
    c.type = "checkbox";
    c.value = e.nombre;
    c.checked = actual ? actual.ejercicios.includes(e.nombre) : true;
    l.append(c, document.createTextNode(e.nombre));
    return l;
  }));
  rutinaForm.hidden = false;
  $<HTMLInputElement>("rutina-nombre").focus();
});
$("rutina-cancelar").addEventListener("click", () => (rutinaForm.hidden = true));
rutinaForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const nombre = $<HTMLInputElement>("rutina-nombre").value.trim();
  const ejercicios = [...rutinaForm.querySelectorAll<HTMLInputElement>("#rutina-ejercicios input:checked")].map((c) => c.value);
  if (await llamar("gimnasio_guardar_rutina", { nombre, ejercicios })) {
    rutinaForm.hidden = true;
    rutinaSel.value = nombre;
    pintar(bitacora);
  }
});
$("rutina-borrar").addEventListener("click", async () => {
  if (rutinaSel.value && confirm(`¿Borrar la rutina «${rutinaSel.value}»? Los ejercicios y su historial se mantienen.`))
    await llamar("gimnasio_borrar_rutina", { nombre: rutinaSel.value });
});

nuevo.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const nombre = $<HTMLInputElement>("ej-nombre");
  const objetivo = $<HTMLInputElement>("ej-objetivo");
  const ok = await llamar("gimnasio_crear", {
    nombre: nombre.value.trim(),
    enfoque: $<HTMLSelectElement>("ej-enfoque").value,
    objetivo: Number(objetivo.value),
  });
  if (ok) nuevo.reset();
});

const coach = $<HTMLFormElement>("coach-form");
coach.addEventListener("submit", (ev) => {
  ev.preventDefault();
  consultar($("coach-respuesta"), coach.querySelectorAll("button"), "ia_coach", {
    pregunta: $<HTMLInputElement>("coach-pregunta").value,
    hoy: fechaLocal(),
  });
});

export async function montarGimnasio() {
  try {
    pintar(await invoke<Bitacora>("gimnasio_listar"));
  } catch (e) {
    mostrar(e);
  }
}
