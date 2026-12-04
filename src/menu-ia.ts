// Clic derecho sobre texto seleccionado → menú para preguntarle a la IA sobre ese fragmento (con la nota como contexto).
// Sin selección se deja el menú normal del sistema.
import { consultar } from "./ia";

const menu = document.createElement("div");
menu.className = "menu-ia";
menu.setAttribute("role", "menu");
menu.hidden = true;
const panel = document.createElement("div");
panel.className = "panel-ia";
panel.setAttribute("role", "dialog");
panel.setAttribute("aria-label", "Respuesta de la IA");
panel.hidden = true;
document.body.append(menu, panel);

function cerrarMenu() {
  menu.hidden = true;
}

function situar(el: HTMLElement, x: number, y: number) {
  el.hidden = false;
  const { width, height } = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  el.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
}

type Reemplazo = ((texto: string) => void) | null;

function preguntar(x: number, y: number, ruta: string, seleccion: string, accion: string, pregunta?: string, reemplazar: Reemplazo = null) {
  cerrarMenu();
  const cabecera = document.createElement("div");
  cabecera.className = "panel-ia-cabecera";
  const titulo = document.createElement("span");
  titulo.textContent = `IA · «${seleccion.length > 40 ? seleccion.slice(0, 40) + "…" : seleccion}»`;
  const cerrar = document.createElement("button");
  cerrar.type = "button";
  cerrar.className = "carpeta-borrar";
  cerrar.textContent = "×";
  cerrar.setAttribute("aria-label", "Cerrar");
  cerrar.onclick = () => (panel.hidden = true);
  cabecera.append(titulo, cerrar);
  const salida = document.createElement("div");
  salida.className = "ia-respuesta";
  salida.setAttribute("aria-live", "polite");
  panel.replaceChildren(cabecera, salida);
  situar(panel, x, y);
  consultar(salida, [], "ia_nota", { ruta, accion, pregunta: pregunta ?? null, seleccion }).then((t) => {
    if (t && reemplazar && (accion === "mejorar" || accion === "formato")) {
      const usar = document.createElement("button");
      usar.type = "button";
      usar.className = "boton boton-chico";
      usar.textContent = "REEMPLAZAR LA SELECCIÓN";
      usar.onclick = () => {
        reemplazar(t);
        panel.hidden = true;
      };
      panel.append(usar);
    }
    situar(panel, x, y);
  });
}

function abrir(x: number, y: number, ruta: string, seleccion: string, reemplazar: Reemplazo) {
  const opcion = (texto: string, accion: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "opcion";
    b.setAttribute("role", "menuitem");
    b.textContent = texto;
    b.addEventListener("click", accion);
    return b;
  };
  const libre = document.createElement("input");
  libre.className = "campo";
  libre.placeholder = "Preguntar a la IA… (Enter)";
  libre.maxLength = 500;
  libre.setAttribute("aria-label", "Pregunta a la IA sobre la selección");
  libre.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && libre.value.trim()) preguntar(x, y, ruta, seleccion, "preguntar", libre.value);
  });
  menu.replaceChildren(
    opcion("Mejorar la redacción", () => preguntar(x, y, ruta, seleccion, "mejorar", undefined, reemplazar)),
    opcion("Dar formato bonito", () => preguntar(x, y, ruta, seleccion, "formato", undefined, reemplazar)),
    opcion("Explicar con IA", () => preguntar(x, y, ruta, seleccion, "explicar")),
    opcion("Resumir con IA", () => preguntar(x, y, ruta, seleccion, "resumir")),
    opcion("Preguntas de repaso", () => preguntar(x, y, ruta, seleccion, "preguntas")),
    libre,
    opcion("Copiar", () => (navigator.clipboard.writeText(seleccion).catch(() => {}), cerrarMenu())),
  );
  situar(menu, x, y);
  (menu.firstElementChild as HTMLElement).focus();
}

document.addEventListener("mousedown", (e) => {
  if (!menu.hidden && !menu.contains(e.target as Node)) cerrarMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!menu.hidden) cerrarMenu();
  else panel.hidden = true;
});

/** Activa el menú en `zona`: `ruta` es la nota abierta y `seleccion` el texto seleccionado ahora. */
export function menuIa(zona: HTMLElement, ruta: () => string | null, seleccion: () => string, capturar: () => Reemplazo = () => null) {
  zona.addEventListener("contextmenu", (e) => {
    const texto = seleccion().trim();
    const r = ruta();
    if (!texto || !r) return;
    e.preventDefault();
    abrir(e.clientX, e.clientY, r, texto, capturar());
  });
}
