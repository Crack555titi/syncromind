//! Estudio: Pomodoro con bloqueo activo. El reloj y el bloqueo viven en Rust;
//! la interfaz solo lo muestra. Al llegar a cero, la Bóveda queda bloqueada hasta resolver el micro-reto.

use aes_gcm::aead::OsRng;
use aes_gcm::aead::rand_core::RngCore;
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const EJERCICIOS: [&str; 4] = [
    "10 sentadillas",
    "15 saltos de tijera",
    "10 flexiones",
    "30 segundos de plancha",
];

#[derive(Default)]
pub struct Estudio(Mutex<Estado>);

#[derive(Default)]
struct Estado {
    fin: Option<Instant>,
    total: Duration,
    nota: Option<String>,
    reto: Option<Reto>,
}

struct Reto {
    enunciado: String,
    codigo: String,
}

#[derive(Serialize, Debug)]
pub struct Vista {
    restante_ms: u64,
    total_ms: u64,
    activo: bool,
    bloqueado: bool,
    reto: Option<String>,
    nota: Option<String>,
}

/// Sesión completada y verificada, lista para registrarse en la Bóveda.
pub struct Sesion {
    pub minutos: u64,
    pub nota: Option<String>,
    pub reto: String,
}

fn nuevo_reto() -> Reto {
    let r = OsRng.next_u32();
    let (a, b) = (12 + r % 38, 3 + (r >> 8) % 7);
    let ejercicio = EJERCICIOS[(r >> 16) as usize % EJERCICIOS.len()];
    Reto {
        enunciado: format!("Haz {ejercicio}. Después introduce el resultado de {a} × {b}."),
        codigo: (a * b).to_string(),
    }
}

impl Estado {
    /// Si el tiempo se agotó, pasa a bloqueado y genera el reto (una sola vez).
    fn avanzar(&mut self) {
        if self.fin.is_some_and(|fin| Instant::now() >= fin) {
            self.fin = None;
            self.reto = Some(nuevo_reto());
        }
    }

    fn vista(&self) -> Vista {
        let restante = self.fin.map_or(Duration::ZERO, |f| {
            f.saturating_duration_since(Instant::now())
        });
        Vista {
            restante_ms: restante.as_millis() as u64,
            total_ms: self.total.as_millis() as u64,
            activo: self.fin.is_some(),
            bloqueado: self.reto.is_some(),
            reto: self.reto.as_ref().map(|r| r.enunciado.clone()),
            nota: self.nota.clone(),
        }
    }
}

impl Estudio {
    fn estado(&self) -> std::sync::MutexGuard<'_, Estado> {
        let mut e = self.0.lock().unwrap_or_else(|p| p.into_inner());
        e.avanzar();
        e
    }

    pub fn ver(&self) -> Vista {
        self.estado().vista()
    }

    pub fn bloqueado(&self) -> bool {
        self.estado().reto.is_some()
    }

    pub fn iniciar(&self, nota: Option<String>, minutos: u64) -> Result<Vista, String> {
        if !(1..=120).contains(&minutos) {
            return Err("La duración debe estar entre 1 y 120 minutos.".into());
        }
        self.iniciar_durante(nota, Duration::from_secs(minutos * 60))
    }

    fn iniciar_durante(&self, nota: Option<String>, total: Duration) -> Result<Vista, String> {
        let mut e = self.estado();
        if e.reto.is_some() {
            return Err("Resuelve el micro-reto antes de empezar otro bloque.".into());
        }
        if e.fin.is_some() {
            return Err("Ya hay un bloque en curso.".into());
        }
        *e = Estado {
            fin: Some(Instant::now() + total),
            total,
            nota,
            reto: None,
        };
        Ok(e.vista())
    }

    pub fn cancelar(&self) -> Result<Vista, String> {
        let mut e = self.estado();
        if e.reto.is_some() {
            return Err("El bloqueo solo se levanta resolviendo el micro-reto.".into());
        }
        *e = Estado::default();
        Ok(e.vista())
    }

    pub fn resolver(&self, codigo: &str) -> Result<Sesion, String> {
        let mut e = self.estado();
        let reto = e.reto.as_ref().ok_or("No hay ningún bloqueo activo.")?;
        if codigo.trim() != reto.codigo {
            return Err("Código incorrecto.".into());
        }
        let reto = reto.enunciado.clone();
        let sesion = Sesion {
            minutos: e.total.as_secs().div_ceil(60),
            nota: e.nota.take(),
            reto,
        };
        *e = Estado::default();
        Ok(sesion)
    }
}

impl Sesion {
    /// Nota de registro con el frontmatter estándar (ver arquitectura_de_datos_y_seguridad.md).
    pub fn registro(&self) -> String {
        let nota = self
            .nota
            .as_deref()
            .map_or("(ninguna)".to_string(), |n| format!("[[{n}]]"));
        format!(
            "---\ntipo_sesion: Estudio\nduracion_minutos: {}\nenfoque_sistema: Cognitivo\ntonelaje_objetivo: 000\nreto_fisico_verificado: true\n---\n\nNota de estudio: {nota}\nMicro-reto: {}\n",
            self.minutos, self.reto
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codigo(e: &Estudio) -> String {
        e.0.lock().unwrap().reto.as_ref().unwrap().codigo.clone()
    }

    #[test]
    fn ciclo_completo_con_bloqueo() {
        let e = Estudio::default();
        let v = e
            .iniciar_durante(Some("Estudio/Rust".into()), Duration::from_secs(60))
            .unwrap();
        assert!(v.activo && !v.bloqueado);
        assert!(e.iniciar(None, 25).is_err(), "no dos bloques a la vez");

        e.0.lock().unwrap().fin = Some(Instant::now()); // el tiempo se agota
        assert!(e.bloqueado());
        let v = e.ver();
        assert!(v.bloqueado && !v.activo && v.reto.is_some());
        assert!(e.cancelar().is_err(), "no se puede cancelar el bloqueo");
        assert!(e.iniciar(None, 25).is_err());
        assert!(e.resolver("no").is_err());
        assert!(e.bloqueado(), "un código incorrecto mantiene el bloqueo");

        let s = e.resolver(&codigo(&e)).unwrap();
        assert!(!e.bloqueado());
        assert_eq!(s.minutos, 1);
        let r = s.registro();
        assert!(r.starts_with("---\ntipo_sesion: Estudio\nduracion_minutos: 1\n"));
        assert!(r.contains("reto_fisico_verificado: true\n---\n"));
        assert!(r.contains("[[Estudio/Rust]]"));
    }

    #[test]
    fn valida_duracion_y_cancelar() {
        let e = Estudio::default();
        assert!(e.iniciar(None, 0).is_err());
        assert!(e.iniciar(None, 121).is_err());
        e.iniciar(None, 25).unwrap();
        assert!(!e.cancelar().unwrap().activo);
        assert!(
            e.resolver("1").is_err(),
            "sin bloqueo no hay reto que resolver"
        );
    }

    #[test]
    fn reto_coherente() {
        for _ in 0..50 {
            let r = nuevo_reto();
            let n: u32 = r.codigo.parse().unwrap();
            assert!((36..=441).contains(&n), "{}", r.enunciado);
        }
    }
}
