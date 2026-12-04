//! Estudio: Pomodoro con bloqueo activo. El reloj y el bloqueo viven en Rust;
//! la interfaz solo lo muestra. Al llegar a cero, la Bóveda queda bloqueada hasta resolver el micro-reto.

use aes_gcm::aead::OsRng;
use aes_gcm::aead::rand_core::RngCore;
use serde::Serialize;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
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

/// Identificador único por reto: la IA trabaja de forma asíncrona y no debe tocar un reto que ya cambió.
static SIGUIENTE_ID: AtomicU64 = AtomicU64::new(1);

struct Reto {
    id: u64,
    ejercicio: &'static str,
    aritmetico: String,
    codigo: String,
    /// Pregunta de repaso generada por la IA a partir de la nota, con su respuesta esperada.
    ia: Option<(String, String)>,
}

impl Reto {
    fn enunciado(&self) -> String {
        match &self.ia {
            Some((pregunta, _)) => format!("Haz {}. Después responde: {pregunta}", self.ejercicio),
            None => self.aritmetico.clone(),
        }
    }
}

/// Cómo se comprueba el reto actual.
pub enum Verificacion {
    Codigo {
        id: u64,
        codigo: String,
    },
    Ia {
        id: u64,
        pregunta: String,
        esperada: String,
    },
}

#[derive(Serialize, Debug)]
pub struct Vista {
    restante_ms: u64,
    total_ms: u64,
    pub activo: bool,
    bloqueado: bool,
    reto: Option<String>,
    reto_ia: bool,
    pub nota: Option<String>,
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
        id: SIGUIENTE_ID.fetch_add(1, Ordering::Relaxed),
        ejercicio,
        aritmetico: format!("Haz {ejercicio}. Después introduce el resultado de {a} × {b}."),
        codigo: (a * b).to_string(),
        ia: None,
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
            reto: self.reto.as_ref().map(Reto::enunciado),
            reto_ia: self.reto.as_ref().is_some_and(|r| r.ia.is_some()),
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

    /// Reto que aún puede convertirse en pregunta de repaso: (id, nota estudiada).
    pub fn reto_pendiente_ia(&self) -> Option<(u64, String)> {
        let e = self.estado();
        let r = e.reto.as_ref().filter(|r| r.ia.is_none())?;
        Some((r.id, e.nota.clone()?))
    }

    /// Sustituye la cuenta por la pregunta de la IA, solo si el reto sigue siendo el mismo.
    pub fn mejorar(&self, id: u64, pregunta: String, esperada: String) -> bool {
        let mut e = self.estado();
        match e.reto.as_mut().filter(|r| r.id == id && r.ia.is_none()) {
            Some(r) => {
                r.ia = Some((pregunta, esperada));
                true
            }
            None => false,
        }
    }

    /// Vuelve a la cuenta aritmética (p. ej. si la IA deja de responder): nunca queda un bloqueo sin salida.
    pub fn degradar(&self, id: u64) {
        if let Some(r) = self.estado().reto.as_mut().filter(|r| r.id == id) {
            r.ia = None;
        }
    }

    pub fn verificacion(&self) -> Result<Verificacion, String> {
        let e = self.estado();
        let r = e.reto.as_ref().ok_or("No hay ningún bloqueo activo.")?;
        Ok(match &r.ia {
            Some((pregunta, esperada)) => Verificacion::Ia {
                id: r.id,
                pregunta: pregunta.clone(),
                esperada: esperada.clone(),
            },
            None => Verificacion::Codigo {
                id: r.id,
                codigo: r.codigo.clone(),
            },
        })
    }

    /// Levanta el bloqueo una vez verificado el reto `id`.
    pub fn cerrar(&self, id: u64) -> Result<Sesion, String> {
        let mut e = self.estado();
        let reto = match e.reto.as_ref() {
            Some(r) if r.id == id => r.enunciado(),
            _ => return Err("El micro-reto cambió; vuelve a intentarlo.".into()),
        };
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

    /// Lo que hace el comando resolver_reto para un reto aritmético.
    fn resolver(e: &Estudio, codigo: &str) -> Result<Sesion, String> {
        match e.verificacion()? {
            Verificacion::Codigo { id, codigo: c } if c == codigo.trim() => e.cerrar(id),
            Verificacion::Codigo { .. } => Err("Código incorrecto.".into()),
            Verificacion::Ia { .. } => Err("requiere IA".into()),
        }
    }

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
        assert!(resolver(&e, "no").is_err());
        assert!(e.bloqueado(), "un código incorrecto mantiene el bloqueo");

        let s = resolver(&e, &codigo(&e)).unwrap();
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
            resolver(&e, "1").is_err(),
            "sin bloqueo no hay reto que resolver"
        );
    }

    #[test]
    fn reto_con_ia_y_degradacion() {
        let e = Estudio::default();
        e.iniciar_durante(Some("Estudio/Rust".into()), Duration::from_secs(60))
            .unwrap();
        e.0.lock().unwrap().fin = Some(Instant::now());
        let (id, nota) = e.reto_pendiente_ia().unwrap();
        assert_eq!(nota, "Estudio/Rust");
        assert!(!e.mejorar(id + 999, "x".into(), "y".into()), "id ajeno");
        assert!(e.mejorar(id, "¿Qué es ownership?".into(), "un dueño".into()));
        assert!(e.reto_pendiente_ia().is_none(), "ya mejorado");
        let v = e.ver();
        assert!(v.reto_ia && v.reto.unwrap().contains("responde: ¿Qué es ownership?"));
        assert!(matches!(e.verificacion().unwrap(), Verificacion::Ia { .. }));

        e.degradar(id); // la IA dejó de responder
        assert!(!e.ver().reto_ia);
        let c = codigo(&e);
        assert!(e.cerrar(id + 1).is_err(), "no cierra un reto distinto");
        assert!(resolver(&e, &c).is_ok());

        // Sin nota estudiada no hay pregunta de repaso posible.
        e.iniciar_durante(None, Duration::from_secs(60)).unwrap();
        e.0.lock().unwrap().fin = Some(Instant::now());
        assert!(e.bloqueado() && e.reto_pendiente_ia().is_none());
    }

    #[test]
    fn reto_coherente() {
        for _ in 0..50 {
            let r = nuevo_reto();
            let n: u32 = r.codigo.parse().unwrap();
            assert!((36..=441).contains(&n), "{}", r.aritmetico);
        }
    }
}
