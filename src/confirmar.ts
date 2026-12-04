// Diálogo de confirmación propio (en lugar de confirm()): claro, accesible y con estilo de la app.
// Usa <dialog> nativo: Esc cancela y el foco queda dentro mientras está abierto.

let dialogo: HTMLDialogElement | null = null;

export function confirmar(titulo: string, texto: string, aceptar = "ELIMINAR"): Promise<boolean> {
  if (!dialogo) {
    dialogo = document.createElement("dialog");
    dialogo.className = "dialogo";
    document.body.append(dialogo);
  }
  const d = dialogo;
  const h = document.createElement("h2");
  h.className = "dialogo-titulo";
  h.textContent = titulo;
  const p = document.createElement("p");
  p.className = "dialogo-texto";
  p.textContent = texto;
  const no = document.createElement("button");
  no.type = "button";
  no.className = "boton";
  no.textContent = "CANCELAR";
  const si = document.createElement("button");
  si.type = "button";
  si.className = "boton boton-critico";
  si.textContent = aceptar;
  const botones = document.createElement("div");
  botones.className = "controles dialogo-botones";
  botones.append(no, si);
  d.replaceChildren(h, p, botones);
  return new Promise((resolver) => {
    const cerrar = (valor: boolean) => {
      d.close();
      resolver(valor);
    };
    no.onclick = () => cerrar(false);
    si.onclick = () => cerrar(true);
    d.oncancel = (e) => {
      e.preventDefault();
      cerrar(false);
    };
    d.showModal();
    no.focus(); // lo seguro, por defecto
  });
}
