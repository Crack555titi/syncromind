// Chat con la IA (sección IA y burbuja flotante comparten la misma conversación).
// La IA responde en tu idioma y conoce lo que estás estudiando (Rust arma el contexto).
// Voz: hablas → Gemini transcribe; la respuesta se lee con las voces del sistema (speechSynthesis, sin red).
import { invoke } from "@tauri-apps/api/core";
import { detectarIdioma } from "./idioma";
import { renderizar } from "./markdown";

interface Mensaje { rol: "usuario" | "ia"; texto: string }

const historial: Mensaje[] = [];
const pintores = new Set<() => void>();
let notaAbierta: string | null = null;
let conVoz = localStorage.getItem("syncromind:voz") === "1";

/** Bóveda y Anotador avisan qué nota hay en pantalla, para que la IA la tenga en cuenta. */
export function fijarNotaAbierta(ruta: string | null) {
  notaAbierta = ruta;
}

/** Archivo → base64 (sin el prefijo data:). */
export function base64(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => mal(r.error);
    r.readAsDataURL(blob);
  });
}

const fecha = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Hoy y dentro de `dias` días (fechas locales AAAA-MM-DD). */
export function rango(dias: number) {
  const hoy = new Date();
  return { desde: fecha(hoy), hasta: fecha(new Date(hoy.getTime() + dias * 864e5)) };
}

function hablar(texto: string) {
  if (!conVoz || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const limpio = texto.replace(/[#*_=`>|[\]-]+/g, " ").replace(/\s+/g, " ").trim();
  const u = new SpeechSynthesisUtterance(limpio);
  const idioma = detectarIdioma(limpio);
  u.lang = idioma;
  const voz = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(idioma));
  if (voz) u.voice = voz;
  speechSynthesis.speak(u);
}

let enCurso = false;
async function enviar(texto: string) {
  texto = texto.trim();
  if (!texto || enCurso) return;
  historial.push({ rol: "usuario", texto });
  enCurso = true;
  pintores.forEach((p) => p());
  try {
    const r = await invoke<string>("ia_chat", { mensajes: historial, nota: notaAbierta, ...rango(14) });
    historial.push({ rol: "ia", texto: r });
    hablar(r);
  } catch (e) {
    historial.push({ rol: "ia", texto: `⚠ ${e}` });
  } finally {
    enCurso = false;
    pintores.forEach((p) => p());
  }
}

/** Monta un chat dentro de `raiz`. */
export function crearChat(raiz: HTMLElement) {
  raiz.classList.add("chat");
  const lista = document.createElement("div");
  lista.className = "chat-lista";
  lista.setAttribute("aria-live", "polite");
  const form = document.createElement("form");
  form.className = "chat-form";
  const entrada = document.createElement("textarea");
  entrada.className = "campo chat-entrada";
  entrada.rows = 1;
  entrada.maxLength = 2000;
  entrada.placeholder = "Pregunta lo que quieras, en cualquier idioma…";
  entrada.setAttribute("aria-label", "Mensaje para la IA");
  const boton = (texto: string, titulo: string, tipo: "button" | "submit" = "button") => {
    const b = document.createElement("button");
    b.type = tipo;
    b.className = "boton boton-chico chat-boton";
    b.textContent = texto;
    b.title = titulo;
    b.setAttribute("aria-label", titulo);
    return b;
  };
  const mic = boton("🎤", "Hablarle a la IA");
  const voz = boton(conVoz ? "🔊" : "🔈", "Respuestas en voz alta");
  voz.setAttribute("aria-pressed", String(conVoz));
  const nueva = boton("↺", "Nueva conversación");
  const mandar = boton("ENVIAR", "Enviar", "submit");
  form.append(entrada, mic, voz, nueva, mandar);
  raiz.replaceChildren(lista, form);

  function pintar() {
    lista.replaceChildren(...(historial.length ? historial.map((m) => {
      const d = document.createElement("div");
      d.className = `chat-msg chat-${m.rol}`;
      if (m.rol === "ia") d.innerHTML = renderizar(m.texto); // saneado con DOMPurify
      else d.textContent = m.texto;
      return d;
    }) : [Object.assign(document.createElement("p"), {
      className: "modulo-desc",
      textContent: "Soy tu compañero de estudio: sé qué nota tienes abierta, qué estudias en el Pomodoro y tu calendario. Escríbeme o háblame en cualquier idioma.",
    })]));
    if (enCurso) {
      const p = document.createElement("div");
      p.className = "chat-msg chat-ia pensando";
      p.textContent = "Pensando…";
      lista.append(p);
    }
    mandar.disabled = enCurso;
    lista.scrollTop = lista.scrollHeight;
  }
  pintores.add(pintar);
  pintar();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = entrada.value;
    entrada.value = "";
    enviar(t);
  });
  entrada.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  voz.addEventListener("click", () => {
    conVoz = !conVoz;
    localStorage.setItem("syncromind:voz", conVoz ? "1" : "0");
    document.querySelectorAll<HTMLButtonElement>(".chat-boton[aria-pressed]").forEach((b) => {
      b.textContent = conVoz ? "🔊" : "🔈";
      b.setAttribute("aria-pressed", String(conVoz));
    });
    if (!conVoz) speechSynthesis?.cancel();
  });
  nueva.addEventListener("click", () => {
    historial.length = 0;
    speechSynthesis?.cancel();
    pintores.forEach((p) => p());
  });

  // Micrófono: tocar para empezar, tocar otra vez para terminar y enviar.
  let grabadora: MediaRecorder | null = null;
  mic.addEventListener("click", async () => {
    if (grabadora) return grabadora.stop();
    try {
      const flujo = await navigator.mediaDevices.getUserMedia({ audio: true });
      const trozos: Blob[] = [];
      grabadora = new MediaRecorder(flujo);
      grabadora.ondataavailable = (e) => trozos.push(e.data);
      grabadora.onstop = async () => {
        flujo.getTracks().forEach((t) => t.stop());
        const tipo = grabadora?.mimeType || "audio/webm";
        grabadora = null;
        mic.classList.remove("grabando");
        mic.textContent = "…";
        try {
          const texto = await invoke<string>("ia_voz", { mime: tipo, datos: await base64(new Blob(trozos, { type: tipo })) });
          await enviar(texto);
        } catch (e) {
          historial.push({ rol: "ia", texto: `⚠ ${e}` });
          pintores.forEach((p) => p());
        } finally {
          mic.textContent = "🎤";
        }
      };
      grabadora.start();
      mic.classList.add("grabando");
      mic.textContent = "■";
    } catch {
      historial.push({ rol: "ia", texto: "⚠ No se pudo usar el micrófono. Revisa el permiso del sistema." });
      pintores.forEach((p) => p());
    }
  });
  return { enfocar: () => entrada.focus() };
}

/** Burbuja flotante que se puede arrastrar; al tocarla abre el chat. */
export function crearBurbuja() {
  const burbuja = document.createElement("button");
  burbuja.type = "button";
  burbuja.className = "ia-burbuja";
  burbuja.title = "Preguntarle a la IA";
  burbuja.setAttribute("aria-label", "Abrir el chat con la IA");
  burbuja.setAttribute("aria-expanded", "false");
  burbuja.innerHTML = '<svg class="icono" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4Z"/><path d="M8 9h8M8 12h5"/></svg>';
  const panel = document.createElement("div");
  panel.className = "ia-burbuja-panel";
  panel.hidden = true;
  document.body.append(burbuja, panel);
  const chat = crearChat(panel);

  const guardada = JSON.parse(localStorage.getItem("syncromind:burbuja") ?? "null") as { x: number; y: number } | null;
  const situar = (x: number, y: number) => {
    x = Math.min(Math.max(8, x), innerWidth - 64);
    y = Math.min(Math.max(8, y), innerHeight - 64);
    burbuja.style.left = `${x}px`;
    burbuja.style.top = `${y}px`;
    // El panel se abre hacia donde haya espacio.
    panel.style.left = `${Math.min(Math.max(8, x - 320), innerWidth - 368)}px`;
    panel.style.top = y > innerHeight / 2 ? "" : `${y + 64}px`;
    panel.style.bottom = y > innerHeight / 2 ? `${innerHeight - y + 8}px` : "";
    return { x, y };
  };
  let pos = situar(guardada?.x ?? innerWidth - 80, guardada?.y ?? innerHeight - 150);
  addEventListener("resize", () => (pos = situar(pos.x, pos.y)));

  let arrastre: { dx: number; dy: number; movido: boolean } | null = null;
  burbuja.addEventListener("pointerdown", (e) => {
    burbuja.setPointerCapture(e.pointerId);
    arrastre = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, movido: false };
  });
  burbuja.addEventListener("pointermove", (e) => {
    if (!arrastre) return;
    const x = e.clientX - arrastre.dx;
    const y = e.clientY - arrastre.dy;
    if (!arrastre.movido && Math.hypot(x - pos.x, y - pos.y) < 6) return;
    arrastre.movido = true;
    pos = situar(x, y);
  });
  burbuja.addEventListener("pointerup", () => {
    if (arrastre?.movido) localStorage.setItem("syncromind:burbuja", JSON.stringify(pos));
  });
  burbuja.addEventListener("click", () => {
    if (arrastre?.movido) return void (arrastre = null);
    arrastre = null;
    panel.hidden = !panel.hidden;
    burbuja.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) chat.enfocar();
  });
  return {
    /** En la sección IA la burbuja sobra. */
    mostrar(si: boolean) {
      burbuja.hidden = !si;
      if (!si) panel.hidden = true;
    },
  };
}
