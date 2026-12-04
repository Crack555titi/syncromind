//! Panel enlazado del Inicio: fuentes que elige el usuario (precio de una cripto o titulares de un feed
//! RSS/Atom), con el último valor guardado cifrado para mostrarlo sin conexión. Cada fuente puede
//! enlazarse a una nota de la Bóveda (p. ej. «Finanzas/Bitcoin»).

use crate::boveda::{self, Boveda};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DATOS: &str = "fuentes";
const MAX_RESPUESTA: usize = 2 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Tipo {
    /// `valor` = id de CoinGecko (bitcoin, ethereum…). Precio en dólares.
    Cripto,
    /// `valor` = URL https de un feed RSS o Atom. Muestra el titular más reciente.
    Noticias,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Lectura {
    pub texto: String,
    pub numero: Option<f64>,
    pub hora_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Fuente {
    pub id: u64,
    pub nombre: String,
    pub tipo: Tipo,
    pub valor: String,
    pub nota: Option<String>,
    pub ultimo: Option<Lectura>,
    /// Error de la última actualización (sin conexión, etc.). No se guarda.
    #[serde(default, skip_deserializing)]
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Fuentes(Mutex<()>);

fn ahora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn leer(b: &Boveda) -> Result<Vec<Fuente>, String> {
    Ok(match b.leer_datos(DATOS)? {
        Some(d) if !d.is_empty() => serde_json::from_slice(&d).map_err(|e| e.to_string())?,
        _ => vec![],
    })
}

/// Valida lo que escribe el usuario. Devuelve el `valor` normalizado.
pub fn validar(
    nombre: &str,
    tipo: Tipo,
    valor: &str,
    nota: Option<&str>,
) -> Result<String, String> {
    if nombre.trim().is_empty() || nombre.chars().count() > 40 {
        return Err("Ponle un nombre a la fuente (máx. 40 caracteres).".into());
    }
    if let Some(n) = nota {
        boveda::validar(n)?;
    }
    let valor = valor.trim();
    match tipo {
        Tipo::Cripto => {
            let id = valor.to_lowercase();
            if id.is_empty()
                || id.len() > 60
                || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            {
                return Err(
                    "Escribe el id de la moneda en CoinGecko, p. ej. bitcoin o ethereum.".into(),
                );
            }
            Ok(id)
        }
        Tipo::Noticias => {
            if !valor.starts_with("https://")
                || valor.len() > 1000
                || valor.chars().any(|c| c.is_whitespace() || c.is_control())
            {
                return Err("Pega la dirección https:// del feed RSS o Atom.".into());
            }
            Ok(valor.into())
        }
    }
}

/// Texto plano seguro: sin etiquetas, entidades básicas resueltas, espacios colapsados, recortado.
fn limpiar(t: &str) -> String {
    let t = t.trim();
    let t = t
        .strip_prefix("<![CDATA[")
        .and_then(|x| x.strip_suffix("]]>"))
        .unwrap_or(t);
    let mut sin = String::new();
    let mut dentro = false;
    for c in t.chars() {
        match c {
            '<' => dentro = true,
            '>' if dentro => dentro = false,
            _ if !dentro => sin.push(c),
            _ => {}
        }
    }
    let sin = sin
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    sin.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(200)
        .collect()
}

/// Titular más reciente de un feed RSS (`<item>`) o Atom (`<entry>`).
pub fn primer_titular(xml: &str) -> Option<String> {
    let inicio = [xml.find("<item"), xml.find("<entry")]
        .into_iter()
        .flatten()
        .min()?;
    let resto = &xml[inicio..];
    let a = resto.find("<title")?;
    let a = a + resto[a..].find('>')? + 1;
    let f = a + resto[a..].find("</title>")?;
    Some(limpiar(&resto[a..f])).filter(|t| !t.is_empty())
}

async fn consultar(http: &reqwest::Client, f: &Fuente) -> Result<Lectura, String> {
    let url = match f.tipo {
        Tipo::Cripto => format!(
            "https://api.coingecko.com/api/v3/simple/price?ids={}&vs_currencies=usd",
            f.valor
        ),
        Tipo::Noticias => f.valor.clone(),
    };
    let r = http
        .get(&url)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| "Sin conexión".to_string())?;
    if !r.status().is_success() {
        return Err(format!("La fuente respondió {}", r.status()));
    }
    let cuerpo = r.bytes().await.map_err(|_| "Sin conexión".to_string())?;
    if cuerpo.len() > MAX_RESPUESTA {
        return Err("Respuesta demasiado grande".into());
    }
    let hora_ms = ahora_ms();
    match f.tipo {
        Tipo::Cripto => {
            let v: serde_json::Value =
                serde_json::from_slice(&cuerpo).map_err(|_| "Respuesta inesperada")?;
            let n = v[&f.valor]["usd"]
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or("Moneda no encontrada")?;
            Ok(Lectura {
                texto: format!("US$ {n}"),
                numero: Some(n),
                hora_ms,
            })
        }
        Tipo::Noticias => {
            let t = primer_titular(&String::from_utf8_lossy(&cuerpo))
                .ok_or("El feed no tiene titulares")?;
            Ok(Lectura {
                texto: t,
                numero: None,
                hora_ms,
            })
        }
    }
}

impl Fuentes {
    fn con(
        &self,
        b: &Boveda,
        f: impl FnOnce(&mut Vec<Fuente>) -> Result<(), String>,
    ) -> Result<Vec<Fuente>, String> {
        let _g = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let mut v = leer(b)?;
        f(&mut v)?;
        b.guardar_datos(DATOS, &serde_json::to_vec(&v).map_err(|e| e.to_string())?)?;
        Ok(v)
    }

    pub fn listar(&self, b: &Boveda) -> Result<Vec<Fuente>, String> {
        leer(b)
    }

    pub fn crear(
        &self,
        b: &Boveda,
        nombre: &str,
        tipo: Tipo,
        valor: &str,
        nota: Option<String>,
    ) -> Result<Vec<Fuente>, String> {
        let nota = nota.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
        let valor = validar(nombre, tipo, valor, nota.as_deref())?;
        self.con(b, |v| {
            if v.len() >= 12 {
                return Err("Como mucho 12 fuentes.".into());
            }
            let id = v.iter().map(|f| f.id).max().unwrap_or(0) + 1;
            v.push(Fuente {
                id,
                nombre: nombre.trim().into(),
                tipo,
                valor,
                nota,
                ultimo: None,
                error: None,
            });
            Ok(())
        })
    }

    pub fn eliminar(&self, b: &Boveda, id: u64) -> Result<Vec<Fuente>, String> {
        self.con(b, |v| {
            v.retain(|f| f.id != id);
            Ok(())
        })
    }

    /// Consulta todas las fuentes. Las que fallan conservan su último valor y traen `error`.
    pub async fn actualizar(
        &self,
        b: &Boveda,
        http: &reqwest::Client,
    ) -> Result<Vec<Fuente>, String> {
        let lista = leer(b)?;
        let mut lecturas = Vec::new();
        for f in &lista {
            lecturas.push((f.id, consultar(http, f).await)); // sin bloqueo durante la red
        }
        let mut v = self.con(b, |v| {
            for f in v.iter_mut() {
                if let Some((_, Ok(l))) = lecturas.iter().find(|(id, _)| *id == f.id) {
                    f.ultimo = Some(l.clone());
                }
            }
            Ok(())
        })?;
        for f in &mut v {
            f.error = lecturas
                .iter()
                .find(|(id, _)| *id == f.id)
                .and_then(|(_, r)| r.clone().err());
        }
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titulares_rss_y_atom() {
        let rss = "<rss><channel><title>Diario</title><item><title><![CDATA[Sube el <b>BTC</b> &amp; más]]></title></item><item><title>Viejo</title></item></channel></rss>";
        assert_eq!(primer_titular(rss).unwrap(), "Sube el BTC & más");
        let atom = r#"<feed><title>F</title><entry><title type="html">Hola   &lt;mundo&gt;</title></entry></feed>"#;
        assert_eq!(primer_titular(atom).unwrap(), "Hola <mundo>");
        assert_eq!(primer_titular("<rss></rss>"), None);
        assert!(limpiar(&"a".repeat(500)).chars().count() == 200);
    }

    #[test]
    fn valida_entradas() {
        assert_eq!(
            validar("BTC", Tipo::Cripto, " Bitcoin ", None).unwrap(),
            "bitcoin"
        );
        assert!(validar("BTC", Tipo::Cripto, "bit coin", None).is_err());
        assert!(
            validar("BTC", Tipo::Cripto, "x&ids=y", None).is_err(),
            "no se puede inyectar en la URL"
        );
        assert!(validar("N", Tipo::Noticias, "http://x.com/rss", None).is_err());
        assert!(validar("N", Tipo::Noticias, "https://x.com/rss", Some("../fuera")).is_err());
        assert!(validar("", Tipo::Noticias, "https://x.com/rss", None).is_err());
        let b = Boveda::de_prueba("fuentes");
        let f = Fuentes::default();
        let v = f
            .crear(
                &b,
                "Bitcoin",
                Tipo::Cripto,
                "bitcoin",
                Some("Finanzas/Bitcoin".into()),
            )
            .unwrap();
        assert_eq!(v[0].nota.as_deref(), Some("Finanzas/Bitcoin"));
        assert!(f.eliminar(&b, v[0].id).unwrap().is_empty());
    }
}
