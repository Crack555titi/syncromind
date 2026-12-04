// Racha de gimnasio (sin dependencias, se prueba con Node). Un día de descanso entre sesiones no la corta;
// dos días seguidos sin entrenar, sí.

const MS_DIA = 86_400_000;
const dia = (f: string) => Math.round(Date.UTC(+f.slice(0, 4), +f.slice(5, 7) - 1, +f.slice(8, 10)) / MS_DIA);

/** `fechas`: días con al menos un registro (AAAA-MM-DD). `hoy` en el mismo formato. Cuenta días entrenados. */
export function racha(fechas: string[], hoy: string) {
  const dias = [...new Set(fechas.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).map(dia))].sort((a, b) => a - b);
  let mejor = 0;
  let actual = 0;
  dias.forEach((d, i) => {
    actual = i > 0 && d - dias[i - 1] <= 2 ? actual + 1 : 1;
    mejor = Math.max(mejor, actual);
  });
  const ultima = dias.length ? dias[dias.length - 1] : null;
  const viva = ultima !== null && dia(hoy) - ultima <= 2;
  return { actual: viva ? actual : 0, mejor, ultima: ultima === null ? null : new Date(ultima * MS_DIA).toISOString().slice(0, 10) };
}
