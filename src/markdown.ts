// Markdown → HTML SANEADO (DOMPurify) con [[enlaces internos]] al estilo Obsidian.
// Es el único punto donde contenido del usuario se convierte en HTML.
import DOMPurify from "dompurify";
import { marked } from "marked";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** [[destino]], [[destino|alias]] y [[destino#sección]] → enlace interno con data-nota. */
export function enlacesInternos(md: string) {
  return md.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, destino: string, alias?: string) =>
    `<a class="enlace-interno" data-nota="${escapar(destino.trim())}">${escapar((alias ?? destino).trim())}</a>`);
}

export function renderizar(md: string): string {
  const html = marked.parse(enlacesInternos(md), { async: false, gfm: true });
  return DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "iframe"], FORBID_ATTR: ["style"] });
}
