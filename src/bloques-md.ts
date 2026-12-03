// Bloques estilo Notion ⇄ Markdown (una línea = un bloque). Sin DOM: se prueba con scripts/test-bloques.mjs.

export type Tipo = "p" | "h1" | "h2" | "h3" | "lista" | "tarea" | "cita" | "divisor";
export interface Bloque { tipo: Tipo; texto: string; hecho?: boolean }

// shortcut: los bloques de código ``` se leen como párrafos línea a línea; añadir un tipo "codigo" si hace falta.
export function parsear(md: string): Bloque[] {
  return md.split(/\r?\n/).map((l): Bloque => {
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^(#{1,3}) (.*)$/))) return { tipo: `h${m[1].length}` as Tipo, texto: m[2] };
    if ((m = l.match(/^- \[([ xX])\] ?(.*)$/))) return { tipo: "tarea", texto: m[2], hecho: m[1] !== " " };
    if ((m = l.match(/^[-*] (.*)$/))) return { tipo: "lista", texto: m[1] };
    if ((m = l.match(/^> ?(.*)$/))) return { tipo: "cita", texto: m[1] };
    if (/^(---+|\*\*\*+)$/.test(l.trim())) return { tipo: "divisor", texto: "" };
    return { tipo: "p", texto: l };
  });
}

const PREFIJO: Record<Tipo, string> = { p: "", h1: "# ", h2: "## ", h3: "### ", lista: "- ", tarea: "", cita: "> ", divisor: "" };

export function serializar(bloques: Bloque[]): string {
  return bloques
    .map((b) => (b.tipo === "divisor" ? "---" : b.tipo === "tarea" ? `- [${b.hecho ? "x" : " "}] ${b.texto}` : PREFIJO[b.tipo] + b.texto))
    .join("\n");
}

/** Atajos de Markdown al escribir al principio de un párrafo, como en Notion. */
export function atajo(texto: string): { tipo: Tipo; resto: string } | null {
  const reglas: [RegExp, Tipo][] = [[/^### /, "h3"], [/^## /, "h2"], [/^# /, "h1"], [/^\[ ?\] /, "tarea"], [/^[-*] /, "lista"], [/^> /, "cita"], [/^---$/, "divisor"]];
  for (const [re, tipo] of reglas) if (re.test(texto)) return { tipo, resto: texto.replace(re, "") };
  return null;
}
