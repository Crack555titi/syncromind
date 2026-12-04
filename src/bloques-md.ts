// Bloques estilo Notion ⇄ Markdown. Sin DOM: se prueba con scripts/test-bloques.mjs.
// Una línea = un bloque, salvo el código (``` … ```) y las tablas (líneas seguidas que empiezan por |).

export type Tipo = "p" | "h1" | "h2" | "h3" | "lista" | "tarea" | "cita" | "divisor" | "callout" | "codigo" | "tabla";
export type Variante = "NOTE" | "WARN";
export interface Bloque {
  tipo: Tipo;
  texto: string;
  hecho?: boolean;
  variante?: Variante;
  lenguaje?: string;
  filas?: string[][];
}

const celdas = (linea: string) =>
  linea.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const esSeparador = (fila: string[]) => fila.length > 0 && fila.every((c) => /^:?-{3,}:?$/.test(c));

export function parsear(md: string): Bloque[] {
  const lineas = md.split(/\r?\n/);
  const out: Bloque[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^```(\S*)\s*$/))) {
      const cuerpo: string[] = [];
      while (++i < lineas.length && !/^```\s*$/.test(lineas[i])) cuerpo.push(lineas[i]);
      out.push({ tipo: "codigo", lenguaje: m[1], texto: cuerpo.join("\n") });
    } else if (l.trimStart().startsWith("|") && esSeparador(celdas(lineas[i + 1] ?? ""))) {
      // Tabla solo si la 2.ª línea es la fila separadora (regla GFM): «| nota» suelta sigue siendo un párrafo.
      const filas: string[][] = [celdas(l)];
      for (i += 2; i < lineas.length && lineas[i].trimStart().startsWith("|"); i++) filas.push(celdas(lineas[i]));
      i--;
      const ancho = Math.max(...filas.map((f) => f.length));
      out.push({ tipo: "tabla", texto: "", filas: filas.map((f) => [...f, ...Array(ancho - f.length).fill("")]) });
    } else if ((m = l.match(/^> ?\[!(\w+)\] ?(.*)$/))) {
      out.push({ tipo: "callout", variante: /^(WARN|WARNING|CAUTION|DANGER)$/i.test(m[1]) ? "WARN" : "NOTE", texto: m[2] });
    } else if ((m = l.match(/^(#{1,3}) (.*)$/))) out.push({ tipo: `h${m[1].length}` as Tipo, texto: m[2] });
    else if ((m = l.match(/^- \[([ xX])\] ?(.*)$/))) out.push({ tipo: "tarea", texto: m[2], hecho: m[1] !== " " });
    else if ((m = l.match(/^[-*] (.*)$/))) out.push({ tipo: "lista", texto: m[1] });
    else if ((m = l.match(/^> ?(.*)$/))) out.push({ tipo: "cita", texto: m[1] });
    else if (/^(---+|\*\*\*+)$/.test(l.trim())) out.push({ tipo: "divisor", texto: "" });
    else out.push({ tipo: "p", texto: l });
  }
  return out;
}

const PREFIJO: Partial<Record<Tipo, string>> = { h1: "# ", h2: "## ", h3: "### ", lista: "- ", cita: "> " };
const fila = (f: string[]) => `| ${f.map((c) => c.replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ")} |`;

export function serializar(bloques: Bloque[]): string {
  return bloques
    .map((b) => {
      switch (b.tipo) {
        case "divisor": return "---";
        case "tarea": return `- [${b.hecho ? "x" : " "}] ${b.texto}`;
        case "callout": return `> [!${b.variante ?? "NOTE"}] ${b.texto}`;
        case "codigo": return "```" + (b.lenguaje ?? "") + "\n" + b.texto + "\n```";
        case "tabla": {
          const [cab = [""], ...resto] = b.filas ?? [];
          return [fila(cab), fila(cab.map(() => "---")), ...resto.map(fila)].join("\n");
        }
        default: return (PREFIJO[b.tipo] ?? "") + b.texto;
      }
    })
    .join("\n");
}

/** Atajos de Markdown al escribir al principio de un párrafo, como en Notion. */
export function atajo(texto: string): { tipo: Tipo; resto: string } | null {
  const reglas: [RegExp, Tipo][] = [[/^### /, "h3"], [/^## /, "h2"], [/^# /, "h1"], [/^\[ ?\] /, "tarea"], [/^[-*] /, "lista"], [/^> /, "cita"], [/^---$/, "divisor"], [/^```$/, "codigo"]];
  for (const [re, tipo] of reglas) if (re.test(texto)) return { tipo, resto: texto.replace(re, "") };
  return null;
}

// ---- Propiedades (frontmatter YAML simple: «clave: valor» y listas «- x» o [a, b]) ----

export type Propiedades = [string, string][];

/**
 * `crudo` = el bloque `---…---` original cuando tiene algo que no se sabe reescribir sin perder datos
 * (valores anidados, multilínea, comentarios…): se conserva tal cual y las propiedades quedan de solo lectura.
 */
export function separar(md: string): { props: Propiedades | null; cuerpo: string; crudo?: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return { props: null, cuerpo: md };
  const props: Propiedades = [];
  let entendido = true;
  let enLista = false; // tras «clave:» vacía pueden venir «  - item»
  for (const linea of m[1].split(/\r?\n/)) {
    const kv = linea.match(/^([\p{L}\p{N}_-]+):(?:[ \t]+(.*))?$/u);
    const item = linea.match(/^\s+-\s+(.*)$/);
    if (kv && !/^[|>]/.test(kv[2] ?? "")) {
      props.push([kv[1], (kv[2] ?? "").replace(/^\[(.*)\]$/, "$1").trim()]);
      enLista = !kv[2];
    } else if (item && enLista) {
      const ult = props[props.length - 1];
      ult[1] = ult[1] ? `${ult[1]}, ${item[1].trim()}` : item[1].trim();
    } else if (linea.trim()) entendido = false;
  }
  const cuerpo = md.slice(m[0].length);
  return entendido ? { props, cuerpo } : { props, cuerpo, crudo: /\n$/.test(m[0]) ? m[0] : `${m[0]}\n` };
}

export function unir(props: Propiedades | null, cuerpo: string, crudo?: string): string {
  if (crudo) return crudo + cuerpo; // frontmatter no editable: intacto
  if (!props?.length) return cuerpo;
  const lineas = props.map(([k, v]) => (k === "tags" ? `${k}: [${v.split(",").map((t) => t.trim()).filter(Boolean).join(", ")}]` : `${k}: ${v}`));
  return `---\n${lineas.join("\n")}\n---\n${cuerpo}`;
}

/** Posición en el texto crudo (con **, ==, <u>…) que corresponde a `visibles` caracteres del texto ya formateado. */
export function crudoDesde(crudo: string, visibles: number): number {
  const marca = /\*\*|==|<\/?u>|~~|[*`]/y;
  let i = 0;
  let vistos = 0;
  while (i < crudo.length) {
    marca.lastIndex = i;
    const m = marca.exec(crudo);
    if (m) i += m[0].length;
    else if (vistos === visibles) break;
    else (i++, vistos++);
  }
  return i;
}
