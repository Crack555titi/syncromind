//! Gimnasio: bitácora de sobrecarga progresiva, cifrada en la Bóveda como datos internos.
//! Cada día entrenado se resume además en la nota `Sesiones/Gimnasio <fecha>` con el frontmatter estándar.

use crate::boveda::{Boveda, validar};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

const DATOS: &str = "gimnasio";

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
pub struct Bitacora {
    ejercicios: Vec<Ejercicio>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Ejercicio {
    nombre: String,
    enfoque: String,
    /// Tonelaje objetivo (series × reps × kg) a superar.
    objetivo: f64,
    registros: Vec<Registro>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Registro {
    fecha: String,
    series: u32,
    reps: u32,
    peso: f64,
}

impl Registro {
    fn tonelaje(&self) -> f64 {
        f64::from(self.series) * f64::from(self.reps) * self.peso
    }
}

/// Se carga de disco en el primer uso.
#[derive(Default)]
pub struct Gimnasio(Mutex<Option<Bitacora>>);

fn validar_nombre(n: &str) -> Result<(), String> {
    if n.contains('/') || n.chars().count() > 60 {
        return Err(format!("Nombre de ejercicio no válido: «{n}»."));
    }
    validar(n).map_err(|_| {
        format!("Nombre de ejercicio no válido: «{n}». Usa letras, números, espacios, - o _.")
    })
}

fn validar_objetivo(t: f64) -> Result<(), String> {
    if t.is_finite() && t > 0.0 && t <= 1_000_000.0 {
        Ok(())
    } else {
        Err("El tonelaje objetivo debe estar entre 0 y 1.000.000 kg.".into())
    }
}

fn validar_fecha(f: &str) -> Result<(), String> {
    let ok = f.len() == 10
        && f.char_indices().all(|(i, c)| {
            if i == 4 || i == 7 {
                c == '-'
            } else {
                c.is_ascii_digit()
            }
        });
    if ok {
        Ok(())
    } else {
        Err(format!("Fecha no válida: «{f}»."))
    }
}

impl Gimnasio {
    fn cargar(b: &Boveda) -> Result<Bitacora, String> {
        match b.leer_datos(DATOS)? {
            None => Ok(Bitacora::default()),
            Some(d) => serde_json::from_slice(&d).map_err(|e| format!("Bitácora dañada: {e}")),
        }
    }

    fn bloquear(&self, b: &Boveda) -> Result<std::sync::MutexGuard<'_, Option<Bitacora>>, String> {
        let mut g = self.0.lock().unwrap_or_else(|p| p.into_inner());
        if g.is_none() {
            *g = Some(Self::cargar(b)?);
        }
        Ok(g)
    }

    pub fn listar(&self, b: &Boveda) -> Result<Bitacora, String> {
        Ok(self.bloquear(b)?.clone().unwrap_or_default())
    }

    /// Aplica el cambio sobre una copia y solo la adopta si se guardó en disco.
    fn modificar(
        &self,
        b: &Boveda,
        f: impl FnOnce(&mut Bitacora) -> Result<(), String>,
    ) -> Result<Bitacora, String> {
        let mut g = self.bloquear(b)?;
        let mut nueva = g.clone().unwrap_or_default();
        f(&mut nueva)?;
        let json = serde_json::to_vec(&nueva).map_err(|e| e.to_string())?;
        b.guardar_datos(DATOS, &json)?;
        *g = Some(nueva.clone());
        Ok(nueva)
    }

    pub fn crear(
        &self,
        b: &Boveda,
        nombre: &str,
        enfoque: &str,
        objetivo: f64,
    ) -> Result<Bitacora, String> {
        validar_nombre(nombre)?;
        validar_objetivo(objetivo)?;
        if !matches!(enfoque, "Hipertrofia" | "Fuerza") {
            return Err("El enfoque debe ser Hipertrofia o Fuerza.".into());
        }
        self.modificar(b, |bit| {
            if bit
                .ejercicios
                .iter()
                .any(|e| e.nombre.eq_ignore_ascii_case(nombre))
            {
                return Err(format!("Ya existe el ejercicio «{nombre}»."));
            }
            bit.ejercicios.push(Ejercicio {
                nombre: nombre.into(),
                enfoque: enfoque.into(),
                objetivo,
                registros: vec![],
            });
            Ok(())
        })
    }

    pub fn fijar_objetivo(
        &self,
        b: &Boveda,
        nombre: &str,
        objetivo: f64,
    ) -> Result<Bitacora, String> {
        validar_objetivo(objetivo)?;
        self.modificar(b, |bit| {
            buscar(bit, nombre)?.objetivo = objetivo;
            Ok(())
        })
    }

    pub fn registrar(
        &self,
        b: &Boveda,
        nombre: &str,
        series: u32,
        reps: u32,
        peso: f64,
        fecha: &str,
    ) -> Result<Bitacora, String> {
        validar_fecha(fecha)?;
        if !(1..=50).contains(&series) || !(1..=100).contains(&reps) {
            return Err("Series entre 1 y 50; repeticiones entre 1 y 100.".into());
        }
        if !(peso.is_finite() && (0.0..=1000.0).contains(&peso)) {
            return Err("El peso debe estar entre 0 y 1000 kg.".into());
        }
        let bit = self.modificar(b, |bit| {
            buscar(bit, nombre)?.registros.push(Registro {
                fecha: fecha.into(),
                series,
                reps,
                peso,
            });
            Ok(())
        })?;
        // Se regenera entera desde la bitácora: es un resumen derivado, sobrescribirla no pierde datos.
        b.guardar(
            &format!("Sesiones/Gimnasio {fecha}"),
            &nota_del_dia(&bit, fecha),
        )?;
        Ok(bit)
    }
}

impl Gimnasio {
    /// Texto compacto de la bitácora (últimos 5 registros por ejercicio) para el coach de IA.
    pub fn resumen(&self, b: &Boveda) -> Result<String, String> {
        let bit = self.listar(b)?;
        if bit.ejercicios.is_empty() {
            return Ok("(sin ejercicios registrados todavía)".into());
        }
        Ok(bit
            .ejercicios
            .iter()
            .map(|e| {
                let ultimos: Vec<String> = e
                    .registros
                    .iter()
                    .rev()
                    .take(5)
                    .rev()
                    .map(|r| {
                        format!(
                            "{}: {}×{}×{} kg = {} kg",
                            r.fecha,
                            r.series,
                            r.reps,
                            r.peso,
                            r.tonelaje()
                        )
                    })
                    .collect();
                format!(
                    "- {} ({}), objetivo {} kg de tonelaje. Registros: {}",
                    e.nombre,
                    e.enfoque,
                    e.objetivo,
                    if ultimos.is_empty() {
                        "ninguno".into()
                    } else {
                        ultimos.join("; ")
                    }
                )
            })
            .collect::<Vec<_>>()
            .join("\n"))
    }
}

fn buscar<'a>(bit: &'a mut Bitacora, nombre: &str) -> Result<&'a mut Ejercicio, String> {
    bit.ejercicios
        .iter_mut()
        .find(|e| e.nombre == nombre)
        .ok_or_else(|| format!("No existe el ejercicio «{nombre}»."))
}

/// Resumen del día con el frontmatter de arquitectura_de_datos_y_seguridad.md.
/// `reto_fisico_verificado` = todos los ejercicios del día superaron su objetivo.
fn nota_del_dia(bit: &Bitacora, fecha: &str) -> String {
    let del_dia: Vec<(&Ejercicio, Vec<&Registro>)> = bit
        .ejercicios
        .iter()
        .map(|e| {
            (
                e,
                e.registros
                    .iter()
                    .filter(|r| r.fecha == fecha)
                    .collect::<Vec<_>>(),
            )
        })
        .filter(|(_, rs)| !rs.is_empty())
        .collect();
    let hipertrofia = del_dia
        .iter()
        .filter(|(e, _)| e.enfoque == "Hipertrofia")
        .count();
    let enfoque = if hipertrofia * 2 > del_dia.len() {
        "Hipertrofia"
    } else {
        "Fuerza"
    };
    let objetivo: f64 = del_dia.iter().map(|(e, _)| e.objetivo).sum();
    let verificado = del_dia
        .iter()
        .all(|(e, rs)| rs.iter().any(|r| r.tonelaje() >= e.objetivo));

    let mut nota = format!(
        "---\ntipo_sesion: Gimnasio\nduracion_minutos: 0\nenfoque_sistema: {enfoque}\ntonelaje_objetivo: {objetivo}\nreto_fisico_verificado: {verificado}\n---\n\n| Ejercicio | Series × Reps × Kg | Tonelaje | Objetivo |\n|---|---|---|---|\n"
    );
    for (e, rs) in &del_dia {
        for r in rs {
            let t = r.tonelaje();
            let marca = if t >= e.objetivo { " ✔" } else { "" };
            nota.push_str(&format!(
                "| {} | {} × {} × {} | {t} | {}{marca} |\n",
                e.nombre, r.series, r.reps, r.peso, e.objetivo
            ));
        }
    }
    nota
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registra_cifra_y_resume_el_dia() {
        let b = Boveda::de_prueba("gimnasio");
        let g = Gimnasio::default();
        g.crear(&b, "Sentadilla", "Fuerza", 2400.0).unwrap();
        g.crear(&b, "Press banca", "Hipertrofia", 3000.0).unwrap();
        assert!(
            g.crear(&b, "sentadilla", "Fuerza", 1.0).is_err(),
            "duplicado"
        );

        g.registrar(&b, "Sentadilla", 5, 5, 100.0, "2026-12-02")
            .unwrap();
        let nota = b.leer("Sesiones/Gimnasio 2026-12-02").unwrap();
        let n = nota_contenido(&nota);
        assert!(n.starts_with("---\ntipo_sesion: Gimnasio\n"));
        assert!(n.contains("tonelaje_objetivo: 2400\n"));
        assert!(n.contains("reto_fisico_verificado: true\n"));
        assert!(n.contains("| Sentadilla | 5 × 5 × 100 | 2500 | 2400 ✔ |"));

        g.registrar(&b, "Press banca", 3, 10, 60.0, "2026-12-02")
            .unwrap(); // 1800 < 3000
        let n = nota_contenido(&b.leer("Sesiones/Gimnasio 2026-12-02").unwrap());
        assert!(n.contains("reto_fisico_verificado: false\n"));
        assert!(n.contains("tonelaje_objetivo: 5400\n"));

        // Persistencia: una instancia nueva lee lo mismo desde el archivo cifrado.
        let otra = Gimnasio::default().listar(&b).unwrap();
        assert_eq!(otra.ejercicios.len(), 2);
        assert_eq!(otra.ejercicios[0].registros[0].tonelaje(), 2500.0);
    }

    #[test]
    fn valida_entradas_y_no_cambia_si_falla() {
        let b = Boveda::de_prueba("gimnasio-val");
        let g = Gimnasio::default();
        assert!(g.crear(&b, "a/b", "Fuerza", 10.0).is_err());
        assert!(g.crear(&b, "Remo", "Cardio", 10.0).is_err());
        assert!(g.crear(&b, "Remo", "Fuerza", f64::NAN).is_err());
        g.crear(&b, "Remo", "Fuerza", 1000.0).unwrap();
        for (s, r, p, f) in [
            (0, 5, 50.0, "2026-12-02"),
            (3, 0, 50.0, "2026-12-02"),
            (3, 5, -1.0, "2026-12-02"),
            (3, 5, 50.0, "../x"),
            (3, 5, 50.0, "2026/12/02"),
        ] {
            assert!(g.registrar(&b, "Remo", s, r, p, f).is_err());
        }
        assert!(g.registrar(&b, "Nada", 3, 5, 50.0, "2026-12-02").is_err());
        assert!(g.listar(&b).unwrap().ejercicios[0].registros.is_empty());
        g.fijar_objetivo(&b, "Remo", 1100.0).unwrap();
        assert_eq!(g.listar(&b).unwrap().ejercicios[0].objetivo, 1100.0);
    }

    fn nota_contenido(n: &crate::boveda::Nota) -> String {
        serde_json::to_value(n).unwrap()["contenido"]
            .as_str()
            .unwrap()
            .to_string()
    }
}
