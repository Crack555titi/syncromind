//! Estudio: Pomodoro. El reloj vive en Rust; la interfaz solo lo muestra.
//! Al llegar a cero, la sesión queda lista para registrarse en `Sesiones/` (lo hace `terminar_estudio`).

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Estudio(Mutex<Estado>);

#[derive(Default)]
struct Estado {
    fin: Option<Instant>,
    total: Duration,
    nota: Option<String>,
    /// Sesión que terminó y aún no se registró.
    terminada: Option<Sesion>,
}

#[derive(Serialize, Debug)]
pub struct Vista {
    restante_ms: u64,
    total_ms: u64,
    pub activo: bool,
    pub nota: Option<String>,
}

/// Sesión completada, lista para registrarse en la Bóveda.
#[derive(Debug)]
pub struct Sesion {
    pub minutos: u64,
    pub nota: Option<String>,
}

impl Estado {
    fn avanzar(&mut self) {
        if self.fin.is_some_and(|fin| Instant::now() >= fin) {
            self.fin = None;
            self.terminada = Some(Sesion {
                minutos: self.total.as_secs().div_ceil(60),
                nota: self.nota.take(),
            });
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

    pub fn iniciar(&self, nota: Option<String>, minutos: u64) -> Result<Vista, String> {
        if !(1..=120).contains(&minutos) {
            return Err("La duración debe estar entre 1 y 120 minutos.".into());
        }
        self.iniciar_durante(nota, Duration::from_secs(minutos * 60))
    }

    fn iniciar_durante(&self, nota: Option<String>, total: Duration) -> Result<Vista, String> {
        let mut e = self.estado();
        if e.fin.is_some() {
            return Err("Ya hay un bloque en curso.".into());
        }
        e.fin = Some(Instant::now() + total);
        e.total = total;
        e.nota = nota;
        Ok(e.vista())
    }

    pub fn cancelar(&self) -> Vista {
        let mut e = self.estado();
        e.fin = None;
        e.nota = None;
        e.vista()
    }

    /// La sesión terminada pendiente de registrar (una sola vez).
    pub fn tomar_terminada(&self) -> Option<Sesion> {
        self.estado().terminada.take()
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
            "---\ntipo_sesion: Estudio\nduracion_minutos: {}\nenfoque_sistema: Cognitivo\ntonelaje_objetivo: 000\n---\n\nNota de estudio: {nota}\n",
            self.minutos
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ciclo_completo() {
        let e = Estudio::default();
        let v = e
            .iniciar_durante(Some("Estudio/Rust".into()), Duration::from_secs(60))
            .unwrap();
        assert!(v.activo);
        assert!(e.iniciar(None, 25).is_err(), "no dos bloques a la vez");
        assert!(e.tomar_terminada().is_none(), "aún no terminó");

        e.0.lock().unwrap().fin = Some(Instant::now()); // el tiempo se agota
        assert!(!e.ver().activo);
        let s = e.tomar_terminada().unwrap();
        assert!(e.tomar_terminada().is_none(), "se registra una sola vez");
        assert_eq!(s.minutos, 1);
        let r = s.registro();
        assert!(r.starts_with("---\ntipo_sesion: Estudio\nduracion_minutos: 1\n"));
        assert!(r.contains("[[Estudio/Rust]]"));
        assert!(
            e.iniciar(None, 25).is_ok(),
            "se puede empezar otro bloque enseguida"
        );
    }

    #[test]
    fn valida_duracion_y_cancelar() {
        let e = Estudio::default();
        assert!(e.iniciar(None, 0).is_err());
        assert!(e.iniciar(None, 121).is_err());
        e.iniciar(None, 25).unwrap();
        assert!(!e.cancelar().activo);
        assert!(e.tomar_terminada().is_none(), "cancelar no registra sesión");
    }
}
