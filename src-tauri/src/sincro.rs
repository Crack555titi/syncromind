//! Sincronización por WiFi (red local), sin servidores ni internet.
//! La PC escucha en la red de casa; el celular (u otra PC) se vincula una vez con un código de 6 dígitos que
//! la PC muestra y que cambia cada 30 s. El vínculo usa SPAKE2: el código nunca viaja por la red y quien espíe
//! la WiFi no puede adivinarlo probando combinaciones después. Al vincular, el celular recibe un secreto largo
//! con el que se cifra (AES-256-GCM) todo el tráfico: sin él no se puede leer ni escribir nada.
//! Cada dispositivo guarda sus notas con su propia clave.
//! Conflictos: gana la versión más reciente y la otra queda en VERSIONES (snapshots). El Gimnasio se fusiona.

use crate::boveda::{Boveda, Entrada};
use crate::gimnasio::{Bitacora, Gimnasio};
use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::time::{SystemTime, UNIX_EPOCH};

pub const PUERTO: u16 = 47823;

/// Puerto en el que escucha esta PC; `SYNCROMIND_PUERTO` lo cambia (pruebas con otra copia abierta).
pub fn puerto() -> u16 {
    std::env::var("SYNCROMIND_PUERTO")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(PUERTO)
}
const DATOS: &str = "sincro";
pub const SECRETO_SERVIDOR: &str = "sincro-servidor";
pub const SECRETO_CLIENTE: &str = "sincro-cliente";
/// Margen de reloj aceptado entre dispositivos (frena reenvíos de mensajes viejos capturados en la red).
const MARGEN_MS: u64 = 5 * 60 * 1000;
pub const MAX_CUERPO: usize = 64 * 1024 * 1024;

fn ahora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

// ---------- Vínculo: código de 6 dígitos cada 30 s + SPAKE2 ----------

pub const VENTANA_S: u64 = 30;
/// La PC acepta vínculos solo durante este rato tras pulsar «Vincular un dispositivo».
pub const VINCULO_ABIERTO_S: u64 = 120;
/// Intentos por código: con 6 dígitos, adivinar por fuerza bruta en una sesión es ~1 entre 50.000.
const MAX_INTENTOS: u32 = 5;
const IDENTIDAD: &[u8] = b"syncromind-vinculo-v1";

fn ventana(ms: u64) -> u64 {
    ms / 1000 / VENTANA_S
}

/// Código de 6 dígitos de una ventana de 30 s (como las apps de autenticación, con semilla propia).
pub fn codigo6(semilla: &[u8], ventana: u64) -> String {
    let h = Sha256::new()
        .chain_update(semilla)
        .chain_update(ventana.to_be_bytes())
        .finalize();
    format!(
        "{:06}",
        u32::from_be_bytes([h[0], h[1], h[2], h[3]]) % 1_000_000
    )
}

#[derive(Serialize, Deserialize)]
struct MsgVinculo {
    mensaje: Vec<u8>,
    #[serde(default)]
    secreto: Option<Vec<u8>>,
}

/// Lado de la PC: semilla aleatoria solo en memoria, ventana de vínculo abierta y límite de intentos.
pub struct Vinculo {
    semilla: [u8; 32],
    estado: std::sync::Mutex<(u64, u64, u32)>, // (abierto_hasta_ms, ventana, intentos en esa ventana)
}

impl Default for Vinculo {
    fn default() -> Self {
        let mut semilla = [0u8; 32];
        OsRng.fill_bytes(&mut semilla);
        Vinculo {
            semilla,
            estado: std::sync::Mutex::new((0, 0, 0)),
        }
    }
}

impl Vinculo {
    pub fn abrir(&self) {
        self.estado.lock().unwrap_or_else(|p| p.into_inner()).0 =
            ahora_ms() + VINCULO_ABIERTO_S * 1000;
    }

    /// (código vigente, segundos que le quedan) si el vínculo está abierto.
    pub fn codigo(&self) -> Option<(String, u64)> {
        let ahora = ahora_ms();
        if ahora >= self.estado.lock().unwrap_or_else(|p| p.into_inner()).0 {
            return None;
        }
        Some((
            codigo6(&self.semilla, ventana(ahora)),
            VENTANA_S - (ahora / 1000) % VENTANA_S,
        ))
    }

    /// Intento de vínculo del celular. Si usó el código vigente, los dos llegan a la misma clave SPAKE2
    /// y el secreto de sincronización viaja cifrado con ella; si no, el sobre es ilegible para él.
    pub fn atender(&self, secreto_sync: &[u8], cuerpo: &[u8]) -> Option<Vec<u8>> {
        let msg: MsgVinculo = serde_json::from_slice(cuerpo).ok()?;
        let ahora = ahora_ms();
        let v = ventana(ahora);
        {
            let mut e = self.estado.lock().unwrap_or_else(|p| p.into_inner());
            if ahora >= e.0 {
                return None; // vínculo cerrado
            }
            if e.1 != v {
                *e = (e.0, v, 0);
            }
            if e.2 >= MAX_INTENTOS {
                return None;
            }
            e.2 += 1;
        }
        let (estado, mio) = Spake2::<Ed25519Group>::start_symmetric(
            &Password::new(codigo6(&self.semilla, v)),
            &Identity::new(IDENTIDAD),
        );
        let clave = estado.finish(&msg.mensaje).ok()?;
        let sobre = Canal::nuevo(&clave).sellar("vinculo", secreto_sync);
        serde_json::to_vec(&MsgVinculo {
            mensaje: mio,
            secreto: Some(sobre),
        })
        .ok()
    }
}

/// Lado del celular: devuelve el secreto de sincronización si el código era el vigente.
pub async fn vincular<F, Fut>(codigo: &str, enviar: F) -> Result<Vec<u8>, String>
where
    F: FnOnce(Vec<u8>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, String>>,
{
    let codigo: String = codigo.chars().filter(|c| !c.is_whitespace()).collect();
    if codigo.len() != 6 || !codigo.chars().all(|c| c.is_ascii_digit()) {
        return Err("El código tiene 6 dígitos.".into());
    }
    let (estado, mio) =
        Spake2::<Ed25519Group>::start_symmetric(&Password::new(&codigo), &Identity::new(IDENTIDAD));
    let cuerpo = serde_json::to_vec(&MsgVinculo {
        mensaje: mio,
        secreto: None,
    })
    .map_err(|e| e.to_string())?;
    let r: MsgVinculo = serde_json::from_slice(&enviar(cuerpo).await?)
        .map_err(|_| "Respuesta inesperada de la PC.".to_string())?;
    let clave = estado
        .finish(&r.mensaje)
        .map_err(|_| "Respuesta inesperada de la PC.".to_string())?;
    Canal::nuevo(&clave)
        .abrir(
            "vinculo",
            &r.secreto.ok_or("Respuesta inesperada de la PC.")?,
        )
        .ok_or_else(|| "Código incorrecto o vencido. Escribe el que muestra la PC ahora.".into())
}

pub fn nuevo_secreto() -> Vec<u8> {
    let mut s = vec![0u8; 16];
    OsRng.fill_bytes(&mut s);
    s
}

// ---------- Canal cifrado ----------

pub struct Canal(Aes256Gcm);

impl Canal {
    pub fn nuevo(secreto: &[u8]) -> Self {
        let clave = Sha256::new()
            .chain_update(b"syncromind-sincro-v1")
            .chain_update(secreto)
            .finalize();
        Canal(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&clave)))
    }

    /// `aad` distingue petición de respuesta: una respuesta capturada no sirve como petición.
    pub fn sellar(&self, aad: &str, msg: &[u8]) -> Vec<u8> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut v = nonce.to_vec();
        v.extend(
            self.0
                .encrypt(
                    &nonce,
                    Payload {
                        msg,
                        aad: aad.as_bytes(),
                    },
                )
                .expect("cifrado AES-GCM"),
        );
        v
    }

    pub fn abrir(&self, aad: &str, datos: &[u8]) -> Option<Vec<u8>> {
        if datos.len() < 12 {
            return None;
        }
        let (nonce, c) = datos.split_at(12);
        self.0
            .decrypt(
                Nonce::from_slice(nonce),
                Payload {
                    msg: c,
                    aad: aad.as_bytes(),
                },
            )
            .ok()
    }
}

// ---------- Protocolo ----------

#[derive(Serialize, Deserialize, Debug)]
pub struct NotaViaje {
    pub ruta: String,
    pub contenido: String,
    pub mtime: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "tipo")]
enum Peticion {
    Manifiesto {
        ts: u64,
        notas: Vec<Entrada>,
        gimnasio: Bitacora,
        /// Notas borradas en el celular (ruta, ms) para borrarlas también aquí.
        #[serde(default)]
        borradas: Vec<(String, u64)>,
    },
    Subir {
        ts: u64,
        notas: Vec<NotaViaje>,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "tipo")]
enum Respuesta {
    Plan {
        quiero: Vec<String>,
        para_ti: Vec<NotaViaje>,
        gimnasio: Bitacora,
        #[serde(default)]
        borradas: Vec<(String, u64)>,
    },
    Subido {
        escritas: usize,
    },
    Error {
        mensaje: String,
    },
}

/// Qué notas pedirle al otro lado y cuáles mandarle: solo si difieren, gana la más reciente.
pub fn planificar(locales: &[Entrada], remotas: &[Entrada]) -> (Vec<String>, Vec<String>) {
    let mut pedir = Vec::new();
    let mut enviar = Vec::new();
    for r in remotas {
        match locales.iter().find(|l| l.ruta == r.ruta) {
            None => pedir.push(r.ruta.clone()),
            Some(l) if l.sha != r.sha && r.mtime > l.mtime => pedir.push(r.ruta.clone()),
            _ => {}
        }
    }
    for l in locales {
        match remotas.iter().find(|r| r.ruta == l.ruta) {
            None => enviar.push(l.ruta.clone()),
            Some(r) if l.sha != r.sha && l.mtime >= r.mtime => enviar.push(l.ruta.clone()),
            _ => {}
        }
    }
    (pedir, enviar)
}

fn notas_de(b: &Boveda, rutas: &[String]) -> Result<Vec<NotaViaje>, String> {
    rutas
        .iter()
        .map(|r| {
            let (contenido, mtime) = b.leer_con_fecha(r)?;
            Ok(NotaViaje {
                ruta: r.clone(),
                contenido,
                mtime,
            })
        })
        .collect()
}

fn escribir_notas(b: &Boveda, notas: &[NotaViaje]) -> Result<Vec<String>, String> {
    notas
        .iter()
        .map(|n| {
            crate::boveda::validar(&n.ruta)?;
            b.escribir_sincronizado(&n.ruta, &n.contenido, n.mtime)?;
            Ok(n.ruta.clone())
        })
        .collect()
}

/// Lado que responde (la PC): descifra, aplica y devuelve la respuesta cifrada. None = no autorizado.
pub fn atender(b: &Boveda, g: &Gimnasio, secreto: &[u8], cuerpo: &[u8]) -> Option<Vec<u8>> {
    let canal = Canal::nuevo(secreto);
    let peticion: Peticion = serde_json::from_slice(&canal.abrir("peticion", cuerpo)?).ok()?;
    let ts = match &peticion {
        Peticion::Manifiesto { ts, .. } | Peticion::Subir { ts, .. } => *ts,
    };
    if ts.abs_diff(ahora_ms()) > MARGEN_MS {
        return None; // mensaje viejo o reloj muy desfasado
    }
    let respuesta = (|| -> Result<Respuesta, String> {
        Ok(match peticion {
            Peticion::Manifiesto {
                notas,
                gimnasio,
                borradas,
                ..
            } => {
                b.aplicar_borradas(&borradas)?;
                let (mut quiero, enviar) = planificar(&b.manifiesto(), &notas);
                // No pedir lo que aquí se borró después de su última edición: no debe resucitar.
                let mias = b.borradas();
                quiero.retain(|r| {
                    let mtime = notas.iter().find(|n| &n.ruta == r).map_or(0, |n| n.mtime);
                    !mias.iter().any(|(x, t)| x == r && *t >= mtime)
                });
                Respuesta::Plan {
                    quiero,
                    para_ti: notas_de(b, &enviar)?,
                    gimnasio: g.fusionar(b, gimnasio)?,
                    borradas: mias,
                }
            }
            Peticion::Subir { notas, .. } => Respuesta::Subido {
                escritas: escribir_notas(b, &notas)?.len(),
            },
        })
    })()
    .unwrap_or_else(|mensaje| Respuesta::Error { mensaje });
    Some(canal.sellar("respuesta", &serde_json::to_vec(&respuesta).ok()?))
}

#[derive(Serialize, Debug, Default)]
pub struct Resumen {
    pub recibidas: Vec<String>,
    pub enviadas: usize,
    /// Notas que se borraron aquí porque se borraron en el otro dispositivo.
    pub borradas: Vec<String>,
}

/// Lado que inicia (el celular). `enviar` manda bytes cifrados y devuelve la respuesta (red real o pruebas).
pub async fn sincronizar<F, Fut>(
    b: &Boveda,
    g: &Gimnasio,
    secreto: &[u8],
    enviar: F,
) -> Result<Resumen, String>
where
    F: Fn(Vec<u8>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, String>>,
{
    let canal = Canal::nuevo(secreto);
    let ida = |p: &Peticion| canal.sellar("peticion", &serde_json::to_vec(p).expect("JSON"));
    let vuelta = |datos: Vec<u8>| -> Result<Respuesta, String> {
        let plano = canal
            .abrir("respuesta", &datos)
            .ok_or("La PC rechazó el código de vínculo o la respuesta llegó dañada.")?;
        serde_json::from_slice(&plano).map_err(|e| e.to_string())
    };

    let manifiesto = Peticion::Manifiesto {
        ts: ahora_ms(),
        notas: b.manifiesto(),
        gimnasio: g.listar(b)?,
        borradas: b.borradas(),
    };
    let (quiero, para_ti, gimnasio, borradas_pc) = match vuelta(enviar(ida(&manifiesto)).await?)? {
        Respuesta::Plan {
            quiero,
            para_ti,
            gimnasio,
            borradas,
        } => (quiero, para_ti, gimnasio, borradas),
        Respuesta::Error { mensaje } => return Err(format!("La PC respondió: {mensaje}")),
        Respuesta::Subido { .. } => return Err("Respuesta inesperada de la PC.".into()),
    };
    let borradas = b.aplicar_borradas(&borradas_pc)?;
    let recibidas = escribir_notas(b, &para_ti)?;
    g.fusionar(b, gimnasio)?;
    let mut enviadas = 0;
    if !quiero.is_empty() {
        let subir = Peticion::Subir {
            ts: ahora_ms(),
            notas: notas_de(b, &quiero)?,
        };
        match vuelta(enviar(ida(&subir)).await?)? {
            Respuesta::Subido { escritas } => enviadas = escritas,
            Respuesta::Error { mensaje } => return Err(format!("La PC respondió: {mensaje}")),
            Respuesta::Plan { .. } => return Err("Respuesta inesperada de la PC.".into()),
        }
    }
    Ok(Resumen {
        recibidas,
        enviadas,
        borradas,
    })
}

// ---------- Configuración guardada (cifrada en la Bóveda) ----------

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Config {
    /// Esta PC recibe sincronizaciones de sus dispositivos.
    pub servidor: bool,
    /// Dirección `ip:puerto` de la PC con la que este dispositivo está vinculado.
    pub par: Option<String>,
    pub ultima: Option<u64>,
    pub error: Option<String>,
}

pub fn leer_config(b: &Boveda) -> Config {
    b.leer_datos(DATOS)
        .ok()
        .flatten()
        .and_then(|d| serde_json::from_slice(&d).ok())
        .unwrap_or_default()
}

pub fn guardar_config(b: &Boveda, c: &Config) -> Result<(), String> {
    b.guardar_datos(DATOS, &serde_json::to_vec(c).map_err(|e| e.to_string())?)
}

/// `ip:puerto` o `nombre:puerto` sin nada más (va a una URL).
pub fn validar_direccion(d: &str) -> Result<String, String> {
    let d = d.trim();
    let d = if d.contains(':') {
        d.to_string()
    } else {
        format!("{d}:{PUERTO}")
    };
    let (host, puerto) = d.rsplit_once(':').ok_or("Dirección no válida.")?;
    let ok = !host.is_empty()
        && host.len() <= 100
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
        && puerto.parse::<u16>().is_ok_and(|p| p > 0);
    if ok {
        Ok(d)
    } else {
        Err(format!(
            "Dirección no válida: «{d}». Usa la que muestra la PC, p. ej. 192.168.1.20:{PUERTO}."
        ))
    }
}

/// IP de esta PC en la red local (la de la interfaz con ruta por defecto; no se envía ningún paquete).
pub fn ip_local() -> Option<String> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.168.0.1:9").ok()?;
    Some(s.local_addr().ok()?.ip().to_string())
}

// ---------- Servidor (solo escritorio) ----------

#[cfg(desktop)]
pub mod servidor {
    use super::*;
    use std::io::Read;
    use std::sync::{Arc, Mutex};
    use tauri::{AppHandle, Manager};

    #[derive(Default)]
    pub struct Servidor(Mutex<Option<Arc<tiny_http::Server>>>);

    impl Servidor {
        pub fn activo(&self) -> bool {
            self.0.lock().unwrap_or_else(|p| p.into_inner()).is_some()
        }

        pub fn detener(&self) {
            if let Some(s) = self.0.lock().unwrap_or_else(|p| p.into_inner()).take() {
                s.unblock();
            }
        }

        /// Escucha en la red local. Cada petición se descifra con el secreto vigente al llegar.
        pub fn arrancar(&self, app: AppHandle) -> Result<(), String> {
            self.detener();
            let srv = Arc::new(
                tiny_http::Server::http(("0.0.0.0", puerto()))
                    .map_err(|e| format!("No se pudo abrir el puerto {}: {e}", puerto()))?,
            );
            *self.0.lock().unwrap_or_else(|p| p.into_inner()) = Some(srv.clone());
            escuchar(srv, move |ruta, cuerpo| {
                let secreto = crate::secreto::leer(SECRETO_SERVIDOR).ok().flatten()?;
                match ruta {
                    "/sincro" => atender(
                        &app.state::<Boveda>(),
                        &app.state::<Gimnasio>(),
                        &secreto,
                        cuerpo,
                    ),
                    "/vincular" => app.state::<Vinculo>().atender(&secreto, cuerpo),
                    _ => None,
                }
            });
            Ok(())
        }
    }

    /// Bucle HTTP: solo `POST`; lo que `manejar` no autoriza (o no conoce) recibe 403.
    pub fn escuchar(
        srv: Arc<tiny_http::Server>,
        manejar: impl Fn(&str, &[u8]) -> Option<Vec<u8>> + Send + 'static,
    ) {
        std::thread::spawn(move || {
            for mut req in srv.incoming_requests() {
                let respuesta = (|| {
                    if *req.method() != tiny_http::Method::Post {
                        return None;
                    }
                    let mut cuerpo = Vec::new();
                    req.as_reader()
                        .take(MAX_CUERPO as u64)
                        .read_to_end(&mut cuerpo)
                        .ok()?;
                    manejar(req.url(), &cuerpo)
                })();
                let _ = match respuesta {
                    Some(r) => req.respond(tiny_http::Response::from_data(r)),
                    None => req.respond(tiny_http::Response::empty(403)),
                };
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entrada(ruta: &str, sha: &str, mtime: u64) -> Entrada {
        Entrada {
            ruta: ruta.into(),
            sha: sha.into(),
            mtime,
        }
    }

    #[test]
    fn codigo_de_6_digitos_cambia_cada_30s() {
        let sem = [7u8; 32];
        let c = codigo6(&sem, 100);
        assert!(c.len() == 6 && c.chars().all(|x| x.is_ascii_digit()));
        assert_eq!(codigo6(&sem, 100), c, "mismo código dentro de la ventana");
        assert_ne!(codigo6(&sem, 101), c, "cambia en la ventana siguiente");
        assert_ne!(codigo6(&[8u8; 32], 100), c, "otra PC, otro código");
    }

    #[tokio::test]
    async fn vinculo_spake2() {
        let pc = Vinculo::default();
        let secreto = nuevo_secreto();
        let atender = |c: Vec<u8>| {
            let r = pc.atender(&secreto, &c).ok_or("403".to_string());
            async move { r }
        };
        assert_eq!(
            vincular("123456", atender).await.unwrap_err(),
            "403",
            "cerrado hasta pulsar «Vincular»"
        );
        pc.abrir();
        let (codigo, resta) = pc.codigo().unwrap();
        assert!((1..=VENTANA_S).contains(&resta));
        let atender = |c: Vec<u8>| {
            let r = pc.atender(&secreto, &c).ok_or("403".to_string());
            async move { r }
        };
        assert_eq!(
            vincular(&codigo, atender).await.unwrap(),
            secreto,
            "código correcto → recibe el secreto"
        );
        let malo = format!("{:06}", (codigo.parse::<u32>().unwrap() + 1) % 1_000_000);
        let atender = |c: Vec<u8>| {
            let r = pc.atender(&secreto, &c).ok_or("403".to_string());
            async move { r }
        };
        assert!(
            vincular(&malo, atender)
                .await
                .unwrap_err()
                .contains("incorrecto"),
            "código equivocado no revela nada"
        );
        assert!(vincular("12a456", |_| async { Ok(vec![]) }).await.is_err());
        // Límite de intentos por código (1 correcto + 1 malo ya usados en esta ventana).
        let mut bloqueado = false;
        for _ in 0..MAX_INTENTOS {
            let atender = |c: Vec<u8>| {
                let r = pc.atender(&secreto, &c).ok_or("403".to_string());
                async move { r }
            };
            if vincular(&malo, atender).await.unwrap_err() == "403" {
                bloqueado = true;
                break;
            }
        }
        assert!(
            bloqueado,
            "tras {MAX_INTENTOS} intentos por código, la PC deja de responder"
        );
    }

    #[test]
    fn canal_autentica_y_distingue_sentido() {
        let a = Canal::nuevo(b"0123456789abcdef");
        let sellado = a.sellar("peticion", b"hola");
        assert_eq!(a.abrir("peticion", &sellado).unwrap(), b"hola");
        assert!(
            a.abrir("respuesta", &sellado).is_none(),
            "una respuesta no vale como petición"
        );
        assert!(
            Canal::nuevo(b"otro-secreto-xxx")
                .abrir("peticion", &sellado)
                .is_none(),
            "otro código"
        );
    }

    #[test]
    fn plan_gana_la_mas_reciente() {
        let local = [
            entrada("a", "1", 10),
            entrada("b", "2", 50),
            entrada("solo-local", "3", 1),
            entrada("igual", "x", 1),
        ];
        let remota = [
            entrada("a", "9", 20),
            entrada("b", "8", 40),
            entrada("solo-remota", "4", 1),
            entrada("igual", "x", 99),
        ];
        let (pedir, enviar) = planificar(&local, &remota);
        assert_eq!(pedir, vec!["a", "solo-remota"]);
        assert_eq!(enviar, vec!["b", "solo-local"]);
    }

    #[test]
    fn direcciones() {
        assert_eq!(
            validar_direccion(" 192.168.1.20 ").unwrap(),
            format!("192.168.1.20:{PUERTO}")
        );
        assert_eq!(
            validar_direccion("mi-pc.local:5000").unwrap(),
            "mi-pc.local:5000"
        );
        for mal in ["", "http://x", "a b:1", "x:0", "x:99999", "x/../y:1"] {
            assert!(validar_direccion(mal).is_err(), "{mal}");
        }
    }

    /// Por red de verdad: servidor HTTP en 127.0.0.1 y cliente reqwest, como entre la PC y el celular.
    #[cfg(desktop)]
    #[tokio::test]
    async fn sincroniza_por_http() {
        use std::sync::Arc;
        let pc = Arc::new((Boveda::de_prueba("sincro-http-pc"), Gimnasio::default()));
        let cel = Boveda::de_prueba("sincro-http-cel");
        let gcel = Gimnasio::default();
        let secreto = nuevo_secreto();
        pc.0.guardar("Desde/PC", "hola desde la PC").unwrap();
        cel.guardar("Desde/Celular", "hola desde el celular")
            .unwrap();

        let srv = Arc::new(tiny_http::Server::http("127.0.0.1:0").unwrap());
        let url = format!(
            "http://127.0.0.1:{}/sincro",
            srv.server_addr().to_ip().unwrap().port()
        );
        let (pc2, s2) = (pc.clone(), secreto.clone());
        servidor::escuchar(srv.clone(), move |_, c| atender(&pc2.0, &pc2.1, &s2, c));

        let http = reqwest::Client::new();
        let enviar = |cuerpo: Vec<u8>| {
            let p = http.post(&url).body(cuerpo).send();
            async move {
                let r = p.await.map_err(|e| e.to_string())?;
                if !r.status().is_success() {
                    return Err(format!("HTTP {}", r.status()));
                }
                r.bytes()
                    .await
                    .map(|b| b.to_vec())
                    .map_err(|e| e.to_string())
            }
        };
        let r = sincronizar(&cel, &gcel, &secreto, enviar).await.unwrap();
        assert_eq!(r.recibidas, vec!["Desde/PC"]);
        assert_eq!(
            pc.0.leer("Desde/Celular").unwrap().contenido(),
            "hola desde el celular"
        );

        // Otra petición sin el código correcto: 403 y nada cambia.
        let resp = http
            .post(&url)
            .body(b"basura".to_vec())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), 403);
        assert_eq!(
            http.get(&url).send().await.unwrap().status(),
            403,
            "solo POST"
        );
        srv.unblock();
    }

    /// Ida y vuelta completa entre dos Bóvedas distintas (claves distintas), sin red.
    #[tokio::test]
    async fn sincroniza_dos_dispositivos() {
        let (pc, cel) = (
            Boveda::de_prueba("sincro-pc"),
            Boveda::de_prueba("sincro-cel"),
        );
        let (gpc, gcel) = (Gimnasio::default(), Gimnasio::default());
        let secreto = nuevo_secreto();
        pc.guardar("Rust/Ownership", "desde la PC").unwrap();
        cel.guardar("Ideas/Celular", "escrito en el celular")
            .unwrap();
        gpc.crear(&pc, "Sentadilla", "Fuerza", 2000.0).unwrap();
        gcel.crear(&cel, "Sentadilla", "Fuerza", 2400.0).unwrap();
        gcel.crear(&cel, "Remo", "Fuerza", 900.0).unwrap();

        let enviar = |cuerpo: Vec<u8>| {
            let r = atender(&pc, &gpc, &secreto, &cuerpo).ok_or("403".to_string());
            async move { r }
        };
        let resumen = sincronizar(&cel, &gcel, &secreto, enviar).await.unwrap();
        assert_eq!(resumen.recibidas, vec!["Rust/Ownership"]);
        assert_eq!(resumen.enviadas, 1);
        assert_eq!(
            pc.leer("Ideas/Celular").unwrap().contenido(),
            "escrito en el celular",
            "lo del celular llega a la PC"
        );
        assert_eq!(
            cel.leer("Rust/Ownership").unwrap().contenido(),
            "desde la PC"
        );
        let (bp, bc) = (gpc.listar(&pc).unwrap(), gcel.listar(&cel).unwrap());
        assert_eq!(
            serde_json::to_value(&bp).unwrap(),
            serde_json::to_value(&bc).unwrap(),
            "gimnasio idéntico"
        );
        assert_eq!(
            serde_json::to_value(&bp).unwrap()["ejercicios"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        // Conflicto: el celular edita después → gana el celular y lo de la PC queda en VERSIONES.
        pc.guardar("Rust/Ownership", "editado en la PC").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        cel.guardar("Rust/Ownership", "editado en el celular")
            .unwrap();
        let enviar = |cuerpo: Vec<u8>| {
            let r = atender(&pc, &gpc, &secreto, &cuerpo).ok_or("403".to_string());
            async move { r }
        };
        sincronizar(&cel, &gcel, &secreto, enviar).await.unwrap();
        assert_eq!(
            pc.leer("Rust/Ownership").unwrap().contenido(),
            "editado en el celular"
        );
        let versiones: Vec<String> = pc
            .historial("Rust/Ownership")
            .iter()
            .map(|v| {
                pc.leer_version(
                    "Rust/Ownership",
                    serde_json::to_value(v).unwrap()["id"].as_u64().unwrap(),
                )
                .unwrap()
            })
            .collect();
        assert!(
            versiones.contains(&"editado en la PC".to_string()),
            "nada se pierde: {versiones:?}"
        );

        // Borrar en el celular → se borra en la PC; borrar en la PC → se borra en el celular. Nada resucita.
        cel.eliminar("Ideas/Celular").unwrap();
        pc.eliminar("Rust/Ownership").unwrap();
        let enviar = |cuerpo: Vec<u8>| {
            let r = atender(&pc, &gpc, &secreto, &cuerpo).ok_or("403".to_string());
            async move { r }
        };
        let r = sincronizar(&cel, &gcel, &secreto, enviar).await.unwrap();
        assert_eq!(r.borradas, vec!["Rust/Ownership"]);
        assert!(
            pc.leer("Ideas/Celular").is_err(),
            "el borrado del celular llega a la PC"
        );
        assert!(
            cel.leer("Rust/Ownership").is_err(),
            "el borrado de la PC llega al celular"
        );
        assert!(pc.listar().is_empty() && cel.listar().is_empty());

        // Código equivocado: la PC no responde nada útil.
        let otro = nuevo_secreto();
        let enviar = |cuerpo: Vec<u8>| {
            let r = atender(&pc, &gpc, &secreto, &cuerpo).ok_or("403".to_string());
            async move { r }
        };
        assert!(sincronizar(&cel, &gcel, &otro, enviar).await.is_err());
    }
}
