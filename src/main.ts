import { montarBoveda } from "./boveda";
import { montarEstudio } from "./estudio";
import { montarGimnasio } from "./gimnasio";

const MODULOS: Record<string, () => void> = { boveda: montarBoveda, estudio: montarEstudio, gimnasio: montarGimnasio };
const dashboard = document.getElementById("dashboard")!;

// Enrutado por hash: cada módulo tiene su vista `vista-<id>`.
function enrutar() {
  const id = location.hash.slice(1);
  const montar = MODULOS[id];
  dashboard.hidden = !!montar;
  for (const m of Object.keys(MODULOS)) document.getElementById(`vista-${m}`)!.hidden = m !== id;
  montar?.();
}

window.addEventListener("hashchange", enrutar);
enrutar();
