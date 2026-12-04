// Pizarra para hacer cuentas a mano (ratón, lápiz o dedo). «REVISAR CON IA» manda la imagen a Gemini,
// que lee las operaciones, da el resultado y corrige errores.
import { invoke } from "@tauri-apps/api/core";
import { renderizar } from "./markdown";

type Punto = [number, number];
interface Trazo { color: string; ancho: number; puntos: Punto[] }

export function montarPizarra(lienzo: HTMLCanvasElement, controles: HTMLElement, salida: HTMLElement) {
  const ctx = lienzo.getContext("2d")!;
  const trazos: Trazo[] = [];
  const css = getComputedStyle(document.documentElement);
  const fondo = css.getPropertyValue("--espacio").trim() || "#121418";
  const tinta = { texto: css.getPropertyValue("--texto").trim(), acero: css.getPropertyValue("--acero").trim() };
  let color = tinta.texto;
  let borrador = false;
  let actual: Trazo | null = null;

  function dibujar() {
    const r = devicePixelRatio || 1;
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.fillStyle = fondo;
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const t of trazos) {
      ctx.strokeStyle = t.color;
      ctx.lineWidth = t.ancho;
      ctx.beginPath();
      t.puntos.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (t.puntos.length === 1) ctx.lineTo(t.puntos[0][0] + 0.1, t.puntos[0][1]);
      ctx.stroke();
    }
  }

  function ajustar() {
    const { width, height } = lienzo.getBoundingClientRect();
    if (!width) return;
    const r = devicePixelRatio || 1;
    lienzo.width = Math.round(width * r);
    lienzo.height = Math.round(height * r);
    dibujar();
  }
  new ResizeObserver(ajustar).observe(lienzo);

  const punto = (e: PointerEvent): Punto => {
    const b = lienzo.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  lienzo.addEventListener("pointerdown", (e) => {
    lienzo.setPointerCapture(e.pointerId);
    actual = { color: borrador ? fondo : color, ancho: borrador ? 24 : 3, puntos: [punto(e)] };
    trazos.push(actual);
    dibujar();
  });
  lienzo.addEventListener("pointermove", (e) => {
    if (!actual) return;
    actual.puntos.push(punto(e));
    dibujar();
  });
  const soltar = () => (actual = null);
  lienzo.addEventListener("pointerup", soltar);
  lienzo.addEventListener("pointercancel", soltar);

  const elegir = (b: HTMLButtonElement) => {
    controles.querySelectorAll("[data-herramienta]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  };
  controles.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    switch (b.dataset.accion ?? b.dataset.herramienta) {
      case "texto":
      case "acero":
        borrador = false;
        color = tinta[b.dataset.herramienta as "texto" | "acero"];
        elegir(b);
        break;
      case "borrador":
        borrador = true;
        elegir(b);
        break;
      case "deshacer":
        trazos.pop();
        dibujar();
        break;
      case "limpiar":
        trazos.length = 0;
        salida.hidden = true;
        dibujar();
        break;
      case "revisar": {
        if (!trazos.length) return;
        b.disabled = true;
        salida.hidden = false;
        salida.classList.add("pensando");
        salida.textContent = "Leyendo tu pizarra…";
        try {
          const imagen = lienzo.toDataURL("image/png").split(",")[1];
          salida.innerHTML = renderizar(await invoke<string>("ia_pizarra", { imagen, pregunta: null })); // saneado
        } catch (err) {
          salida.textContent = String(err);
        } finally {
          salida.classList.remove("pensando");
          b.disabled = false;
        }
      }
    }
  });
  return { ajustar };
}
