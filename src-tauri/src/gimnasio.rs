//! Gimnasio: bitácora de sobrecarga progresiva, cifrada en la Bóveda como datos internos.
//! Cada día entrenado se resume además en la nota `Sesiones/Gimnasio <fecha>` con el frontmatter estándar.

use crate::boveda::{Boveda, validar};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

const DATOS: &str = "gimnasio";

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
pub struct Bitacora {
    ejercicios: Vec<Ejercicio>,
    /// Plantillas de entrenamiento (Torso, Pierna, Full Body…): nombres de ejercicios en orden.
    #[serde(default)]
    rutinas: Vec<Rutina>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Rutina {
    nombre: String,
    ejercicios: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Ejercicio {
    nombre: String,
    enfoque: String,
    /// Tonelaje objetivo (series × reps × kg) a superar.
    objetivo: f64,
    registros: Vec<Registro>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Registro {
    fecha: String,
    #[serde(flatten)]
    serie: Serie,
}

/// Lo que se registra de un ejercicio: volumen y, opcional, el esfuerzo (RIR 0-5 o RPE 6-10).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Serie {
    series: u32,
    reps: u32,
    peso: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rir: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rpe: Option<f64>,
}

impl Serie {
    fn validar(&self) -> Result<(), String> {
        if !(1..=50).contains(&self.series) || !(1..=100).contains(&self.reps) {
            return Err("Series entre 1 y 50; repeticiones entre 1 y 100.".into());
        }
        if !(self.peso.is_finite() && (0.0..=1000.0).contains(&self.peso)) {
            return Err("El peso debe estar entre 0 y 1000 kg.".into());
        }
        if self.rir.is_some_and(|r| r > 5) {
            return Err("RIR entre 0 y 5.".into());
        }
        if self
            .rpe
            .is_some_and(|r| !(6.0..=10.0).contains(&r) || (r * 2.0).fract() != 0.0)
        {
            return Err("RPE entre 6 y 10, en pasos de 0,5.".into());
        }
        if self.rir.is_some() && self.rpe.is_some() {
            return Err("Indica RIR o RPE, no ambos.".into());
        }
        Ok(())
    }

    fn esfuerzo(&self) -> String {
        match (self.rir, self.rpe) {
            (Some(r), _) => format!("RIR {r}"),
            (_, Some(r)) => format!("RPE {r}"),
            _ => "—".into(),
        }
    }
}

impl Registro {
    fn tonelaje(&self) -> f64 {
        f64::from(self.serie.series) * f64::from(self.serie.reps) * self.serie.peso
    }
}

/// Días desde 1970-01-01 de una fecha AAAA-MM-DD (algoritmo civil de H. Hinnant).
fn dia(fecha: &str) -> Option<i64> {
    let mut p = fecha.splitn(3, '-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (p.next()??, p.next()??, p.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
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
        serie: Serie,
        fecha: &str,
    ) -> Result<Bitacora, String> {
        validar_fecha(fecha)?;
        serie.validar()?;
        let bit = self.modificar(b, |bit| {
            buscar(bit, nombre)?.registros.push(Registro {
                fecha: fecha.into(),
                serie,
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
    /// Une la bitácora de otro dispositivo con la local: ejercicios por nombre, registros sin repetir
    /// (ordenados por fecha), objetivo = el mayor, rutinas que falten. Es idempotente.
    pub fn fusionar(&self, b: &Boveda, otra: Bitacora) -> Result<Bitacora, String> {
        self.modificar(b, |bit| {
            for e in otra.ejercicios {
                match bit
                    .ejercicios
                    .iter_mut()
                    .find(|x| x.nombre.eq_ignore_ascii_case(&e.nombre))
                {
                    Some(local) => {
                        for r in e.registros {
                            if !local.registros.contains(&r) {
                                local.registros.push(r);
                            }
                        }
                        local.registros.sort_by(|a, b| a.fecha.cmp(&b.fecha));
                        local.objetivo = local.objetivo.max(e.objetivo);
                    }
                    None => bit.ejercicios.push(e),
                }
            }
            for r in otra.rutinas {
                if !bit
                    .rutinas
                    .iter()
                    .any(|x| x.nombre.eq_ignore_ascii_case(&r.nombre))
                {
                    bit.rutinas.push(r);
                }
            }
            Ok(())
        })
    }

    /// Guarda (o reemplaza) una rutina con ejercicios existentes.
    pub fn guardar_rutina(
        &self,
        b: &Boveda,
        nombre: &str,
        ejercicios: Vec<String>,
    ) -> Result<Bitacora, String> {
        validar_nombre(nombre)?;
        if ejercicios.is_empty() || ejercicios.len() > 30 {
            return Err("Una rutina lleva entre 1 y 30 ejercicios.".into());
        }
        self.modificar(b, |bit| {
            if let Some(falta) = ejercicios
                .iter()
                .find(|n| !bit.ejercicios.iter().any(|e| &e.nombre == *n))
            {
                return Err(format!("No existe el ejercicio «{falta}»."));
            }
            bit.rutinas
                .retain(|r| !r.nombre.eq_ignore_ascii_case(nombre));
            bit.rutinas.push(Rutina {
                nombre: nombre.into(),
                ejercicios,
            });
            Ok(())
        })
    }

    pub fn borrar_rutina(&self, b: &Boveda, nombre: &str) -> Result<Bitacora, String> {
        self.modificar(b, |bit| {
            bit.rutinas.retain(|r| r.nombre != nombre);
            Ok(())
        })
    }

    /// Contexto para el coach de IA: registros de los últimos 14 días (respecto de `hoy`) y récords personales.
    pub fn resumen(&self, b: &Boveda, hoy: &str) -> Result<String, String> {
        validar_fecha(hoy)?;
        let hoy = dia(hoy).ok_or("Fecha no válida.")?;
        let bit = self.listar(b)?;
        if bit.ejercicios.is_empty() {
            return Ok("(sin ejercicios registrados todavía)".into());
        }
        Ok(bit
            .ejercicios
            .iter()
            .map(|e| {
                let recientes: Vec<String> = e
                    .registros
                    .iter()
                    .filter(|r| dia(&r.fecha).is_some_and(|d| (0..=14).contains(&(hoy - d))))
                    .map(|r| {
                        format!(
                            "{}: {}×{}×{} kg = {} kg ({})",
                            r.fecha,
                            r.serie.series,
                            r.serie.reps,
                            r.serie.peso,
                            r.tonelaje(),
                            r.serie.esfuerzo()
                        )
                    })
                    .collect();
                let pr_peso = e
                    .registros
                    .iter()
                    .max_by(|a, b| a.serie.peso.total_cmp(&b.serie.peso));
                let pr_ton = e
                    .registros
                    .iter()
                    .max_by(|a, b| a.tonelaje().total_cmp(&b.tonelaje()));
                let prs = match (pr_peso, pr_ton) {
                    (Some(p), Some(t)) => format!(
                        "PR peso {} kg ({}); PR tonelaje {} kg ({})",
                        p.serie.peso,
                        p.fecha,
                        t.tonelaje(),
                        t.fecha
                    ),
                    _ => "sin récords".into(),
                };
                format!(
                    "- {} ({}), objetivo {} kg de tonelaje. {prs}. Últimos 14 días: {}",
                    e.nombre,
                    e.enfoque,
                    e.objetivo,
                    if recientes.is_empty() {
                        "sin registros".into()
                    } else {
                        recientes.join("; ")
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
        "---\ntipo_sesion: Gimnasio\nduracion_minutos: 0\nenfoque_sistema: {enfoque}\ntonelaje_objetivo: {objetivo}\nreto_fisico_verificado: {verificado}\n---\n\n| Ejercicio | Series × Reps × Kg | Esfuerzo | Tonelaje | Objetivo |\n|---|---|---|---|---|\n"
    );
    for (e, rs) in &del_dia {
        for r in rs {
            let t = r.tonelaje();
            let marca = if t >= e.objetivo { " ✔" } else { "" };
            nota.push_str(&format!(
                "| {} | {} × {} × {} | {} | {t} | {}{marca} |\n",
                e.nombre,
                r.serie.series,
                r.serie.reps,
                r.serie.peso,
                r.serie.esfuerzo(),
                e.objetivo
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

        g.registrar(&b, "Sentadilla", serie(5, 5, 100.0), "2026-12-02")
            .unwrap();
        let nota = b.leer("Sesiones/Gimnasio 2026-12-02").unwrap();
        let n = nota_contenido(&nota);
        assert!(n.starts_with("---\ntipo_sesion: Gimnasio\n"));
        assert!(n.contains("tonelaje_objetivo: 2400\n"));
        assert!(n.contains("reto_fisico_verificado: true\n"));
        assert!(n.contains("| Sentadilla | 5 × 5 × 100 | — | 2500 | 2400 ✔ |"));

        g.registrar(
            &b,
            "Press banca",
            Serie {
                rir: Some(2),
                ..serie(3, 10, 60.0)
            },
            "2026-12-02",
        )
        .unwrap(); // 1800 < 3000
        let n = nota_contenido(&b.leer("Sesiones/Gimnasio 2026-12-02").unwrap());
        assert!(n.contains("reto_fisico_verificado: false\n"));
        assert!(n.contains("tonelaje_objetivo: 5400\n"));
        assert!(n.contains("| Press banca | 3 × 10 × 60 | RIR 2 |"));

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
            assert!(g.registrar(&b, "Remo", serie(s, r, p), f).is_err());
        }
        for mal in [
            Serie {
                rir: Some(6),
                ..serie(3, 5, 50.0)
            },
            Serie {
                rpe: Some(5.0),
                ..serie(3, 5, 50.0)
            },
            Serie {
                rpe: Some(8.3),
                ..serie(3, 5, 50.0)
            },
            Serie {
                rir: Some(1),
                rpe: Some(9.0),
                ..serie(3, 5, 50.0)
            },
        ] {
            assert!(g.registrar(&b, "Remo", mal, "2026-12-02").is_err());
        }
        assert!(
            g.registrar(&b, "Nada", serie(3, 5, 50.0), "2026-12-02")
                .is_err()
        );
        assert!(g.listar(&b).unwrap().ejercicios[0].registros.is_empty());
        g.fijar_objetivo(&b, "Remo", 1100.0).unwrap();
        assert_eq!(g.listar(&b).unwrap().ejercicios[0].objetivo, 1100.0);
    }

    fn serie(series: u32, reps: u32, peso: f64) -> Serie {
        Serie {
            series,
            reps,
            peso,
            ..Default::default()
        }
    }

    #[test]
    fn fechas_civiles() {
        assert_eq!(dia("1970-01-01"), Some(0));
        assert_eq!(dia("2026-12-03").unwrap() - dia("2026-11-19").unwrap(), 14);
        assert_eq!(
            dia("2024-03-01").unwrap() - dia("2024-02-28").unwrap(),
            2,
            "año bisiesto"
        );
        assert_eq!(dia("2026-13-01"), None);
    }

    #[test]
    fn rutinas_y_contexto_del_coach() {
        let b = Boveda::de_prueba("gimnasio-rutinas");
        let g = Gimnasio::default();
        g.crear(&b, "Sentadilla", "Fuerza", 2400.0).unwrap();
        g.crear(&b, "Peso muerto", "Fuerza", 3000.0).unwrap();
        g.registrar(&b, "Sentadilla", serie(5, 5, 90.0), "2026-11-01")
            .unwrap(); // fuera de los 14 días
        g.registrar(
            &b,
            "Sentadilla",
            Serie {
                rpe: Some(8.5),
                ..serie(5, 5, 100.0)
            },
            "2026-12-01",
        )
        .unwrap();
        let r = g.resumen(&b, "2026-12-03").unwrap();
        assert!(r.contains("PR peso 100 kg (2026-12-01); PR tonelaje 2500 kg (2026-12-01)"));
        assert!(r.contains("2026-12-01: 5×5×100 kg = 2500 kg (RPE 8.5)"));
        assert!(!r.contains("2026-11-01"), "solo los últimos 14 días");
        assert!(g.guardar_rutina(&b, "Pierna", vec!["Nada".into()]).is_err());
        g.guardar_rutina(
            &b,
            "Pierna",
            vec!["Sentadilla".into(), "Peso muerto".into()],
        )
        .unwrap();
        g.guardar_rutina(&b, "pierna", vec!["Sentadilla".into()])
            .unwrap(); // reemplaza
        assert_eq!(g.listar(&b).unwrap().rutinas.len(), 1);
        assert_eq!(g.borrar_rutina(&b, "pierna").unwrap().rutinas.len(), 0);
        // Bitácoras de la v0.1 (sin rutinas ni esfuerzo) siguen cargando.
        let vieja: Bitacora = serde_json::from_str(r#"{"ejercicios":[{"nombre":"X","enfoque":"Fuerza","objetivo":1,"registros":[{"fecha":"2026-01-01","series":1,"reps":1,"peso":1}]}]}"#).unwrap();
        assert!(vieja.rutinas.is_empty() && vieja.ejercicios[0].registros[0].serie.rir.is_none());
    }

    fn nota_contenido(n: &crate::boveda::Nota) -> String {
        serde_json::to_value(n).unwrap()["contenido"]
            .as_str()
            .unwrap()
            .to_string()
    }
}
