//! Google Calendar (u otro) por su «dirección secreta en formato iCal»: solo lectura, sin cuentas ni OAuth.
//! El enlace es un secreto: se guarda cifrado en la Bóveda y nunca vuelve a la interfaz.

use crate::boveda::Boveda;
use serde::Serialize;
use std::time::Duration;

const DATOS: &str = "calendario";
const MAX_ICS: usize = 5 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Evento {
    /// "2026-12-05" (día entero), "2026-12-05T10:00:00" (hora local) o con "Z" (UTC).
    pub inicio: String,
    pub fin: String,
    pub titulo: String,
}

pub fn validar_url(url: &str) -> Result<String, String> {
    let url = url.trim();
    let url = url
        .strip_prefix("webcal://")
        .map_or(url.to_string(), |r| format!("https://{r}"));
    if !url.starts_with("https://") || url.len() > 1000 || url.chars().any(char::is_whitespace) {
        return Err("Pega la «Dirección secreta en formato iCal» (empieza por https://).".into());
    }
    Ok(url)
}

pub fn guardar(b: &Boveda, url: &str) -> Result<(), String> {
    if url.trim().is_empty() {
        return b.guardar_datos(DATOS, b"");
    }
    b.guardar_datos(DATOS, validar_url(url)?.as_bytes())
}

pub fn url(b: &Boveda) -> Result<Option<String>, String> {
    Ok(b.leer_datos(DATOS)?
        .and_then(|d| String::from_utf8(d).ok())
        .filter(|u| !u.is_empty()))
}

/// Eventos entre `desde` y `hasta` (AAAA-MM-DD, inclusive), ordenados. None si no hay calendario conectado.
pub async fn eventos(
    b: &Boveda,
    http: &reqwest::Client,
    desde: &str,
    hasta: &str,
) -> Result<Option<Vec<Evento>>, String> {
    let Some(url) = url(b)? else { return Ok(None) };
    let r = http
        .get(&url)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "No se pudo leer el calendario (¿sin conexión?).".to_string())?;
    if !r.status().is_success() {
        return Err(format!(
            "El calendario respondió {}. Revisa el enlace en Ajustes.",
            r.status()
        ));
    }
    let cuerpo = r.bytes().await.map_err(|e| e.to_string())?;
    if cuerpo.len() > MAX_ICS {
        return Err("El calendario es demasiado grande.".into());
    }
    let mut v: Vec<Evento> = parsear(&String::from_utf8_lossy(&cuerpo))
        .into_iter()
        .filter(|e| {
            e.fin.get(..10).unwrap_or(&e.inicio) >= desde
                && e.inicio.get(..10).unwrap_or("") <= hasta
        })
        .collect();
    v.sort_by(|a, b| a.inicio.cmp(&b.inicio));
    v.truncate(50);
    Ok(Some(v))
}

/// Lee los VEVENT de un .ics.
/// shortcut: los eventos repetidos (RRULE) solo aparecen en su primera fecha y TZID se toma como hora local;
/// si hace falta, usar un crate de iCalendar.
pub fn parsear(ics: &str) -> Vec<Evento> {
    // Las líneas largas siguen en la siguiente con un espacio o tab al inicio.
    let texto = ics
        .replace("\r\n", "\n")
        .replace("\n ", "")
        .replace("\n\t", "");
    let mut eventos = Vec::new();
    let mut actual: Option<(String, String, String)> = None;
    for linea in texto.lines() {
        match linea {
            "BEGIN:VEVENT" => actual = Some(Default::default()),
            "END:VEVENT" => {
                if let Some((inicio, fin, titulo)) = actual.take()
                    && !inicio.is_empty()
                {
                    let fin = if fin.is_empty() { inicio.clone() } else { fin };
                    let titulo = if titulo.is_empty() {
                        "(sin título)".into()
                    } else {
                        titulo
                    };
                    eventos.push(Evento {
                        inicio,
                        fin,
                        titulo,
                    });
                }
            }
            _ => {
                let (Some(ev), Some((nombre, valor))) = (actual.as_mut(), linea.split_once(':'))
                else {
                    continue;
                };
                match nombre.split(';').next().unwrap_or("") {
                    "DTSTART" => ev.0 = fecha(valor).unwrap_or_default(),
                    "DTEND" => ev.1 = fecha(valor).unwrap_or_default(),
                    "SUMMARY" => {
                        ev.2 = valor
                            .replace("\\n", " ")
                            .replace("\\,", ",")
                            .replace("\\;", ";")
                            .replace("\\\\", "\\")
                    }
                    _ => {}
                }
            }
        }
    }
    eventos
}

/// 20261205 → 2026-12-05 · 20261205T100000 → 2026-12-05T10:00:00 · …Z se conserva (UTC).
fn fecha(v: &str) -> Option<String> {
    let v = v.trim();
    let d = |s: &str| format!("{}-{}-{}", &s[0..4], &s[4..6], &s[6..8]);
    let digitos = |s: &str| s.bytes().all(|c| c.is_ascii_digit());
    match v.len() {
        8 if digitos(v) => Some(d(v)),
        15 | 16 if digitos(&v[..8]) && &v[8..9] == "T" && digitos(&v[9..15]) => Some(format!(
            "{}T{}:{}:{}{}",
            d(v),
            &v[9..11],
            &v[11..13],
            &v[13..15],
            if v.ends_with('Z') { "Z" } else { "" }
        )),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_eventos_ics() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261205\r\nDTEND;VALUE=DATE:20261206\r\nSUMMARY:Parcial de f\r\n ísica\\, tema 3\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20261204T130000Z\r\nSUMMARY:Gimnasio\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=America/Buenos_Aires:20261210T090000\r\nDTEND;TZID=America/Buenos_Aires:20261210T100000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:sin fecha\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let e = parsear(ics);
        assert_eq!(e.len(), 3);
        assert_eq!(
            e[0],
            Evento {
                inicio: "2026-12-05".into(),
                fin: "2026-12-06".into(),
                titulo: "Parcial de física, tema 3".into()
            }
        );
        assert_eq!(
            (e[1].inicio.as_str(), e[1].fin.as_str()),
            ("2026-12-04T13:00:00Z", "2026-12-04T13:00:00Z")
        );
        assert_eq!(
            (e[2].inicio.as_str(), e[2].titulo.as_str()),
            ("2026-12-10T09:00:00", "(sin título)")
        );
        assert_eq!(fecha("2026120"), None);
    }

    #[test]
    fn urls() {
        assert_eq!(
            validar_url(" webcal://x.com/a.ics ").unwrap(),
            "https://x.com/a.ics"
        );
        assert!(validar_url("http://x.com/a.ics").is_err());
        assert!(validar_url("file:///etc/passwd").is_err());
        let b = Boveda::de_prueba("calendario");
        assert_eq!(url(&b).unwrap(), None);
        guardar(&b, "https://calendar.google.com/x/basic.ics").unwrap();
        assert!(url(&b).unwrap().is_some());
        guardar(&b, "").unwrap();
        assert_eq!(url(&b).unwrap(), None);
    }
}
