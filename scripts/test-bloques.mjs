// Autoprueba del conversor bloques ⇄ Markdown (Node ejecuta .ts quitando los tipos).
import assert from "node:assert/strict";
import { atajo, parsear, separar, serializar, unir } from "../src/bloques-md.ts";

const md = "# Título\n## Sub\n### Sub2\nTexto normal\n- uno\n* dos\n- [ ] pendiente\n- [x] hecha\n> cita\n---\n\nfin";
const b = parsear(md);
assert.deepEqual(b.map((x) => x.tipo), ["h1", "h2", "h3", "p", "lista", "lista", "tarea", "tarea", "cita", "divisor", "p", "p"]);
assert.equal(b[7].hecho, true);
assert.equal(serializar(b), md.replace("* dos", "- dos"), "ida y vuelta (solo normaliza * a -)");
assert.equal(serializar(parsear("")), "");
assert.equal(serializar(parsear("#sin espacio")), "#sin espacio", "no es título sin espacio");

// Callouts, código y tablas
const rico = "> [!NOTE] Idea clave\n> [!WARN] Cuidado\n```rust\nfn main() {\n    println!(\"|hola|\");\n}\n```\n| Día | Ejercicio |\n| --- | --- |\n| Lunes | Sentadilla |\n| Martes | a \\| b |\nfin";
const r = parsear(rico);
assert.deepEqual(r.map((x) => x.tipo), ["callout", "callout", "codigo", "tabla", "p"]);
assert.equal(r[0].variante, "NOTE");
assert.equal(r[1].variante, "WARN");
assert.equal(r[2].lenguaje, "rust");
assert.equal(r[2].texto, 'fn main() {\n    println!("|hola|");\n}');
assert.deepEqual(r[3].filas, [["Día", "Ejercicio"], ["Lunes", "Sentadilla"], ["Martes", "a | b"]]);
assert.equal(serializar(r), rico, "ida y vuelta con callouts, código y tablas");
assert.equal(parsear("> [!WARNING] x")[0].variante, "WARN");
assert.deepEqual(parsear("```\nsin cerrar")[0], { tipo: "codigo", lenguaje: "", texto: "sin cerrar" });

// Atajos
assert.deepEqual(atajo("# hola"), { tipo: "h1", resto: "hola" });
assert.deepEqual(atajo("[] x"), { tipo: "tarea", resto: "x" });
assert.deepEqual(atajo("```"), { tipo: "codigo", resto: "" });
assert.equal(atajo("hola # no"), null);

// Propiedades (frontmatter)
const fm = "---\nmateria: Física\nestado: pendiente\ntags:\n  - clase\n  - examen\ntipo_sesion: Estudio\n---\n# Cuerpo";
const s = separar(fm);
assert.deepEqual(s.props, [["materia", "Física"], ["estado", "pendiente"], ["tags", "clase, examen"], ["tipo_sesion", "Estudio"]]);
assert.equal(s.cuerpo, "# Cuerpo");
assert.equal(unir(s.props, s.cuerpo), "---\nmateria: Física\nestado: pendiente\ntags: [clase, examen]\ntipo_sesion: Estudio\n---\n# Cuerpo");
assert.deepEqual(separar("sin fm"), { props: null, cuerpo: "sin fm" });
assert.equal(unir([], "x"), "x");
assert.deepEqual(separar("---\ntags: [a, b]\n---\n").props, [["tags", "a, b"]]);
// 3: una línea suelta con «|» no es una tabla (no se le agrega «| --- |»)
for (const texto of ["| nota al margen", "| a | b |\n| c | d |", "texto\n| suelta"]) {
  assert.ok(parsear(texto).every((x) => x.tipo === "p"), texto);
  assert.equal(serializar(parsear(texto)), texto, "sin cambios: " + texto);
}
assert.deepEqual(parsear("| A |\n| --- |\n| 1 |\n| --- |")[0].filas, [["A"], ["1"], ["---"]], "solo el 1.er separador es la cabecera");

// 2: claves con acentos se editan; YAML que no se entiende se conserva intacto
const tilde = separar("---\nduración: 5\nmateria: Física\n---\nx");
assert.deepEqual(tilde.props, [["duración", "5"], ["materia", "Física"]]);
assert.equal(tilde.crudo, undefined);
for (const raro of [
  "---\nautor:\n  nombre: Ana\n  rol: x\nmateria: F\n---\ncuerpo",
  "---\nresumen: |\n  línea 1\n  línea 2\n---\ncuerpo",
  "---\n# comentario\ntags: [a]\n---\ncuerpo",
  "---\nmateria: F\n  - suelto\n---\ncuerpo",
]) {
  const r = separar(raro);
  assert.ok(r.crudo, "debe quedar como no editable: " + raro);
  assert.equal(unir([["materia", "CAMBIADA"]], r.cuerpo, r.crudo), raro, "frontmatter intacto");
}
console.log("bloques self-test OK");

// Clic sobre texto formateado → posición en el crudo
{
  const { crudoDesde } = await import("../src/bloques-md.ts");
  const c = "hola **mundo** y ==resaltado== <u>sub</u>";
  assert.equal(crudoDesde(c, 0), 0);
  assert.equal(crudoDesde(c, 5), 7, "dentro de la negrita, tras **");
  assert.equal(crudoDesde(c, 10), 14, "tras la negrita cerrada");
  assert.equal(crudoDesde(c, 999), c.length);
  console.log("crudoDesde OK");
}

// Idioma de las respuestas (voz)
{
  globalThis.navigator ??= { language: "es-AR" };
  const { detectarIdioma } = await import("../src/idioma.ts");
  assert.equal(detectarIdioma("The force is equal to the mass times the acceleration", "es"), "en");
  assert.equal(detectarIdioma("La fuerza es igual a la masa por la aceleración", "en"), "es");
  assert.equal(detectarIdioma("A força é igual à massa vezes a aceleração, você não acha?", "es"), "pt");
  assert.equal(detectarIdioma("Die Kraft ist gleich der Masse und nicht mehr", "es"), "de");
  assert.equal(detectarIdioma("ok", "fr"), "fr", "poco texto: idioma por defecto");
  console.log("detectarIdioma OK");
}
