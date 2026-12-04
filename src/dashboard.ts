// Dashboard: resumen con datos reales de los tres módulos (sin datos inventados).
import { invoke } from "@tauri-apps/api/core";
import { rango } from "./chat";
import { montarMetas } from "./metas";

interface Registro { fecha: string; series: number; reps: number; peso: number }
interface Ejercicio { objetivo: number; registros: Registro[] }
interface VistaEstudio { restante_ms: number; total_ms: number; activo: boolean; bloqueado: boolean }

const $ = (id: string) => document.getElementById(id)!;
const SVG = "http://www.w3.org/2000/svg";
const [W, H, IZQ, DER, ARR, ABA] = [640, 220, 44, 14, 14, 30];
const DIAS = ["D", "L", "M", "X", "J", "V", "S"];
const num = new Intl.NumberFormat("es", { maximumFractionDigits: 0 });

const fechaLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Los últimos 7 días (hoy incluido), del más antiguo al más reciente. */
function ultimosDias() {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 6 + i);
    return d;
  });
}

/** Tope "redondo" del eje Y para que las 4 marcas queden en cifras limpias. */
export function topeEje(max: number) {
  if (max <= 0) return 100;
  const paso = 10 ** Math.floor(Math.log10(max / 4));
  return Math.ceil(max / 4 / paso) * paso * 4;
}

/** Curva suave (Catmull-Rom → Bézier) que pasa por todos los puntos; `suelo` evita que baje del eje 0. */
export function curva(p: [number, number][], suelo = Infinity) {
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, e] = [p[i - 1] ?? p[i], p[i], p[i + 1], p[i + 2] ?? p[i + 1]];
    const c1 = [b[0] + (c[0] - a[0]) / 6, Math.min(suelo, b[1] + (c[1] - a[1]) / 6)];
    const c2 = [c[0] - (e[0] - b[0]) / 6, Math.min(suelo, c[1] - (e[1] - b[1]) / 6)];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${c[0]},${c[1]}`;
  }
  return d;
}

function el(tag: string, attrs: Record<string, string | number>, texto?: string) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (texto) n.textContent = texto;
  return n;
}

function dibujarGrafico(dias: Date[], valores: number[]) {
  const tope = topeEje(Math.max(...valores));
  const x = (i: number) => IZQ + (i * (W - IZQ - DER)) / (dias.length - 1);
  const y = (v: number) => ARR + (H - ARR - ABA) * (1 - v / tope);

  const ejes = [0, 1, 2, 3, 4].flatMap((k) => {
    const v = (tope * k) / 4;
    return [
      el("line", { x1: IZQ, x2: W - DER, y1: y(v), y2: y(v), class: "grafico-guia" }),
      el("text", { x: IZQ - 8, y: y(v) + 4, "text-anchor": "end", class: "grafico-texto" }, num.format(v)),
    ];
  });
  const etiquetas = dias.map((d, i) =>
    el("text", { x: x(i), y: H - 8, "text-anchor": "middle", class: "grafico-texto" }, DIAS[d.getDay()]));
  $("grafico-ejes").replaceChildren(...ejes, ...etiquetas);

  const puntos = valores.map((v, i) => [x(i), y(v)] as [number, number]);
  const linea = curva(puntos, y(0));
  $("grafico-linea").setAttribute("d", linea);
  $("grafico-area").setAttribute("d", `${linea} L${x(6)},${y(0)} L${x(0)},${y(0)} Z`);
  $("grafico-puntos").replaceChildren(
    ...puntos.filter((_, i) => valores[i] > 0).map(([px, py]) => el("circle", { cx: px, cy: py, r: 5, class: "grafico-punto" })));
  $("ton-total").textContent = `${num.format(valores.reduce((a, b) => a + b, 0))} KG`;
}

async function intentar<T>(cmd: string, porDefecto: T): Promise<T> {
  try {
    return await invoke<T>(cmd);
  } catch {
    return porDefecto; // un módulo con error no debe vaciar el resto del resumen
  }
}

interface Evento { inicio: string; fin: string; titulo: string }
const formatoDia = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const formatoHora = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

async function pintarEventos() {
  const caja = $("cal-eventos");
  let lista: Evento[] | null;
  try {
    lista = await invoke<Evento[] | null>("calendario_eventos", rango(14));
  } catch (e) {
    lista = [];
    caja.replaceChildren(Object.assign(document.createElement("p"), { className: "modulo-desc", textContent: String(e) }));
  }
  $("cal-titulo").hidden = caja.hidden = lista === null;
  if (!lista?.length) {
    if (lista) caja.childElementCount || caja.replaceChildren(Object.assign(document.createElement("p"), { className: "modulo-desc", textContent: "Nada en los próximos 14 días." }));
    return;
  }
  caja.replaceChildren(...lista.slice(0, 8).map((ev) => {
    const d = document.createElement("div");
    d.className = "evento";
    const conHora = ev.inicio.length > 10;
    const fechaEv = new Date(conHora ? ev.inicio : `${ev.inicio}T00:00:00`);
    const cuando = document.createElement("span");
    cuando.className = "evento-cuando";
    cuando.textContent = `${formatoDia.format(fechaEv)}${conHora ? " · " + formatoHora.format(fechaEv) : ""}`;
    const titulo = document.createElement("span");
    titulo.textContent = ev.titulo;
    d.append(cuando, titulo);
    return d;
  }));
}

export async function montarDashboard() {
  pintarEventos();
  montarMetas();
  const [notas, bit, est] = await Promise.all([
    intentar<string[]>("listar_notas", []),
    intentar<{ ejercicios: Ejercicio[] }>("gimnasio_listar", { ejercicios: [] }),
    intentar<VistaEstudio | null>("estado_estudio", null),
  ]);
  const dias = ultimosDias();
  const claves = dias.map(fechaLocal);

  // Tonelaje por día
  const valores = claves.map((f) =>
    bit.ejercicios.flatMap((e) => e.registros).filter((r) => r.fecha === f)
      .reduce((s, r) => s + r.series * r.reps * r.peso, 0));
  dibujarGrafico(dias, valores);

  // Sesiones de estudio registradas en los últimos 7 días (Sesiones/Estudio AAAA-MM-DD ...)
  const sesiones = notas.filter((n) => claves.includes(n.match(/^Sesiones\/Estudio (\d{4}-\d{2}-\d{2})/)?.[1] ?? "")).length;
  $("m-sesiones").textContent = String(sesiones);

  // Objetivos de sobrecarga superados (según el último registro de cada ejercicio)
  const superados = bit.ejercicios.filter((e) => {
    const u = e.registros[e.registros.length - 1];
    return u && u.series * u.reps * u.peso >= e.objetivo;
  }).length;
  const total = bit.ejercicios.length;
  const pct = total ? Math.round((superados / total) * 100) : 0;
  $("m-pct").textContent = `${pct}%`;
  $("m-anillo").style.strokeDashoffset = String(2 * Math.PI * 20 * (1 - pct / 100));
  $("m-estrella").hidden = superados === 0;
  $("m-gim").textContent = `${superados}/${total} objetivos`;
  $("m-gim-barra").style.width = `${pct}%`;

  $("m-notas").textContent = `${notas.length} ${notas.length === 1 ? "nota" : "notas"}`;

  const estudio = $("m-estudio");
  estudio.classList.toggle("alerta", !!est?.bloqueado);
  estudio.textContent = est?.bloqueado ? "bloqueado" : est?.activo ? `en curso · ${Math.ceil(est.restante_ms / 60000)} min` : "inactivo";
  $("m-estudio-barra").style.width = est?.activo ? `${(1 - est.restante_ms / est.total_ms) * 100}%` : "0%";
}
