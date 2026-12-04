// Inicio: habit tracker mensual (días 1–31 por hábito) y panel enlazado (precio de una cripto o titulares
// de un feed, con el último valor guardado para verlo sin conexión). Los datos los guarda Rust cifrados.
import { invoke } from "@tauri-apps/api/core";
import { confirmar } from "./confirmar";
import { abrirEnBoveda } from "./boveda";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fecha = (a: number, m: number, d: number) => `${a}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const nombreMes = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

// ---------- Hábitos ----------
interface Habito { id: number; nombre: string; hechos: string[] }

let habitos: Habito[] = [];
let mes = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const habMsg = $("habitos-msg");

async function llamarHabitos(cmd: string, args: Record<string, unknown> = {}) {
  try {
    habitos = await invoke<Habito[]>(cmd, args);
    habMsg.textContent = "";
  } catch (e) {
    habMsg.textContent = String(e);
  }
  pintarHabitos();
}

function pintarHabitos() {
  const [a, m] = [mes.getFullYear(), mes.getMonth()];
  const n = new Date(a, m + 1, 0).getDate();
  const hoy = new Date();
  const esHoy = (d: number) => a === hoy.getFullYear() && m === hoy.getMonth() && d === hoy.getDate();
  $("hab-mes").textContent = nombreMes.format(mes);

  const cabecera = document.createElement("tr");
  cabecera.append(Object.assign(document.createElement("th"), { scope: "col", textContent: "HÁBITO" }));
  for (let d = 1; d <= n; d++) {
    const th = Object.assign(document.createElement("th"), { scope: "col", textContent: String(d) });
    th.classList.toggle("hoy", esHoy(d));
    cabecera.append(th);
  }
  cabecera.append(Object.assign(document.createElement("th"), { scope: "col", textContent: "MES" }));

  const filas = habitos.map((h) => {
    const tr = document.createElement("tr");
    const nombre = document.createElement("th");
    nombre.scope = "row";
    const texto = Object.assign(document.createElement("span"), { textContent: h.nombre, title: h.nombre });
    const borrar = Object.assign(document.createElement("button"), { type: "button", className: "habito-borrar", textContent: "×", title: `Eliminar «${h.nombre}»` });
    borrar.setAttribute("aria-label", borrar.title);
    borrar.addEventListener("click", async () => {
      if (await confirmar(`¿Eliminar el hábito «${h.nombre}»?`, "Se borran también todos sus días marcados.")) llamarHabitos("habitos_eliminar", { id: h.id });
    });
    nombre.append(texto, borrar);
    tr.append(nombre);
    let cuenta = 0;
    for (let d = 1; d <= n; d++) {
      const f = fecha(a, m, d);
      const td = document.createElement("td");
      const c = Object.assign(document.createElement("input"), { type: "checkbox", className: "habito-casilla", checked: h.hechos.includes(f) });
      c.setAttribute("aria-label", `${h.nombre} · día ${d}`);
      c.addEventListener("change", () => llamarHabitos("habitos_marcar", { id: h.id, fecha: f }));
      if (c.checked) cuenta++;
      td.classList.toggle("hoy", esHoy(d));
      td.append(c);
      tr.append(td);
    }
    tr.append(Object.assign(document.createElement("td"), { className: "habito-total", textContent: `${cuenta}/${n}` }));
    return tr;
  });
  const vacio = document.createElement("tr");
  vacio.append(Object.assign(document.createElement("td"), { colSpan: n + 2, className: "habito-vacio", textContent: "Añade tu primer hábito: leer, meditar, tomar agua…" }));
  const [thead, tbody] = [document.createElement("thead"), document.createElement("tbody")];
  if (filas.length) thead.append(cabecera); // sin hábitos, solo la invitación
  tbody.append(...(filas.length ? filas : [vacio]));
  $("habitos-tabla").replaceChildren(thead, tbody);
}

$("hab-antes").addEventListener("click", () => { mes = new Date(mes.getFullYear(), mes.getMonth() - 1, 1); pintarHabitos(); });
$("hab-despues").addEventListener("click", () => { mes = new Date(mes.getFullYear(), mes.getMonth() + 1, 1); pintarHabitos(); });
$<HTMLFormElement>("habito-nuevo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const campo = $<HTMLInputElement>("habito-nombre");
  await llamarHabitos("habitos_crear", { nombre: campo.value });
  if (!habMsg.textContent) campo.value = "";
});

// ---------- Panel enlazado ----------
interface Lectura { texto: string; numero: number | null; hora_ms: number }
interface Fuente { id: number; nombre: string; tipo: "cripto" | "noticias"; valor: string; nota: string | null; ultimo: Lectura | null; error: string | null }

const fuMsg = $("fuentes-msg");
const hora = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dolares = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
let ultimaConsulta = 0;

function pintarFuentes(lista: Fuente[]) {
  $("fuentes-vacio").hidden = lista.length > 0;
  $("fuentes-lista").replaceChildren(...lista.map((f) => {
    const t = document.createElement("article");
    t.className = "fuente";
    t.classList.toggle("sin-conexion", !!f.error);
    const cab = document.createElement("div");
    cab.className = "fuente-cabecera";
    cab.append(Object.assign(document.createElement("span"), { className: "panel-titulo", textContent: f.nombre.toUpperCase() }));
    const quitar = Object.assign(document.createElement("button"), { type: "button", className: "habito-borrar", textContent: "×", title: `Quitar «${f.nombre}»` });
    quitar.setAttribute("aria-label", quitar.title);
    quitar.addEventListener("click", async () => {
      if (!(await confirmar(`¿Quitar «${f.nombre}» del panel?`, "La nota enlazada no se toca."))) return;
      try { pintarFuentes(await invoke<Fuente[]>("fuentes_eliminar", { id: f.id })); } catch (e) { fuMsg.textContent = String(e); }
    });
    cab.append(quitar);
    const valor = document.createElement("span");
    valor.className = f.tipo === "cripto" ? "fuente-valor" : "fuente-titular";
    valor.textContent = f.ultimo ? (f.ultimo.numero !== null ? dolares.format(f.ultimo.numero) : f.ultimo.texto) : f.error ? "—" : "Actualizando…";
    const estado = document.createElement("span");
    estado.className = "fuente-estado";
    estado.textContent = f.error
      ? `${f.error}${f.ultimo ? ` · último valor del ${hora.format(f.ultimo.hora_ms)}` : ""}`
      : f.ultimo ? `Actualizado ${hora.format(f.ultimo.hora_ms)}` : "";
    t.append(cab, valor, estado);
    if (f.nota) {
      const abrir = Object.assign(document.createElement("button"), { type: "button", className: "boton boton-chico", textContent: `ABRIR ${f.nota.split("/").pop()!.toUpperCase()}` });
      abrir.addEventListener("click", () => abrirEnBoveda(f.nota!));
      t.append(abrir);
    }
    return t;
  }));
}

async function actualizarFuentes(forzar = false) {
  try {
    const lista = await invoke<Fuente[]>("fuentes_listar");
    pintarFuentes(lista); // primero lo guardado: se ve al instante y sin conexión
    if (!lista.length || (!forzar && Date.now() - ultimaConsulta < 60_000)) return;
    ultimaConsulta = Date.now();
    pintarFuentes(await invoke<Fuente[]>("fuentes_actualizar"));
    fuMsg.textContent = "";
  } catch (e) {
    fuMsg.textContent = String(e);
  }
}

$("fuentes-refrescar").addEventListener("click", () => actualizarFuentes(true));
const tipo = $<HTMLSelectElement>("fuente-tipo");
const valor = $<HTMLInputElement>("fuente-valor");
tipo.addEventListener("change", () => (valor.placeholder = tipo.value === "cripto" ? "bitcoin" : "https://… (feed RSS o Atom)"));
$<HTMLFormElement>("fuente-nueva").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await invoke("fuentes_crear", {
      nombre: $<HTMLInputElement>("fuente-nombre").value,
      tipo: tipo.value,
      valor: valor.value,
      nota: $<HTMLInputElement>("fuente-nota").value || null,
    });
    (e.target as HTMLFormElement).reset();
    $<HTMLDetailsElement>("fuente-nueva-panel").open = false;
    fuMsg.textContent = "";
    await actualizarFuentes(true);
  } catch (err) {
    fuMsg.textContent = String(err);
  }
});

export function montarInicio(notas: string[]) {
  invoke<Habito[]>("habitos_listar").then((h) => { habitos = h; pintarHabitos(); }, (e) => (habMsg.textContent = String(e)));
  $("fuente-notas").replaceChildren(...notas.map((n) => new Option(n)));
  actualizarFuentes();
}
