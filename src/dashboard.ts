// Dashboard: resumen con datos reales de los tres módulos (sin datos inventados).
import { invoke } from "@tauri-apps/api/core";
import { rango } from "./chat";
import { montarMetas } from "./metas";
import { montarInicio } from "./inicio";
import { racha } from "./racha";

interface Registro { fecha: string; series: number; reps: number; peso: number }
interface Ejercicio { objetivo: number; registros: Registro[] }
interface VistaEstudio { restante_ms: number; total_ms: number; activo: boolean }

const $ = (id: string) => document.getElementById(id)!;
const fechaLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Los últimos 7 días (hoy incluido). */
function ultimosDias() {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 6 + i);
    return fechaLocal(d);
  });
}

const formatoUltima = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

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
  montarInicio(notas);
  const claves = ultimosDias();

  // Racha de gimnasio
  const r = racha(bit.ejercicios.flatMap((e) => e.registros.map((x) => x.fecha)), fechaLocal(new Date()));
  $("racha-actual").textContent = String(r.actual);
  $("racha-mejor").textContent = `${r.mejor} ${r.mejor === 1 ? "día" : "días"}`;
  $("racha-ultima").textContent = r.ultima ? formatoUltima.format(new Date(`${r.ultima}T00:00:00`)) : "Todavía ninguna";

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
  estudio.textContent = est?.activo ? `en curso · ${Math.ceil(est.restante_ms / 60000)} min` : "inactivo";
  $("m-estudio-barra").style.width = est?.activo ? `${(1 - est.restante_ms / est.total_ms) * 100}%` : "0%";
}
