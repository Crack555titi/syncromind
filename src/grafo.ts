// Grafo local minimalista (SVG): la nota activa en el centro (ámbar) y sus vecinas alrededor (azul acero).
// Solo se dibujan formas y texto con textContent: nada de HTML del usuario.
const SVG = "http://www.w3.org/2000/svg";

export interface Vecino { ruta: string; etiqueta: string; existe: boolean }

function el(tag: string, attrs: Record<string, string | number>, texto?: string) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (texto) n.textContent = texto;
  return n;
}

const corto = (t: string) => (t.length > 14 ? t.slice(0, 13) + "…" : t);

export function dibujarGrafo(svg: SVGSVGElement, centro: string, vecinos: Vecino[], abrir: (v: Vecino) => void) {
  const [W, H] = [240, 200];
  const [cx, cy] = [W / 2, H / 2];
  const radio = 72;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const fondo = el("rect", { width: W, height: H, class: "grafo-fondo" });
  const aristas: SVGElement[] = [];
  const nodos: SVGElement[] = [];
  vecinos.slice(0, 14).forEach((v, i, todos) => {
    const a = (i / todos.length) * Math.PI * 2 - Math.PI / 2;
    const [x, y] = [cx + Math.cos(a) * radio, cy + Math.sin(a) * radio];
    aristas.push(el("line", { x1: cx, y1: cy, x2: x, y2: y, class: "grafo-arista" }));
    const g = el("g", { class: "grafo-nodo" + (v.existe ? "" : " fantasma"), tabindex: 0, role: "button" });
    g.setAttribute("aria-label", `Abrir ${v.etiqueta}`);
    g.append(el("circle", { cx: x, cy: y, r: 6 }), el("text", { x, y: y + (y > cy ? 17 : -10), "text-anchor": "middle" }, corto(v.etiqueta)));
    g.addEventListener("click", () => abrir(v));
    g.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && abrir(v));
    nodos.push(g);
  });
  const activo = el("g", { class: "grafo-nodo activo" });
  activo.append(el("circle", { cx, cy, r: 9 }), el("text", { x: cx, y: cy + 22, "text-anchor": "middle" }, corto(centro)));
  svg.replaceChildren(fondo, ...aristas, ...nodos, activo);
}
