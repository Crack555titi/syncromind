import { buscarActualizacion } from "./actualizador";
import { montarAjustes } from "./ajustes";
import { iniciarSincronizacionAutomatica } from "./sincro";
import { montarBoveda } from "./boveda";
import { montarDashboard } from "./dashboard";
import { montarEstudio } from "./estudio";
import { montarGimnasio } from "./gimnasio";
import { crearBurbuja, crearChat } from "./chat";

const MODULOS: Record<string, () => void> = {
  boveda: montarBoveda,
  estudio: montarEstudio,
  gimnasio: montarGimnasio,
  ajustes: montarAjustes,
  ia: () => chatIa.enfocar(),
};
const chatIa = crearChat(document.getElementById("ia-chat")!);
const burbuja = crearBurbuja();
const dashboard = document.getElementById("dashboard")!;
const enlaces = document.querySelectorAll<HTMLAnchorElement>(".barra-inferior a");

// Enrutado por hash: cada módulo tiene su vista `vista-<id>`; sin hash, el resumen.
function enrutar() {
  const id = location.hash.slice(1);
  const montar = MODULOS[id] as (() => void) | undefined;
  dashboard.hidden = !!montar;
  for (const m of Object.keys(MODULOS)) document.getElementById(`vista-${m}`)!.hidden = m !== id;
  enlaces.forEach((a) => {
    const activo = a.dataset.modulo === (montar ? id : "");
    a.classList.toggle("activo", activo);
    if (activo) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  burbuja.mostrar(id !== "ia");
  (montar ?? montarDashboard)();
}

window.addEventListener("hashchange", enrutar);
window.addEventListener("syncromind:sincronizado", enrutar); // llegaron cambios: refrescar la vista actual
enrutar();
buscarActualizacion();
iniciarSincronizacionAutomatica();

// Ctrl+A nunca selecciona toda la app: dentro de un campo selecciona su texto (lo hace el navegador);
// en un texto de lectura (nota, respuesta de la IA) solo ese texto; en el resto, nada.
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "a" || e.defaultPrevented) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, [contenteditable='true'], [contenteditable='plaintext-only']")) return;
  e.preventDefault();
  const nodo = getSelection()?.anchorNode;
  const lectura = (nodo instanceof Element ? nodo : nodo?.parentElement)?.closest(".lectura, .chat-msg, .ia-respuesta, .texto-vista");
  if (lectura) getSelection()?.selectAllChildren(lectura);
});
