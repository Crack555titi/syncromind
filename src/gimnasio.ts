// Gimnasio: tarjetas por ejercicio con barra de carga (azul acero) y objetivo de sobrecarga (ámbar).
// Los datos y su validación viven en Rust; aquí solo se pinta con textContent / atributos (sin HTML).
import { invoke } from "@tauri-apps/api/core";
import { consultar } from "./ia";

interface Registro { fecha: string; series: number; reps: number; peso: number }
interface Ejercicio { nombre: string; enfoque: string; objetivo: number; registros: Registro[] }
interface Bitacora { ejercicios: Ejercicio[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const lista = $("ejercicios");
const plantilla = $<HTMLTemplateElement>("tpl-ejercicio");
const nuevo = $<HTMLFormElement>("nuevo-ejercicio");
const msg = $("gim-msg");

const kg = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
const tonelaje = (r: Registro) => r.series * r.reps * r.peso;
const mostrar = (t: unknown) => (msg.textContent = t ? String(t) : "");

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

function tarjeta(ej: Ejercicio) {
  const li = (plantilla.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  const q = <T extends HTMLElement>(s: string) => li.querySelector(s) as T;
  const ultimo = ej.registros[ej.registros.length - 1];
  const t = ultimo ? tonelaje(ultimo) : 0;
  const e = escala(t, ej.objetivo);

  q(".ej-nombre").textContent = ej.nombre;
  q(".ej-enfoque").textContent = ej.enfoque;
  q(".ej-cifras").textContent = `${kg.format(t)} / ${kg.format(ej.objetivo)} KG`;
  const carga = q(".carga");
  carga.setAttribute("aria-valuemax", String(ej.objetivo));
  carga.setAttribute("aria-valuenow", String(t));
  carga.setAttribute("aria-label", `${ej.nombre}: último tonelaje ${kg.format(t)} kg de ${kg.format(ej.objetivo)} kg objetivo`);
  q(".carga-relleno").style.width = `${e.relleno}%`;
  q(".carga-objetivo").style.left = `${e.marca}%`;
  li.classList.toggle("superado", e.superado);

  const form = q<HTMLFormElement>(".ej-registro");
  const campos = form.elements as HTMLFormControlsCollection & Record<"series" | "reps" | "peso", HTMLInputElement>;
  if (ultimo) {
    campos.series.value = String(ultimo.series);
    campos.reps.value = String(ultimo.reps);
    campos.peso.value = String(ultimo.peso);
  }
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    llamar("gimnasio_registrar", {
      nombre: ej.nombre,
      series: Number(campos.series.value),
      reps: Number(campos.reps.value),
      peso: Number(campos.peso.value),
      fecha: fechaLocal(),
    });
  });

  // Sobrecarga progresiva: al superar el objetivo se ofrece subirlo un 5 % sobre lo logrado.
  const subir = q<HTMLButtonElement>(".ej-subir");
  subir.hidden = !e.superado;
  subir.addEventListener("click", () =>
    llamar("gimnasio_objetivo", { nombre: ej.nombre, objetivo: Math.ceil(t * 1.05) }));
  return li;
}

function pintar(b: Bitacora) {
  if (!b.ejercicios.length) {
    const p = document.createElement("li");
    p.className = "modulo-desc";
    p.textContent = "Añade tu primer ejercicio con su tonelaje objetivo (series × reps × kg).";
    return lista.replaceChildren(p);
  }
  lista.replaceChildren(...b.ejercicios.map(tarjeta));
}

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
  });
});

export async function montarGimnasio() {
  try {
    pintar(await invoke<Bitacora>("gimnasio_listar"));
  } catch (e) {
    mostrar(e);
  }
}
