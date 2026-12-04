// Hojas de cálculo y presentaciones como notas Markdown de la Bóveda (cifradas, con versiones y sincronizables).
// Una nota es un documento si su frontmatter dice `tipo: hoja` o `tipo: presentacion`.
// Sin dependencias: se prueba con Node (scripts/test-bloques.mjs). Las fórmulas se interpretan aquí, nunca con eval.

export type TipoDoc = "hoja" | "presentacion" | null;

/** Separa el frontmatter YAML (con sus `---`) del cuerpo. */
export function partir(md: string): [string, string] {
  const m = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? [m[0], md.slice(m[0].length)] : ["", md];
}

export function tipoDoc(md: string): TipoDoc {
  const t = partir(md)[0].match(/^tipo:\s*(hoja|presentacion)\s*$/m)?.[1];
  return (t as TipoDoc) ?? null;
}

// ---------- Hoja de cálculo: tabla Markdown ⇄ celdas ----------

export const letra = (c: number): string => (c >= 26 ? letra(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + (c % 26));

function celdasDeFila(l: string) {
  const sin = l.trim().replace(/^\|/, "").replace(/\|$/, "");
  return sin.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Cuerpo de la nota → matriz de celdas (sin la fila de cabecera A, B, C…). Mínimo 1×1. */
export function leerHoja(cuerpo: string): string[][] {
  const filas = cuerpo.split(/\r?\n/).filter((l) => l.trim().startsWith("|"));
  const datos = filas.slice(2).map(celdasDeFila); // 0 = cabecera, 1 = separador
  const ancho = Math.max(1, ...datos.map((f) => f.length), filas[0] ? celdasDeFila(filas[0]).length : 1);
  const m = (datos.length ? datos : [[]]).map((f) => Array.from({ length: ancho }, (_, i) => f[i] ?? ""));
  return m;
}

export function escribirHoja(celdas: string[][]): string {
  const ancho = Math.max(1, ...celdas.map((f) => f.length));
  const fila = (v: string[]) => `| ${v.map((c) => c.replace(/\|/g, "\\|").replace(/\r?\n/g, " ")).join(" | ")} |`;
  return [fila(Array.from({ length: ancho }, (_, i) => letra(i))), fila(Array(ancho).fill("---")), ...celdas.map((f) => fila(Array.from({ length: ancho }, (_, i) => f[i] ?? "")))].join("\n") + "\n";
}

export function csv(celdas: string[][], valor: (f: number, c: number) => string) {
  const q = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return celdas.map((f, i) => f.map((_, j) => q(valor(i, j))).join(",")).join("\r\n");
}

// ---------- Fórmulas: =A1+B2*2, =SUMA(A1:A5), PROMEDIO, MIN, MAX, CONTAR (y sus nombres en inglés) ----------

const FUNCIONES: Record<string, (v: number[]) => number> = {
  SUMA: (v) => v.reduce((a, b) => a + b, 0),
  PROMEDIO: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0),
  MIN: (v) => (v.length ? Math.min(...v) : 0),
  MAX: (v) => (v.length ? Math.max(...v) : 0),
  CONTAR: (v) => v.length,
};
const ALIAS: Record<string, string> = { SUM: "SUMA", AVERAGE: "PROMEDIO", AVG: "PROMEDIO", COUNT: "CONTAR" };

const ref = (r: string): [number, number] => {
  const m = r.match(/^([A-Z]+)(\d+)$/)!;
  const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [Number(m[2]) - 1, col];
};

/** Valor mostrado de la celda (f, c): número formateable, texto, o #ERROR / #CICLO / #DIV/0. */
export function evaluar(celdas: string[][], f: number, c: number, visitando = new Set<string>()): string | number {
  const crudo = celdas[f]?.[c] ?? "";
  if (!crudo.startsWith("=")) {
    const n = Number(crudo.replace(",", "."));
    return crudo.trim() !== "" && Number.isFinite(n) ? n : crudo;
  }
  const clave = `${f},${c}`;
  if (visitando.has(clave)) return "#CICLO";
  visitando.add(clave);
  try {
    return calcular(crudo.slice(1), celdas, visitando);
  } catch (e) {
    return e instanceof Error && e.message.startsWith("#") ? e.message : "#ERROR";
  } finally {
    visitando.delete(clave);
  }
}

function numeroDe(celdas: string[][], r: string, visitando: Set<string>): number | null {
  const [f, c] = ref(r);
  const v = evaluar(celdas, f, c, visitando);
  if (typeof v === "string" && v.startsWith("#")) throw new Error(v);
  return typeof v === "number" ? v : null;
}

function calcular(expr: string, celdas: string[][], visitando: Set<string>): number {
  const fichas = expr.toUpperCase().match(/\d+(?:[.,]\d+)?|[A-Z]+\d+:[A-Z]+\d+|[A-Z]+\d+|[A-Z]+|[-+*/(),;]|\S/g) ?? [];
  let i = 0;
  const ver = () => fichas[i];
  const tomar = (esperado?: string) => {
    const t = fichas[i++];
    if (t === undefined || (esperado && t !== esperado)) throw new Error("#ERROR");
    return t;
  };
  const suma = (): number => {
    let v = producto();
    while (ver() === "+" || ver() === "-") v = tomar() === "+" ? v + producto() : v - producto();
    return v;
  };
  const producto = (): number => {
    let v = unario();
    while (ver() === "*" || ver() === "/") {
      if (tomar() === "*") v *= unario();
      else {
        const d = unario();
        if (d === 0) throw new Error("#DIV/0");
        v /= d;
      }
    }
    return v;
  };
  const unario = (): number => (ver() === "-" ? (tomar(), -unario()) : ver() === "+" ? (tomar(), unario()) : atomo());
  const atomo = (): number => {
    const t = tomar();
    if (t === "(") {
      const v = suma();
      tomar(")");
      return v;
    }
    if (/^\d/.test(t)) return Number(t.replace(",", "."));
    if (/^[A-Z]+\d+$/.test(t)) return numeroDe(celdas, t, visitando) ?? 0;
    const nombre = ALIAS[t] ?? t;
    if (FUNCIONES[nombre]) {
      tomar("(");
      const valores: number[] = [];
      while (ver() !== ")") {
        const a = ver();
        if (a && /^[A-Z]+\d+:[A-Z]+\d+$/.test(a)) {
          tomar();
          const [[f1, c1], [f2, c2]] = a.split(":").map(ref);
          if ((Math.abs(f2 - f1) + 1) * (Math.abs(c2 - c1) + 1) > 10_000) throw new Error("#ERROR");
          for (let f = Math.min(f1, f2); f <= Math.max(f1, f2); f++)
            for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
              const v = numeroDe(celdas, letra(c) + (f + 1), visitando);
              if (v !== null) valores.push(v);
            }
        } else valores.push(suma());
        if (ver() === "," || ver() === ";") tomar();
        else if (ver() !== ")") throw new Error("#ERROR");
      }
      tomar(")");
      return FUNCIONES[nombre](valores);
    }
    throw new Error("#ERROR");
  };
  const v = suma();
  if (i !== fichas.length || !Number.isFinite(v)) throw new Error("#ERROR");
  return v;
}

// ---------- Presentación: diapositivas separadas por una línea `---` ----------

export function diapositivas(cuerpo: string): string[] {
  const d = cuerpo.split(/^\s*---\s*$/m).map((s) => s.trim());
  const llenas = d.filter(Boolean);
  return llenas.length ? llenas : [""];
}

export function nuevoDocumento(tipo: "hoja" | "presentacion", titulo: string): string {
  return tipo === "hoja"
    ? `---\ntipo: hoja\n---\n${escribirHoja(Array.from({ length: 5 }, () => ["", "", "", ""]))}`
    : `---\ntipo: presentacion\n---\n# ${titulo}\n\nSubtítulo o autor\n\n---\n\n## Segunda diapositiva\n\n- Una idea por línea\n`;
}
