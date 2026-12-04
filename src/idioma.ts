// Detección de idioma ligera (palabras frecuentes), para elegir la voz con la que la IA lee en voz alta.
// shortcut: solo es/en/pt/fr/it/de; para otros devuelve el idioma del sistema. Usar Intl/IA si hace falta más.
const PALABRAS: Record<string, string[]> = {
  es: ["el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "es", "por", "para", "con", "no", "se", "del", "lo", "como", "pero", "muy", "está"],
  en: ["the", "and", "of", "to", "is", "in", "it", "you", "that", "this", "for", "with", "are", "was", "what", "how", "be", "not", "can", "your"],
  pt: ["o", "os", "as", "de", "que", "e", "em", "um", "uma", "é", "não", "para", "com", "do", "da", "você", "mais", "isso", "como", "muito"],
  fr: ["le", "la", "les", "de", "et", "est", "un", "une", "que", "en", "des", "du", "pour", "pas", "vous", "je", "il", "ce", "qui", "avec"],
  it: ["il", "lo", "la", "di", "che", "e", "è", "un", "una", "per", "non", "con", "sono", "gli", "del", "della", "come", "anche", "questo"],
  de: ["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "zu", "ich", "sie", "es", "mit", "auf", "für", "den", "von", "wie", "auch"],
};

export function detectarIdioma(texto: string, porDefecto = navigator.language.slice(0, 2)): string {
  const palabras = texto.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  let mejor = porDefecto;
  let puntos = 1; // al menos 2 coincidencias para cambiar de idioma
  for (const [idioma, lista] of Object.entries(PALABRAS)) {
    const n = palabras.filter((p) => lista.includes(p)).length + (idioma === "es" && /[ñ¿¡]/.test(texto) ? 3 : 0);
    if (n > puntos) [mejor, puntos] = [idioma, n];
  }
  return mejor;
}
