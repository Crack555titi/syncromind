//! Metas de estudio del Inicio: un contador (páginas, días, ejercicios…) o un cronómetro (horas).
//! Se guardan cifradas en la Bóveda. El progreso se anota por día (AAAA-MM-DD local, lo da la interfaz).

use crate::boveda::Boveda;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const DATOS: &str = "metas";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Tipo {
    Contador,
    /// Cronómetro: los registros van en minutos y el objetivo en horas.
    Tiempo,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Meta {
    pub id: u64,
    pub nombre: String,
    pub tipo: Tipo,
    pub objetivo: f64,
    pub unidad: String,
    pub limite: Option<String>,
    /// fecha → cantidad (minutos si es de tiempo).
    pub registros: BTreeMap<String, f64>,
    /// Cronómetro en marcha desde (ms). Sobrevive a cerrar la app.
    pub corriendo_desde: Option<u64>,
}

#[derive(Default)]
pub struct Metas(Mutex<()>); // serializa leer-modificar-guardar

fn ahora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub(crate) fn validar_fecha(f: &str) -> Result<(), String> {
    let b = f.as_bytes();
    let ok = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        });
    if ok {
        Ok(())
    } else {
        Err("Fecha no válida.".into())
    }
}

fn leer(b: &Boveda) -> Result<Vec<Meta>, String> {
    Ok(match b.leer_datos(DATOS)? {
        Some(d) if !d.is_empty() => serde_json::from_slice(&d).map_err(|e| e.to_string())?,
        _ => vec![],
    })
}

fn guardar(b: &Boveda, v: &[Meta]) -> Result<(), String> {
    b.guardar_datos(DATOS, &serde_json::to_vec(v).map_err(|e| e.to_string())?)
}

impl Metas {
    fn con<T>(
        &self,
        b: &Boveda,
        f: impl FnOnce(&mut Vec<Meta>) -> Result<T, String>,
    ) -> Result<T, String> {
        let _g = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let mut v = leer(b)?;
        let r = f(&mut v)?;
        guardar(b, &v)?;
        Ok(r)
    }

    pub fn listar(&self, b: &Boveda) -> Result<Vec<Meta>, String> {
        leer(b)
    }

    pub fn crear(
        &self,
        b: &Boveda,
        nombre: &str,
        tipo: Tipo,
        objetivo: f64,
        unidad: &str,
        limite: Option<String>,
    ) -> Result<Vec<Meta>, String> {
        let nombre = nombre.trim();
        let unidad = if tipo == Tipo::Tiempo {
            "horas"
        } else {
            unidad.trim()
        };
        if nombre.is_empty() || nombre.chars().count() > 80 {
            return Err("Ponle un nombre a la meta (máx. 80 caracteres).".into());
        }
        if unidad.is_empty() || unidad.chars().count() > 30 {
            return Err("Indica qué cuentas: páginas, días, ejercicios…".into());
        }
        if !(objetivo.is_finite() && objetivo > 0.0 && objetivo <= 100_000.0) {
            return Err("El objetivo tiene que ser un número mayor que 0.".into());
        }
        let limite = limite.filter(|l| !l.is_empty());
        if let Some(l) = &limite {
            validar_fecha(l)?;
        }
        self.con(b, |v| {
            if v.len() >= 50 {
                return Err("Como mucho 50 metas.".into());
            }
            let id = v.iter().map(|m| m.id).max().unwrap_or(0) + 1;
            v.push(Meta {
                id,
                nombre: nombre.into(),
                tipo,
                objetivo,
                unidad: unidad.into(),
                limite,
                registros: BTreeMap::new(),
                corriendo_desde: None,
            });
            Ok(v.clone())
        })
    }

    /// Suma (o resta) `cantidad` en `fecha`. Nunca queda por debajo de 0.
    pub fn sumar(
        &self,
        b: &Boveda,
        id: u64,
        fecha: &str,
        cantidad: f64,
    ) -> Result<Vec<Meta>, String> {
        validar_fecha(fecha)?;
        if !cantidad.is_finite() || cantidad.abs() > 100_000.0 {
            return Err("Cantidad no válida.".into());
        }
        self.con(b, |v| {
            let m = v
                .iter_mut()
                .find(|m| m.id == id)
                .ok_or("Esa meta ya no existe.")?;
            let n = (m.registros.get(fecha).copied().unwrap_or(0.0) + cantidad).max(0.0);
            if n == 0.0 {
                m.registros.remove(fecha)
            } else {
                m.registros.insert(fecha.into(), n)
            };
            Ok(v.clone())
        })
    }

    /// Activa o detiene el cronómetro; al detenerlo suma los minutos en `fecha`.
    pub fn cronometro(&self, b: &Boveda, id: u64, fecha: &str) -> Result<Vec<Meta>, String> {
        validar_fecha(fecha)?;
        let ahora = ahora_ms();
        self.con(b, |v| {
            let m = v
                .iter_mut()
                .find(|m| m.id == id)
                .ok_or("Esa meta ya no existe.")?;
            if m.tipo != Tipo::Tiempo {
                return Err("Esta meta es un contador, no un cronómetro.".into());
            }
            match m.corriendo_desde.take() {
                Some(desde) => {
                    let min = ahora.saturating_sub(desde) as f64 / 60_000.0;
                    *m.registros.entry(fecha.into()).or_insert(0.0) += (min * 10.0).round() / 10.0;
                }
                None => m.corriendo_desde = Some(ahora),
            }
            Ok(v.clone())
        })
    }

    pub fn eliminar(&self, b: &Boveda, id: u64) -> Result<Vec<Meta>, String> {
        self.con(b, |v| {
            v.retain(|m| m.id != id);
            Ok(v.clone())
        })
    }
}

/// Resumen para la IA: «Leer el libro: 40/300 páginas (límite 2026-12-20)».
pub fn resumen(v: &[Meta]) -> String {
    v.iter()
        .map(|m| {
            let total: f64 = m.registros.values().sum();
            let (hecho, unidad) = match m.tipo {
                Tipo::Tiempo => (total / 60.0, "horas"),
                Tipo::Contador => (total, m.unidad.as_str()),
            };
            let limite = m
                .limite
                .as_deref()
                .map(|l| format!(" (límite {l})"))
                .unwrap_or_default();
            format!(
                "- {}: {:.1}/{} {unidad}{limite}",
                m.nombre, hecho, m.objetivo
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metas_contador_y_cronometro() {
        let b = Boveda::de_prueba("metas");
        let m = Metas::default();
        assert!(
            m.crear(&b, " ", Tipo::Contador, 10.0, "páginas", None)
                .is_err()
        );
        assert!(
            m.crear(&b, "Leer", Tipo::Contador, 0.0, "páginas", None)
                .is_err()
        );
        assert!(
            m.crear(
                &b,
                "Leer",
                Tipo::Contador,
                10.0,
                "páginas",
                Some("mañana".into())
            )
            .is_err()
        );
        m.crear(
            &b,
            "Leer",
            Tipo::Contador,
            300.0,
            "páginas",
            Some("2026-12-20".into()),
        )
        .unwrap();
        let v = m
            .crear(&b, "Física", Tipo::Tiempo, 10.0, "ignorado", None)
            .unwrap();
        assert_eq!((v[1].id, v[1].unidad.as_str()), (2, "horas"));

        m.sumar(&b, 1, "2026-12-04", 25.0).unwrap();
        let v = m.sumar(&b, 1, "2026-12-04", -30.0).unwrap();
        assert!(v[0].registros.is_empty(), "nunca negativo; 0 se borra");
        m.sumar(&b, 1, "2026-12-04", 40.0).unwrap();
        assert!(m.sumar(&b, 9, "2026-12-04", 1.0).is_err());
        assert!(
            m.cronometro(&b, 1, "2026-12-04").is_err(),
            "un contador no tiene cronómetro"
        );

        let v = m.cronometro(&b, 2, "2026-12-04").unwrap();
        assert!(v[1].corriendo_desde.is_some());
        let v = m.cronometro(&b, 2, "2026-12-04").unwrap();
        assert!(v[1].corriendo_desde.is_none() && v[1].registros.contains_key("2026-12-04"));
        assert_eq!(m.listar(&b).unwrap().len(), 2, "persiste cifrado");
        assert!(
            resumen(&m.listar(&b).unwrap())
                .starts_with("- Leer: 40.0/300 páginas (límite 2026-12-20)")
        );
        assert_eq!(m.eliminar(&b, 1).unwrap().len(), 1);
    }
}
