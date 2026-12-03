//! Bóveda: notas Markdown cifradas con AES-256-GCM en disco local.
//! Formato de archivo `<ruta>.md.enc` = nonce (12 bytes) || texto cifrado + tag.
//! La ruta relativa va como AAD: un archivo copiado o renombrado a mano no descifra.

use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

const EXT: &str = ".md.enc";
const NONCE_LEN: usize = 12;
const RESERVADOS_WIN: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub struct Boveda {
    dir: PathBuf,
    cifra: Aes256Gcm,
}

#[derive(Serialize)]
pub struct Nota {
    contenido: String,
    sha256: String,
}

impl Nota {
    pub fn contenido(&self) -> &str {
        &self.contenido
    }
}

/// Acepta solo `carpeta/sub/nota` con letras, dígitos, espacio, `-` y `_`: sin `..`, rutas absolutas ni nombres reservados.
pub fn validar(rel: &str) -> Result<(), String> {
    let ok = !rel.is_empty()
        && rel.len() <= 200
        && rel.split('/').all(|c| {
            !c.is_empty()
                && c.trim() == c
                && c.chars()
                    .all(|ch| ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '_'))
                && !RESERVADOS_WIN.contains(&c.to_uppercase().as_str())
        });
    if ok {
        Ok(())
    } else {
        Err(format!(
            "Ruta no válida: «{rel}». Usa carpeta/nota con letras, números, espacios, - o _."
        ))
    }
}

fn sha256_hex(texto: &str) -> String {
    format!("{:x}", Sha256::digest(texto.as_bytes()))
}

/// ¿Hay algún archivo cifrado (notas o datos) bajo `dir`?
fn hay_cifrados(dir: &Path) -> bool {
    fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
        let p = e.path();
        if p.is_dir() {
            hay_cifrados(&p)
        } else {
            p.to_string_lossy().ends_with(".enc")
        }
    })
}

/// Escritura atómica: un corte a mitad de guardado no deja el archivo a medias.
fn escribir_atomico(destino: &Path, datos: &[u8]) -> std::io::Result<()> {
    if let Some(padre) = destino.parent() {
        fs::create_dir_all(padre)?;
    }
    let tmp = destino.with_extension("enc.tmp");
    fs::write(&tmp, datos)?;
    fs::rename(&tmp, destino)
}

fn recorrer(base: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entradas) = fs::read_dir(dir) else {
        return;
    };
    for e in entradas.flatten() {
        let p = e.path();
        if p.is_dir() {
            recorrer(base, &p, out);
        } else if let Some(rel) = p
            .strip_prefix(base)
            .ok()
            .and_then(|r| r.to_str())
            .and_then(|r| r.strip_suffix(EXT))
        {
            out.push(rel.replace('\\', "/"));
        }
    }
}

/// Obtiene la clave AES-256 del llavero del sistema; la crea en el primer uso.
/// Si ya hay notas cifradas y falta la clave, falla en vez de crear otra (las notas quedarían ilegibles).
pub fn clave_del_llavero(dir: &Path) -> Result<[u8; 32], String> {
    match crate::secreto::leer("boveda-aes256")? {
        Some(s) => s
            .try_into()
            .map_err(|_| "La clave de la Bóveda en el llavero está dañada.".to_string()),
        None => {
            if hay_cifrados(dir) {
                return Err("Hay notas cifradas pero falta su clave en el llavero del sistema. No se genera otra para no perderlas.".into());
            }
            let k = Aes256Gcm::generate_key(&mut OsRng);
            crate::secreto::guardar("boveda-aes256", &k)?;
            Ok(k.into())
        }
    }
}

impl Boveda {
    pub fn abrir(dir: PathBuf, clave: &[u8; 32]) -> Self {
        Self {
            dir,
            cifra: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(clave)),
        }
    }

    fn ruta(&self, rel: &str) -> Result<PathBuf, String> {
        validar(rel)?;
        Ok(self.dir.join(format!("{rel}{EXT}")))
    }

    pub fn listar(&self) -> Vec<String> {
        let mut v = Vec::new();
        recorrer(&self.dir, &self.dir, &mut v);
        v.sort();
        v
    }

    /// nonce aleatorio nuevo en cada escritura || texto cifrado + tag; `aad` ata el contenido a su nombre.
    fn sellar(&self, aad: &str, msg: &[u8]) -> Result<Vec<u8>, String> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let cifrado = self
            .cifra
            .encrypt(
                &nonce,
                Payload {
                    msg,
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| "Error al cifrar.".to_string())?;
        let mut datos = nonce.to_vec();
        datos.extend_from_slice(&cifrado);
        Ok(datos)
    }

    /// None si está dañado, alterado o no es de esta Bóveda.
    fn desellar(&self, aad: &str, datos: &[u8]) -> Option<Vec<u8>> {
        if datos.len() < NONCE_LEN {
            return None;
        }
        let (nonce, cifrado) = datos.split_at(NONCE_LEN);
        self.cifra
            .decrypt(
                Nonce::from_slice(nonce),
                Payload {
                    msg: cifrado,
                    aad: aad.as_bytes(),
                },
            )
            .ok()
    }

    pub fn leer(&self, rel: &str) -> Result<Nota, String> {
        let datos =
            fs::read(self.ruta(rel)?).map_err(|e| format!("No se pudo leer «{rel}»: {e}"))?;
        let plano = self.desellar(rel, &datos).ok_or_else(|| {
            format!("«{rel}» no supera la verificación de integridad: fue alterada o no es de esta Bóveda.")
        })?;
        let contenido =
            String::from_utf8(plano).map_err(|_| format!("«{rel}» no es texto UTF-8."))?;
        Ok(Nota {
            sha256: sha256_hex(&contenido),
            contenido,
        })
    }

    pub fn guardar(&self, rel: &str, contenido: &str) -> Result<String, String> {
        let destino = self.ruta(rel)?;
        let datos = self.sellar(rel, contenido.as_bytes())?;
        escribir_atomico(&destino, &datos)
            .map_err(|e| format!("No se pudo guardar «{rel}»: {e}"))?;
        Ok(sha256_hex(contenido))
    }

    /// Datos internos de la app (no aparecen en el árbol de notas): `<dir>/_<nombre>.enc`.
    pub fn guardar_datos(&self, nombre: &str, datos: &[u8]) -> Result<(), String> {
        let aad = format!("_{nombre}");
        let sellado = self.sellar(&aad, datos)?;
        escribir_atomico(&self.dir.join(format!("{aad}.enc")), &sellado)
            .map_err(|e| format!("No se pudo guardar {nombre}: {e}"))
    }

    /// Ok(None) si aún no existen.
    pub fn leer_datos(&self, nombre: &str) -> Result<Option<Vec<u8>>, String> {
        let aad = format!("_{nombre}");
        match fs::read(self.dir.join(format!("{aad}.enc"))) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("No se pudo leer {nombre}: {e}")),
            Ok(d) => self.desellar(&aad, &d).map(Some).ok_or_else(|| {
                format!("Los datos de {nombre} no superan la verificación de integridad.")
            }),
        }
    }

    #[cfg(test)]
    pub fn de_prueba(nombre: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("syncromind-test-{nombre}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Boveda::abrir(dir, &[7u8; 32])
    }

    /// Notas que enlazan a `rel` con `[[rel]]` o `[[nombre]]` (como Obsidian, sin distinguir mayúsculas).
    pub fn enlaces_entrantes(&self, rel: &str) -> Vec<String> {
        let nombre = rel.rsplit('/').next().unwrap_or(rel);
        self.listar()
            .into_iter()
            .filter(|r| r != rel)
            .filter(|r| {
                self.leer(r)
                    .is_ok_and(|n| enlaza_a(&n.contenido, rel, nombre))
            })
            .collect()
    }

    pub fn crear(&self, rel: &str) -> Result<String, String> {
        if self.ruta(rel)?.exists() {
            return Err(format!("Ya existe una nota «{rel}»."));
        }
        self.guardar(rel, "")
    }
}

/// ¿Contiene `texto` un `[[destino]]`, `[[destino|alias]]` o `[[destino#sección]]` hacia `rel` o `nombre`?
fn enlaza_a(texto: &str, rel: &str, nombre: &str) -> bool {
    texto
        .split("[[")
        .skip(1)
        .filter_map(|t| t.split_once("]]"))
        .any(|(dentro, _)| {
            let destino = dentro
                .split(['|', '#'])
                .next()
                .unwrap_or("")
                .trim()
                .to_lowercase();
            destino == rel.to_lowercase() || destino == nombre.to_lowercase()
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn boveda(nombre: &str) -> Boveda {
        Boveda::de_prueba(nombre)
    }

    #[test]
    fn ida_y_vuelta_cifrada() {
        let b = boveda("ida");
        let hash = b
            .guardar("ideas/hipertrofia", "# Series\n10x3 <script>")
            .unwrap();
        let n = b.leer("ideas/hipertrofia").unwrap();
        assert_eq!(n.contenido, "# Series\n10x3 <script>");
        assert_eq!(n.sha256, hash);
        assert_eq!(hash.len(), 64);
        let bruto = fs::read(b.dir.join("ideas/hipertrofia.md.enc")).unwrap();
        assert!(
            !bruto.windows(6).any(|w| w == b"Series"),
            "el disco no debe tener texto plano"
        );
        assert_eq!(b.listar(), vec!["ideas/hipertrofia"]);
    }

    #[test]
    fn detecta_alteracion_y_archivo_movido() {
        let b = boveda("alterado");
        b.guardar("a", "secreto").unwrap();
        let p = b.dir.join("a.md.enc");
        let mut bruto = fs::read(&p).unwrap();
        fs::write(b.dir.join("b.md.enc"), &bruto).unwrap(); // copiado con otro nombre
        assert!(b.leer("b").is_err());
        *bruto.last_mut().unwrap() ^= 1;
        fs::write(&p, &bruto).unwrap();
        assert!(b.leer("a").is_err());
    }

    #[test]
    fn datos_internos_cifrados_y_ocultos() {
        let b = boveda("datos");
        assert_eq!(b.leer_datos("gimnasio").unwrap(), None);
        b.guardar_datos("gimnasio", b"{\"x\":1}").unwrap();
        assert_eq!(b.leer_datos("gimnasio").unwrap().unwrap(), b"{\"x\":1}");
        assert!(b.listar().is_empty(), "no aparecen como notas");
        assert!(hay_cifrados(&b.dir), "cuentan para no regenerar la clave");
        fs::write(b.dir.join("_gimnasio.enc"), b"basura-basura-basura").unwrap();
        assert!(b.leer_datos("gimnasio").is_err());
    }

    #[test]
    fn enlaces_entrantes_estilo_obsidian() {
        let b = boveda("enlaces");
        b.guardar("Rust/Ownership", "# Ownership").unwrap();
        b.guardar("Diario/Hoy", "Repasé [[ownership|el dueño]] y [[Otra]].")
            .unwrap();
        b.guardar("Indice", "Ver [[Rust/Ownership#reglas]]")
            .unwrap();
        b.guardar("Suelta", "sin enlaces [[ ]] ni [[Ownershipx]]")
            .unwrap();
        assert_eq!(
            b.enlaces_entrantes("Rust/Ownership"),
            vec!["Diario/Hoy", "Indice"]
        );
        assert!(b.enlaces_entrantes("Indice").is_empty());
    }

    #[test]
    fn crear_no_sobrescribe() {
        let b = boveda("crear");
        b.guardar("n", "texto").unwrap();
        assert!(b.crear("n").is_err());
        assert_eq!(b.leer("n").unwrap().contenido, "texto");
    }

    #[test]
    fn rechaza_rutas_peligrosas() {
        for r in [
            "", "../fuera", "a/../b", "/abs", "C:\\x", "a//b", "a/", " a", "nota.md", "con", "a\\b",
        ] {
            assert!(validar(r).is_err(), "debería rechazar «{r}»");
        }
        for r in ["nota", "Gimnasio/Semana 1", "año_2026/día-3"] {
            assert!(validar(r).is_ok(), "debería aceptar «{r}»");
        }
    }
}
