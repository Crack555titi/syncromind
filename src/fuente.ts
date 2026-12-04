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
