//! Redes de información dibujadas a mano en la Bóveda: nodos (texto o una nota enlazada) y conexiones
//! con etiqueta. Se guardan cifradas; se valida todo lo que llega de la interfaz.

use crate::boveda::{self, Boveda};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Mutex;

const DATOS: &str = "redes";

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Nodo {
    pub id: u32,
    pub x: f64,
    pub y: f64,
    pub texto: String,
    pub nota: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Arista {
    pub de: u32,
    pub a: u32,
    #[serde(default)]
    pub etiqueta: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Red {
    pub nombre: String,
    pub nodos: Vec<Nodo>,
    pub aristas: Vec<Arista>,
}

#[derive(Default)]
pub struct Redes(Mutex<()>);

pub fn validar(r: &Red) -> Result<(), String> {
    let n = r.nombre.trim();
    if n.is_empty() || n.chars().count() > 60 {
        return Err("Ponle un nombre a la red (máx. 60 caracteres).".into());
    }
    if r.nodos.len() > 500 || r.aristas.len() > 1000 {
        return Err("La red es demasiado grande (máx. 500 nodos y 1000 conexiones).".into());
    }
    let mut ids = HashSet::new();
    for nodo in &r.nodos {
        if !ids.insert(nodo.id) {
            return Err("Nodo repetido.".into());
        }
        if !(nodo.x.is_finite() && nodo.y.is_finite() && nodo.x.abs() < 1e6 && nodo.y.abs() < 1e6) {
            return Err("Posición de nodo no válida.".into());
        }
        if nodo.texto.chars().count() > 200 {
            return Err("El texto de un nodo admite 200 caracteres.".into());
        }
        if let Some(nota) = &nodo.nota {
            boveda::validar(nota)?;
        }
    }
    for a in &r.aristas {
        if a.de == a.a || !ids.contains(&a.de) || !ids.contains(&a.a) {
            return Err("Conexión no válida.".into());
        }
        if a.etiqueta.chars().count() > 60 {
            return Err("La etiqueta de una conexión admite 60 caracteres.".into());
        }
    }
    Ok(())
}

impl Redes {
    pub fn listar(&self, b: &Boveda) -> Result<Vec<Red>, String> {
        Ok(match b.leer_datos(DATOS)? {
            Some(d) if !d.is_empty() => serde_json::from_slice(&d).map_err(|e| e.to_string())?,
            _ => vec![],
        })
    }

    fn con(
        &self,
        b: &Boveda,
        f: impl FnOnce(&mut Vec<Red>) -> Result<(), String>,
    ) -> Result<Vec<Red>, String> {
        let _g = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let mut v = self.listar(b)?;
        f(&mut v)?;
        b.guardar_datos(DATOS, &serde_json::to_vec(&v).map_err(|e| e.to_string())?)?;
        Ok(v)
    }

    /// Crea o reemplaza la red con ese nombre.
    pub fn guardar(&self, b: &Boveda, mut red: Red) -> Result<Vec<Red>, String> {
        validar(&red)?;
        red.nombre = red.nombre.trim().into();
        self.con(b, |v| {
            if let Some(i) = v.iter().position(|r| r.nombre == red.nombre) {
                v[i] = red;
            } else if v.len() >= 50 {
                return Err("Como mucho 50 redes.".into());
            } else {
                v.push(red);
            }
            Ok(())
        })
    }

    pub fn eliminar(&self, b: &Boveda, nombre: &str) -> Result<Vec<Red>, String> {
        self.con(b, |v| {
            v.retain(|r| r.nombre != nombre);
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nodo(id: u32) -> Nodo {
        Nodo {
            id,
            x: 10.0,
            y: 20.0,
            texto: format!("n{id}"),
            nota: None,
        }
    }

    #[test]
    fn valida_y_guarda() {
        let mut r = Red {
            nombre: "Biología".into(),
            nodos: vec![nodo(1), nodo(2)],
            aristas: vec![Arista {
                de: 1,
                a: 2,
                etiqueta: "causa".into(),
            }],
        };
        assert!(validar(&r).is_ok());
        r.aristas.push(Arista {
            de: 1,
            a: 9,
            etiqueta: String::new(),
        });
        assert!(validar(&r).is_err(), "conexión a un nodo inexistente");
        r.aristas.pop();
        r.nodos[0].x = f64::NAN;
        assert!(validar(&r).is_err());
        r.nodos[0].x = 0.0;
        r.nodos[0].nota = Some("../fuera".into());
        assert!(validar(&r).is_err());
        r.nodos[0].nota = Some("Biología/Célula".into());

        let b = Boveda::de_prueba("redes");
        let s = Redes::default();
        assert_eq!(s.guardar(&b, r.clone()).unwrap().len(), 1);
        r.nodos.push(nodo(3));
        let v = s.guardar(&b, r).unwrap();
        assert_eq!(
            (v.len(), v[0].nodos.len()),
            (1, 3),
            "mismo nombre reemplaza"
        );
        assert!(s.eliminar(&b, "Biología").unwrap().is_empty());
    }
}
