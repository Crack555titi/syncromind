// Fuente de escritura elegida por el usuario (Bóveda y Anotador). Se guarda en este dispositivo.
// Solo fuentes del sistema: nada se descarga (la app funciona sin conexión).
const FUENTES: Record<string, [string, string]> = {
  "": ["Fuente: predeterminada", ""],
  sans: ["Sans", 'system-ui, "Segoe UI", Roboto, sans-serif'],
  serif: ["Serif", 'Georgia, "Times New Roman", serif'],
  mono: ["Monoespaciada", "ui-monospace, Consolas, monospace"],
  manuscrita: ["Manuscrita", '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive'],
};
const CLAVE = "syncromind:fuente";

function aplicar(id: string) {
  const css = FUENTES[id]?.[1] ?? "";
  if (css) document.documentElement.style.setProperty("--fuente-escritura", css);
  else document.documentElement.style.removeProperty("--fuente-escritura");
  document.querySelectorAll<HTMLSelectElement>(".selector-fuente").forEach((s) => (s.value = id in FUENTES ? id : ""));
}

document.querySelectorAll<HTMLSelectElement>(".selector-fuente").forEach((s) => {
  s.replaceChildren(...Object.entries(FUENTES).map(([id, [nombre, css]]) => {
    const o = new Option(nombre, id);
    if (css) o.style.fontFamily = css;
    return o;
  }));
  s.addEventListener("change", () => {
    localStorage.setItem(CLAVE, s.value);
    aplicar(s.value);
  });
});
aplicar(localStorage.getItem(CLAVE) ?? "");

// Tamaño de letra: escala el texto de Bóveda y Anotador (los títulos crecen en proporción).
const TAMANOS: Record<string, string> = { "0.9": "Letra chica", "1": "Letra normal", "1.15": "Letra grande", "1.3": "Letra muy grande" };
const CLAVE_TAM = "syncromind:tamano";

function aplicarTamano(t: string) {
  if (!(t in TAMANOS)) t = "1";
  document.documentElement.style.setProperty("--escala-escritura", t);
  document.querySelectorAll<HTMLSelectElement>(".selector-tamano").forEach((s) => (s.value = t));
}
document.querySelectorAll<HTMLSelectElement>(".selector-tamano").forEach((s) => {
  s.replaceChildren(...Object.entries(TAMANOS).map(([v, n]) => new Option(n, v)));
  s.addEventListener("change", () => {
    localStorage.setItem(CLAVE_TAM, s.value);
    aplicarTamano(s.value);
  });
});
aplicarTamano(localStorage.getItem(CLAVE_TAM) ?? "1");
