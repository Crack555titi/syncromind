// Autoprueba del conversor bloques ⇄ Markdown (Node ejecuta .ts quitando los tipos).
import assert from "node:assert/strict";
import { atajo, parsear, serializar } from "../src/bloques-md.ts";

const md = "# Título\n## Sub\n### Sub2\nTexto normal\n- uno\n* dos\n- [ ] pendiente\n- [x] hecha\n> cita\n---\n\nfin";
const b = parsear(md);
assert.deepEqual(b.map((x) => x.tipo), ["h1", "h2", "h3", "p", "lista", "lista", "tarea", "tarea", "cita", "divisor", "p", "p"]);
assert.equal(b[7].hecho, true);
assert.equal(b[6].hecho, false);
assert.equal(serializar(b), md.replace("* dos", "- dos"), "ida y vuelta (solo normaliza * a -)");
assert.equal(serializar(parsear("")), "");
assert.equal(serializar(parsear("#sin espacio")), "#sin espacio", "no es título sin espacio");

assert.deepEqual(atajo("# hola"), { tipo: "h1", resto: "hola" });
assert.deepEqual(atajo("[] x"), { tipo: "tarea", resto: "x" });
assert.deepEqual(atajo("- "), { tipo: "lista", resto: "" });
assert.deepEqual(atajo("---"), { tipo: "divisor", resto: "" });
assert.equal(atajo("hola # no"), null);
console.log("bloques self-test OK");
