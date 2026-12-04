// Metas de estudio en el Inicio: calendario del mes + metas con contador (páginas, días…) o cronómetro.
// Los datos y el tiempo del cronómetro los guarda Rust (cifrado); aquí solo se dibuja.
import { invoke } from "@tauri-apps/api/core";
import { confirmar } from "./confirmar";

interface Meta {
  id: number;
  nombre: string;
  tipo: "contador" | "tiempo";
  objetivo: number;
  unidad: string;
  limite: string | null;
  registros: Record<string, number>;
  corriendo_desde: number | null;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fecha = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hoy = () => fecha(new Date());
const nombreMes = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const nombreDia = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

let metas: Meta[] = [];
let mes = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let elegido = hoy();
let tic: number | undefined;
const msg = $("metas-msg");

/** Total hecho (horas si es cronómetro, contando el tramo en marcha). */
function hecho(m: Meta, dia?: string) {
  const regs = dia ? [m.registros[dia] ?? 0] : Object.values(m.registros);
  let total = regs.reduce((a, b) => a + b, 0);
  if (m.tipo === "tiempo" && m.corriendo_desde && (!dia || dia === hoy())) total += (Date.now() - m.corriendo_desde) / 60000;
  return m.tipo === "tiempo" ? total / 60 : total;
}

const numero = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const reloj = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

async function llamar(cmd: string, args: Record<string, unknown> = {}) {
  try {
    metas = await invoke<Meta[]>(cmd, args);
    msg.textContent = "";
  } catch (e) {
    msg.textContent = String(e);
  }
  pintar();
}

function pintarMes() {
  $("mes-nombre").textContent = nombreMes.format(mes);
  const dias = $("mes-dias");
  const cabeza = ["L", "M", "X", "J", "V", "S", "D"].map((d) => Object.assign(document.createElement("span"), { className: "mes-semana", textContent: d }));
  const primero = (mes.getDay() + 6) % 7; // lunes = 0
  const total = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
  const celdas: HTMLElement[] = Array.from({ length: primero }, () => document.createElement("span"));
  for (let d = 1; d <= total; d++) {
    const f = fecha(new Date(mes.getFullYear(), mes.getMonth(), d));
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mes-dia";
    b.textContent = String(d);
    b.dataset.fecha = f;
    const activas = metas.filter((m) => (m.registros[f] ?? 0) > 0).length;
    const limites = metas.filter((m) => m.limite === f);
    b.classList.toggle("hoy", f === hoy());
    b.classList.toggle("elegido", f === elegido);
    b.classList.toggle("con-avance", activas > 0);
    b.classList.toggle("con-limite", limites.length > 0);
    b.setAttribute("aria-pressed", String(f === elegido));
    b.title = [activas ? `${activas} meta(s) con avance` : "", ...limites.map((m) => `Límite: ${m.nombre}`)].filter(Boolean).join(" · ");
    b.addEventListener("click", () => {
      elegido = f;
      pintar();
    });
    celdas.push(b);
  }
  dias.replaceChildren(...cabeza, ...celdas);
}

function pintarLista() {
  $("metas-dia").textContent = elegido === hoy() ? `HOY · ${nombreDia.format(new Date(elegido + "T00:00"))}` : nombreDia.format(new Date(elegido + "T00:00")).toUpperCase();
  const lista = $("metas-lista");
  if (!metas.length) {
    lista.replaceChildren(Object.assign(document.createElement("p"), { className: "modulo-desc", textContent: "Crea tu primera meta: páginas para leer, días de estudio u horas con cronómetro." }));
    return;
  }
  lista.replaceChildren(...metas.map((m) => {
    const tarjeta = document.createElement("div");
    tarjeta.className = "meta";
    tarjeta.dataset.id = String(m.id);
    const total = hecho(m);
    const pct = Math.min(100, (total / m.objetivo) * 100);
    const cabeza = document.createElement("div");
    cabeza.className = "meta-cabeza";
    const nombre = document.createElement("strong");
    nombre.textContent = m.nombre;
    const cifra = document.createElement("span");
    cifra.className = "meta-cifra";
    cifra.textContent = `${numero(total)} / ${numero(m.objetivo)} ${m.unidad}${m.limite ? ` · hasta ${m.limite}` : ""}`;
    const borrar = document.createElement("button");
    borrar.type = "button";
    borrar.className = "carpeta-borrar";
    borrar.textContent = "×";
    borrar.setAttribute("aria-label", `Eliminar la meta «${m.nombre}»`);
    borrar.addEventListener("click", async () => {
      if (await confirmar(`¿Eliminar la meta «${m.nombre}»?`, "Se borra con todo su progreso. No se puede deshacer.")) llamar("metas_eliminar", { id: m.id });
    });
    cabeza.append(nombre, cifra, borrar);
    const barra = document.createElement("div");
    barra.className = "descanso-barra";
    barra.setAttribute("role", "progressbar");
    barra.setAttribute("aria-valuenow", String(Math.round(pct)));
    barra.setAttribute("aria-label", `Progreso de ${m.nombre}`);
    const relleno = document.createElement("div");
    relleno.className = "descanso-relleno";
    relleno.style.width = `${pct}%`;
    barra.append(relleno);

    const controles = document.createElement("div");
    controles.className = "controles meta-controles";
    const boton = (t: string, titulo: string, f: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "boton boton-chico";
      b.textContent = t;
      b.title = titulo;
      b.setAttribute("aria-label", titulo);
      b.addEventListener("click", f);
      return b;
    };
    const delDia = document.createElement("span");
    delDia.className = "aj-estado";
    if (m.tipo === "contador") {
      delDia.textContent = `Este día: ${numero(hecho(m, elegido))} ${m.unidad}`;
      const cuanto = document.createElement("input");
      cuanto.className = "campo meta-cuanto";
      cuanto.type = "number";
      cuanto.min = "1";
      cuanto.value = "1";
      cuanto.setAttribute("aria-label", `Cuántas ${m.unidad} sumar`);
      controles.append(
        boton("−", `Restar ${m.unidad}`, () => llamar("metas_sumar", { id: m.id, fecha: elegido, cantidad: -(Number(cuanto.value) || 1) })),
        cuanto,
        boton("+", `Sumar ${m.unidad}`, () => llamar("metas_sumar", { id: m.id, fecha: elegido, cantidad: Number(cuanto.value) || 1 })),
        delDia,
      );
    } else {
      const corriendo = !!m.corriendo_desde;
      const crono = document.createElement("span");
      crono.className = "meta-crono";
      crono.dataset.desde = String(m.corriendo_desde ?? "");
      crono.textContent = corriendo ? reloj(Date.now() - m.corriendo_desde!) : "00:00:00";
      delDia.textContent = `Hoy: ${numero(hecho(m, hoy()))} h`;
      const b = boton(corriendo ? "■ PARAR" : "▶ INICIAR", corriendo ? "Detener el cronómetro" : "Activar el cronómetro", () => llamar("metas_cronometro", { id: m.id, fecha: hoy() }));
      b.setAttribute("aria-pressed", String(corriendo));
      controles.append(b, crono, delDia);
    }
    tarjeta.append(cabeza, barra, controles);
    tarjeta.classList.toggle("cumplida", total >= m.objetivo);
    return tarjeta;
  }));
}

function pintar() {
  pintarMes();
  pintarLista();
  clearInterval(tic);
  if (metas.some((m) => m.corriendo_desde)) {
    tic = window.setInterval(() => {
      document.querySelectorAll<HTMLElement>(".meta-crono[data-desde]").forEach((c) => {
        if (c.dataset.desde) c.textContent = reloj(Date.now() - Number(c.dataset.desde));
      });
    }, 1000);
  }
}

$("mes-antes").addEventListener("click", () => {
  mes = new Date(mes.getFullYear(), mes.getMonth() - 1, 1);
  pintarMes();
});
$("mes-despues").addEventListener("click", () => {
  mes = new Date(mes.getFullYear(), mes.getMonth() + 1, 1);
  pintarMes();
});

const tipo = $<HTMLSelectElement>("meta-tipo");
const unidad = $<HTMLInputElement>("meta-unidad");
tipo.addEventListener("change", () => {
  unidad.hidden = tipo.value === "tiempo"; // el cronómetro siempre cuenta horas
  $<HTMLInputElement>("meta-objetivo").placeholder = tipo.value === "tiempo" ? "horas" : "cantidad";
});
$("meta-nueva").addEventListener("submit", async (e) => {
  e.preventDefault();
  await llamar("metas_crear", {
    nombre: $<HTMLInputElement>("meta-nombre").value,
    tipo: tipo.value,
    objetivo: Number($<HTMLInputElement>("meta-objetivo").value),
    unidad: unidad.value,
    limite: $<HTMLInputElement>("meta-limite").value || null,
  });
  if (!msg.textContent) {
    ($("meta-nueva") as HTMLFormElement).reset();
    unidad.hidden = false;
    $<HTMLDetailsElement>("meta-nueva-panel").open = false;
  }
});

export function montarMetas() {
  llamar("metas_listar");
}
