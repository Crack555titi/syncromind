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

// Iconos de trazo fino (mismo estilo que la barra inferior).
const svg = (d: string) => `<svg class="icono" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONO = {
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  parar: svg('<rect x="7" y="7" width="10" height="10" rx="2"/>'),
  espera: svg('<path d="M6 12h.01M12 12h.01M18 12h.01"/>'),
  voz: svg('<path d="M4 9v6h4l5 4V5L8 9Z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  mudo: svg('<path d="M4 9v6h4l5 4V5L8 9Z"/><path d="m17 10 4 4M21 10l-4 4"/>'),
  nueva: svg('<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/>'),
  enviar: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
};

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
  const boton = (icono: string, titulo: string, tipo: "button" | "submit" = "button") => {
    const b = document.createElement("button");
    b.type = tipo;
    b.className = "chat-boton";
    b.innerHTML = icono; // constante, sin datos del usuario
    b.title = titulo;
    b.setAttribute("aria-label", titulo);
    return b;
  };
  const mic = boton(ICONO.mic, "Hablarle a la IA");
  const voz = boton(conVoz ? ICONO.voz : ICONO.mudo, "Respuestas en voz alta");
  voz.setAttribute("aria-pressed", String(conVoz));
  const nueva = boton(ICONO.nueva, "Nueva conversación");
  const mandar = boton(ICONO.enviar, "Enviar", "submit");
  mandar.classList.add("chat-enviar");
  const herramientas = document.createElement("div");
  herramientas.className = "chat-herramientas";
  herramientas.append(nueva, voz, mic);
  form.append(herramientas, entrada, mandar);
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
      b.innerHTML = conVoz ? ICONO.voz : ICONO.mudo;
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
        mic.innerHTML = ICONO.espera;
        try {
          const texto = await invoke<string>("ia_voz", { mime: tipo, datos: await base64(new Blob(trozos, { type: tipo })) });
          await enviar(texto);
        } catch (e) {
          historial.push({ rol: "ia", texto: `⚠ ${e}` });
          pintores.forEach((p) => p());
        } finally {
          mic.innerHTML = ICONO.mic;
        }
      };
      grabadora.start();
      mic.classList.add("grabando");
      mic.innerHTML = ICONO.parar;
    } catch {
      historial.push({ rol: "ia", texto: "⚠ No se pudo usar el micrófono. Revisa el permiso del sistema." });
      pintores.forEach((p) => p());
    }
  });
  return { enfocar: () => entrada.focus() };
}
