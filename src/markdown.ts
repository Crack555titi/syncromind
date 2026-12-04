// Markdown → HTML SANEADO (DOMPurify) con [[enlaces internos]] al estilo Obsidian.
// Es el único punto donde contenido del usuario se convierte en HTML.
import DOMPurify from "dompurify";
import { marked } from "marked";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** [[destino]], [[destino|alias]] y [[destino#sección]] → enlace interno con data-nota. */
export function enlacesInternos(md: string) {
  return md.replace(/\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]+))?\]\]/g, (_, destino: string, seccion?: string, alias?: string) =>
    `<a class="enlace-interno" data-nota="${escapar(destino.trim())}"${seccion?.trim() ? ` data-seccion="${escapar(seccion.trim())}"` : ""}>${escapar((alias ?? (seccion?.trim() ? `${destino.trim()} › ${seccion.trim()}` : destino)).trim())}</a>`);
}

/** `> [!NOTE] texto` / `> [!WARN] texto` → callout (mismo formato que el Anotador). */
const callouts = (md: string) =>
  md.replace(/^> ?\[!(\w+)\] ?(.*)$/gm, (_, v: string, t: string) =>
    `<div class="callout" data-variante="${/^(WARN|WARNING|CAUTION|DANGER)$/i.test(v) ? "WARN" : "NOTE"}">${escapar(t)}</div>`);

// ==resaltado== (como en Obsidian) → <mark>. Subrayado: <u>texto</u> (HTML que DOMPurify permite).
marked.use({
  extensions: [{
    name: "resaltado",
    level: "inline",
    start: (src: string) => src.indexOf("=="),
    tokenizer(src: string) {
      const m = /^==(?=\S)([^=\n]*?\S)==/.exec(src);
      if (m) return { type: "resaltado", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(t) {
      return `<mark>${this.parser.parseInline(t.tokens ?? [])}</mark>`;
    },
  }],
});

const SANEAR = { FORBID_TAGS: ["style", "form", "iframe"], FORBID_ATTR: ["style"] };

/** Una línea (bloque del Anotador) con formato en línea: negrita, cursiva, subrayado, resaltado, código, [[enlaces]]. */
export function renderizarLinea(texto: string): string {
  return DOMPurify.sanitize(marked.parseInline(enlacesInternos(texto), { async: false, gfm: true }), SANEAR);
}

export function renderizar(md: string): string {
  const html = marked.parse(enlacesInternos(callouts(md)), { async: false, gfm: true });
  return DOMPurify.sanitize(html, SANEAR);
}
