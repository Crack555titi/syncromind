//! Hábitos del Inicio: una matriz mensual (día 1–31) con una casilla por día. Cifrados en la Bóveda.

use crate::boveda::Boveda;
use crate::metas::validar_fecha;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::Mutex;

const DATOS: &str = "habitos";

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Habito {
    pub id: u64,
    pub nombre: String,
    /// Días cumplidos (AAAA-MM-DD locales).
    pub hechos: BTreeSet<String>,
}

#[derive(Default)]
pub struct Habitos(Mutex<()>); // serializa leer-modificar-guardar

impl Habitos {
    fn con(
        &self,
        b: &Boveda,
        f: impl FnOnce(&mut Vec<Habito>) -> Result<(), String>,
    ) -> Result<Vec<Habito>, String> {
        let _g = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let mut v = self.listar(b)?;
        f(&mut v)?;
        b.guardar_datos(DATOS, &serde_json::to_vec(&v).map_err(|e| e.to_string())?)?;
        Ok(v)
    }

    pub fn listar(&self, b: &Boveda) -> Result<Vec<Habito>, String> {
        Ok(match b.leer_datos(DATOS)? {
            Some(d) if !d.is_empty() => serde_json::from_slice(&d).map_err(|e| e.to_string())?,
            _ => vec![],
        })
    }

    pub fn crear(&self, b: &Boveda, nombre: &str) -> Result<Vec<Habito>, String> {
        let nombre = nombre.trim();
        if nombre.is_empty() || nombre.chars().count() > 60 {
            return Err("Ponle un nombre al hábito (máx. 60 caracteres).".into());
        }
        self.con(b, |v| {
            if v.len() >= 30 {
                return Err("Como mucho 30 hábitos.".into());
            }
            if v.iter().any(|h| h.nombre.eq_ignore_ascii_case(nombre)) {
                return Err(format!("Ya existe el hábito «{nombre}»."));
            }
            let id = v.iter().map(|h| h.id).max().unwrap_or(0) + 1;
            v.push(Habito {
                id,
                nombre: nombre.into(),
                hechos: BTreeSet::new(),
            });
            Ok(())
        })
    }

    /// Marca o desmarca un día.
    pub fn marcar(&self, b: &Boveda, id: u64, fecha: &str) -> Result<Vec<Habito>, String> {
        validar_fecha(fecha)?;
        self.con(b, |v| {
            let h = v
                .iter_mut()
                .find(|h| h.id == id)
                .ok_or("Ese hábito ya no existe.")?;
            if !h.hechos.remove(fecha) {
                h.hechos.insert(fecha.into());
            }
            Ok(())
        })
    }

    pub fn eliminar(&self, b: &Boveda, id: u64) -> Result<Vec<Habito>, String> {
        self.con(b, |v| {
            v.retain(|h| h.id != id);
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crear_marcar_y_eliminar() {
        let b = Boveda::de_prueba("habitos");
        let h = Habitos::default();
        assert!(h.crear(&b, "  ").is_err());
        let id = h.crear(&b, "Leer 20 min").unwrap()[0].id;
        assert!(h.crear(&b, "leer 20 MIN").is_err(), "duplicado");
        assert!(h.marcar(&b, id, "2026-13").is_err());
        assert!(
            h.marcar(&b, id, "2026-12-04").unwrap()[0]
                .hechos
                .contains("2026-12-04")
        );
        assert!(
            h.marcar(&b, id, "2026-12-04").unwrap()[0].hechos.is_empty(),
            "segundo clic desmarca"
        );
        assert!(h.eliminar(&b, id).unwrap().is_empty());
    }
}
