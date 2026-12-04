//! Bóveda: notas Markdown cifradas con AES-256-GCM en disco local.
//! Formato de archivo `<ruta>.md.enc` = nonce (12 bytes) || texto cifrado + tag.
//! La ruta relativa va como AAD: un archivo copiado o renombrado a mano no descifra.

use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::indice;

const EXT: &str = ".md.enc";
const NONCE_LEN: usize = 12;
/// Snapshots: carpeta oculta, cada cuánto como mínimo y cuántos se conservan por nota.
const HISTORIAL: &str = ".history";
const INTERVALO_SNAPSHOT: Duration = Duration::from_secs(5 * 60);
const MAX_SNAPSHOTS: usize = 30;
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

#[derive(Serialize)]
pub struct Enlace {
    destino: String,
    /// Nota a la que resuelve, si existe.
    ruta: Option<String>,
}

/// Conexiones de una nota, para el panel lateral y el grafo local.
#[derive(Serialize)]
pub struct Conexiones {
    salientes: Vec<Enlace>,
    entrantes: Vec<String>,
    menciones: Vec<String>,
}

/// Estado de una nota para sincronizar: hash del texto y última modificación (ms desde 1970).
#[derive(Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct Entrada {
    pub ruta: String,
    pub sha: String,
    pub mtime: u64,
}

#[derive(Serialize)]
pub struct Version {
    /// Milisegundos desde 1970 (también es el nombre del archivo).
    id: u64,
    bytes: u64,
}

fn ahora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Acepta solo `carpeta/sub/nota` con letras, dígitos, espacio, `-` y `_`: sin `..`, rutas absolutas ni nombres reservados.
/// Títulos libres como en Obsidian (puntos, comas, paréntesis, acentos…), salvo lo que rompe archivos o enlaces:
/// `< > : " \ | ? * [ ] # ^`, controles, `.`/`..`, empezar o terminar con punto o espacio y nombres reservados de Windows.
pub fn validar(rel: &str) -> Result<(), String> {
    const PROHIBIDOS: &[char] = &['<', '>', ':', '"', '\\', '|', '?', '*', '[', ']', '#', '^'];
    let ok = !rel.is_empty()
        && rel.len() <= 200
        && rel.split('/').all(|c| {
            let base = c.split('.').next().unwrap_or(c).trim_end().to_uppercase();
            !c.is_empty()
                && c.trim() == c
                && !c.starts_with('.')
                && !c.ends_with('.')
                && c.chars().count() <= 100
                && !c
                    .chars()
                    .any(|ch| ch.is_control() || PROHIBIDOS.contains(&ch))
                && !RESERVADOS_WIN.contains(&base.as_str())
        });
    if ok {
        Ok(())
    } else {
        Err(format!(
            "Ruta no válida: «{rel}». El título no puede llevar < > : \" \\ | ? * [ ] # ^ ni empezar o terminar con punto."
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
            if !e.file_name().to_string_lossy().starts_with('.') {
                recorrer(base, &p, out); // .history y demás carpetas ocultas no son notas
            }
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
        if let Ok(anterior) = self.leer(rel)
            && self.merece_snapshot(rel, &anterior.contenido, contenido)
        {
            self.snapshot(rel, &anterior.contenido)?;
        }
        self.escribir(rel, contenido)
    }

    fn escribir(&self, rel: &str, contenido: &str) -> Result<String, String> {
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

    // ---------- Sincronización ----------

    pub fn mtime(&self, rel: &str) -> u64 {
        self.ruta(rel)
            .ok()
            .and_then(|p| fs::metadata(p).ok()?.modified().ok())
            .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64)
    }

    /// Todas las notas legibles con su hash y fecha de modificación.
    pub fn manifiesto(&self) -> Vec<Entrada> {
        self.listar()
            .into_iter()
            .filter_map(|r| {
                let n = self.leer(&r).ok()?;
                Some(Entrada {
                    mtime: self.mtime(&r),
                    sha: n.sha256,
                    ruta: r,
                })
            })
            .collect()
    }

    pub fn leer_con_fecha(&self, rel: &str) -> Result<(String, u64), String> {
        Ok((self.leer(rel)?.contenido, self.mtime(rel)))
    }

    /// Escribe una nota que llega de otro dispositivo conservando su fecha. Antes guarda la versión
    /// local como snapshot y también la que llega: si había una edición a medias, ninguna se pierde.
    pub fn escribir_sincronizado(
        &self,
        rel: &str,
        contenido: &str,
        mtime: u64,
    ) -> Result<(), String> {
        if let Ok(previa) = self.leer(rel) {
            if previa.contenido == contenido {
                return Ok(());
            }
            if !previa.contenido.trim().is_empty() {
                self.snapshot(rel, &previa.contenido)?;
            }
        }
        self.escribir(rel, contenido)?;
        if !contenido.trim().is_empty() {
            self.snapshot(rel, contenido)?;
        }
        let fecha = UNIX_EPOCH + Duration::from_millis(mtime);
        fs::File::options()
            .write(true)
            .open(self.ruta(rel)?)
            .and_then(|f| f.set_modified(fecha))
            .map_err(|e| e.to_string())
    }

    #[cfg(test)]
    pub fn de_prueba(nombre: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("syncromind-test-{nombre}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Boveda::abrir(dir, &[7u8; 32])
    }

    pub fn crear(&self, rel: &str) -> Result<String, String> {
        self.crear_con(rel, "")
    }

    pub fn crear_con(&self, rel: &str, contenido: &str) -> Result<String, String> {
        if self.ruta(rel)?.exists() {
            return Err(format!("Ya existe una nota «{rel}»."));
        }
        self.escribir(rel, contenido)
    }

    // ---------- Eliminar (para siempre) y registro de borrados para la sincronización ----------

    /// Rutas borradas con la hora del borrado (ms): así otro dispositivo no las devuelve al sincronizar.
    pub fn borradas(&self) -> Vec<(String, u64)> {
        self.leer_datos("borradas")
            .ok()
            .flatten()
            .and_then(|d| serde_json::from_slice(&d).ok())
            .unwrap_or_default()
    }

    /// Une borrados (el más reciente por ruta) y los guarda; se conservan los últimos 2.000.
    pub fn registrar_borradas(&self, nuevas: &[(String, u64)]) -> Result<(), String> {
        let mut todas = self.borradas();
        for (r, t) in nuevas {
            match todas.iter_mut().find(|(x, _)| x == r) {
                Some((_, v)) => *v = (*v).max(*t),
                None => todas.push((r.clone(), *t)),
            }
        }
        todas.sort_by_key(|(_, t)| std::cmp::Reverse(*t));
        todas.truncate(2000);
        self.guardar_datos(
            "borradas",
            &serde_json::to_vec(&todas).map_err(|e| e.to_string())?,
        )
    }

    /// Borra la nota y sus versiones anteriores, sin papelera. `registrar` = anotarlo para sincronizar.
    fn borrar_archivos(&self, rel: &str) -> Result<(), String> {
        fs::remove_file(self.ruta(rel)?)
            .map_err(|e| format!("No se pudo eliminar «{rel}»: {e}"))?;
        let _ = fs::remove_dir_all(self.dir_historial(rel)?);
        Ok(())
    }

    pub fn eliminar(&self, rel: &str) -> Result<(), String> {
        self.borrar_archivos(rel)?;
        self.registrar_borradas(&[(rel.to_string(), ahora_ms())])
    }

    /// Elimina todas las notas dentro de `carpeta/` (y sus subcarpetas). Devuelve cuántas.
    pub fn eliminar_carpeta(&self, carpeta: &str) -> Result<usize, String> {
        validar(carpeta)?;
        let prefijo = format!("{carpeta}/");
        let rutas: Vec<String> = self
            .listar()
            .into_iter()
            .filter(|r| r.starts_with(&prefijo))
            .collect();
        let ahora = ahora_ms();
        for r in &rutas {
            self.borrar_archivos(r)?;
        }
        self.registrar_borradas(&rutas.iter().map(|r| (r.clone(), ahora)).collect::<Vec<_>>())?;
        let _ = fs::remove_dir_all(self.dir.join(carpeta)); // carpetas vacías que queden
        Ok(rutas.len())
    }

    /// Aplica borrados que llegan de otro dispositivo: solo si aquí la nota no se editó después.
    pub fn aplicar_borradas(&self, lista: &[(String, u64)]) -> Result<Vec<String>, String> {
        let mut aplicadas = Vec::new();
        for (r, t) in lista {
            validar(r)?;
            if self.ruta(r)?.exists() && self.mtime(r) <= *t {
                self.borrar_archivos(r)?;
                aplicadas.push(r.clone());
            }
        }
        self.registrar_borradas(lista)?;
        Ok(aplicadas)
    }

    /// Todas las notas legibles con su texto y antigüedad en días.
    fn todas(&self) -> Vec<(String, String, Option<u64>)> {
        let ahora = SystemTime::now();
        self.listar()
            .into_iter()
            .filter_map(|r| {
                let texto = self.leer(&r).ok()?.contenido;
                let edad = self
                    .ruta(&r)
                    .ok()
                    .and_then(|p| fs::metadata(p).ok()?.modified().ok())
                    .and_then(|m| ahora.duration_since(m).ok())
                    .map(|d| d.as_secs() / 86_400);
                Some((r, texto, edad))
            })
            .collect()
    }

    /// Enlaces salientes (resueltos o no), entrantes y menciones sin enlazar de `rel`.
    pub fn conexiones(&self, rel: &str) -> Result<Conexiones, String> {
        let texto = self.leer(rel)?.contenido;
        let rutas = self.listar();
        let nombre = indice::nombre(rel);
        let salientes = indice::enlaces_salientes(&texto)
            .into_iter()
            .map(|d| Enlace {
                ruta: indice::resolver(&d, &rutas).cloned(),
                destino: d,
            })
            .collect();
        let (mut entrantes, mut menciones) = (Vec::new(), Vec::new());
        for (r, t, _) in self.todas().into_iter().filter(|(r, ..)| r != rel) {
            let enlaza = indice::enlaces_salientes(&t)
                .iter()
                .any(|d| indice::resolver(d, &rutas).is_some_and(|x| x == rel));
            if enlaza {
                entrantes.push(r);
            } else if indice::menciona(&t, nombre) {
                menciones.push(r);
            }
        }
        Ok(Conexiones {
            salientes,
            entrantes,
            menciones,
        })
    }

    /// Etiquetas de toda la Bóveda con cuántas notas las usan, de más a menos usadas.
    pub fn etiquetas(&self) -> Vec<(String, usize)> {
        let mut cuenta: Vec<(String, usize)> = Vec::new();
        for (_, t, _) in self.todas() {
            for e in indice::etiquetas(&t) {
                match cuenta.iter_mut().find(|(x, _)| *x == e) {
                    Some((_, n)) => *n += 1,
                    None => cuenta.push((e, 1)),
                }
            }
        }
        cuenta.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        cuenta
    }

    pub fn buscar(&self, consulta: &str) -> Vec<String> {
        let c = indice::Consulta::parsear(consulta);
        self.todas()
            .into_iter()
            .filter(|(r, t, e)| c.coincide(r, t, *e))
            .map(|(r, ..)| r)
            .collect()
    }

    // ---------- Snapshots en .history/<ruta>/<ms>.md.enc (cifrados, AAD = su ruta) ----------

    fn dir_historial(&self, rel: &str) -> Result<PathBuf, String> {
        validar(rel)?;
        Ok(self.dir.join(HISTORIAL).join(rel))
    }

    /// Cambio significativo: pasaron 5 min desde el último snapshot o el tamaño varió un 25 % o más.
    fn merece_snapshot(&self, rel: &str, anterior: &str, nuevo: &str) -> bool {
        if anterior.trim().is_empty() || anterior == nuevo {
            return false;
        }
        let (a, n) = (anterior.len() as f64, nuevo.len() as f64);
        let ultimo = self.historial(rel).first().map(|v| v.id);
        let viejo = ultimo.is_none_or(|ms| {
            ahora_ms().saturating_sub(ms) >= INTERVALO_SNAPSHOT.as_millis() as u64
        });
        viejo || (a - n).abs() / a >= 0.25
    }

    fn snapshot(&self, rel: &str, contenido: &str) -> Result<(), String> {
        let dir = self.dir_historial(rel)?;
        let mut id = ahora_ms();
        while dir.join(format!("{id}{EXT}")).exists() {
            id += 1;
        }
        let aad = format!("{HISTORIAL}/{rel}/{id}");
        let datos = self.sellar(&aad, contenido.as_bytes())?;
        escribir_atomico(&dir.join(format!("{id}{EXT}")), &datos).map_err(|e| e.to_string())?;
        for v in self.historial(rel).into_iter().skip(MAX_SNAPSHOTS) {
            let _ = fs::remove_file(dir.join(format!("{}{EXT}", v.id)));
        }
        Ok(())
    }

    /// Versiones anteriores de `rel`, de la más nueva a la más vieja.
    pub fn historial(&self, rel: &str) -> Vec<Version> {
        let Ok(dir) = self.dir_historial(rel) else {
            return vec![];
        };
        let mut v: Vec<Version> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let id = e.file_name().to_str()?.strip_suffix(EXT)?.parse().ok()?;
                Some(Version {
                    id,
                    bytes: e.metadata().ok()?.len(),
                })
            })
            .collect();
        v.sort_by_key(|x| std::cmp::Reverse(x.id));
        v
    }

    pub fn leer_version(&self, rel: &str, id: u64) -> Result<String, String> {
        let datos = fs::read(self.dir_historial(rel)?.join(format!("{id}{EXT}")))
            .map_err(|_| "Esa versión ya no existe.".to_string())?;
        let plano = self
            .desellar(&format!("{HISTORIAL}/{rel}/{id}"), &datos)
            .ok_or("La versión no supera la verificación de integridad.")?;
        String::from_utf8(plano).map_err(|_| "La versión no es texto UTF-8.".into())
    }

    /// Restaura una versión; antes guarda la actual como snapshot para poder deshacer.
    pub fn restaurar(&self, rel: &str, id: u64) -> Result<String, String> {
        let version = self.leer_version(rel, id)?;
        if let Ok(actual) = self.leer(rel)
            && !actual.contenido.trim().is_empty()
            && actual.contenido != version
        {
            self.snapshot(rel, &actual.contenido)?;
        }
        self.escribir(rel, &version)
    }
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
    fn conexiones_etiquetas_y_busqueda() {
        let b = boveda("conexiones");
        b.guardar(
            "Rust/Ownership",
            "# Ownership #rust\nVer [[Prestamos]] y [[Nada]].",
        )
        .unwrap();
        b.guardar("Rust/Prestamos", "&T").unwrap();
        b.guardar("Diario/Hoy", "Repasé [[ownership|el dueño]] #rust #diario")
            .unwrap();
        b.guardar("Indice", "Ver [[Rust/Ownership#reglas]]")
            .unwrap();
        b.guardar("Suelta", "Hablé de ownership sin enlace.")
            .unwrap();
        let c = b.conexiones("Rust/Ownership").unwrap();
        assert_eq!(c.entrantes, vec!["Diario/Hoy", "Indice"]);
        assert_eq!(c.menciones, vec!["Suelta"]);
        let s: Vec<_> = c
            .salientes
            .iter()
            .map(|e| (e.destino.as_str(), e.ruta.as_deref()))
            .collect();
        assert_eq!(
            s,
            vec![("Prestamos", Some("Rust/Prestamos")), ("Nada", None)]
        );
        assert_eq!(b.etiquetas()[0], ("rust".to_string(), 2));
        assert_eq!(b.buscar("#rust #diario"), vec!["Diario/Hoy"]);
        assert_eq!(b.buscar("\"sin enlace\" dias:1"), vec!["Suelta"]);
    }

    #[test]
    fn snapshots_y_restaurar() {
        let b = boveda("historial");
        b.guardar("n", "").unwrap();
        b.guardar("n", "versión uno").unwrap(); // venía vacía: sin snapshot
        assert!(b.historial("n").is_empty());
        b.guardar("n", "versión uno con mucho más texto añadido")
            .unwrap(); // +25 %: snapshot
        assert_eq!(b.historial("n").len(), 1);
        b.guardar("n", "versión uno con mucho más texto añadido!")
            .unwrap(); // cambio pequeño y reciente
        assert_eq!(b.historial("n").len(), 1);
        assert!(
            b.listar().iter().all(|r| !r.contains(".history")),
            "los snapshots no son notas"
        );
        let id = b.historial("n")[0].id;
        assert_eq!(b.leer_version("n", id).unwrap(), "versión uno");
        b.restaurar("n", id).unwrap();
        assert_eq!(b.leer("n").unwrap().contenido, "versión uno");
        assert_eq!(
            b.historial("n").len(),
            2,
            "la versión reemplazada queda guardada"
        );
        let p = b.dir.join(".history/n").join(format!("{id}.md.enc"));
        fs::write(&p, b"alterado-alterado-alterado").unwrap();
        assert!(b.leer_version("n", id).is_err());
    }

    #[test]
    fn eliminar_para_siempre_y_registrar() {
        let b = boveda("eliminar");
        b.guardar("Diario/Lunes", "uno").unwrap();
        b.guardar(
            "Diario/Lunes",
            "uno con mucho más texto para forzar versión",
        )
        .unwrap();
        b.guardar("Diario/Sub/Martes", "dos").unwrap();
        b.guardar("Otra", "tres").unwrap();
        assert!(!b.historial("Diario/Lunes").is_empty());
        b.eliminar("Otra").unwrap();
        assert!(b.leer("Otra").is_err());
        assert_eq!(b.eliminar_carpeta("Diario").unwrap(), 2);
        assert!(b.listar().is_empty());
        assert!(
            b.historial("Diario/Lunes").is_empty(),
            "las versiones también se van"
        );
        let borradas: Vec<String> = b.borradas().into_iter().map(|(r, _)| r).collect();
        assert!(
            borradas.contains(&"Otra".into()) && borradas.contains(&"Diario/Sub/Martes".into())
        );
        assert!(b.eliminar("Nada").is_err());
        assert!(b.eliminar_carpeta("../x").is_err());
    }

    #[test]
    fn borrado_remoto_no_pisa_una_edicion_posterior() {
        let b = boveda("borrado-remoto");
        b.guardar("vieja", "x").unwrap();
        b.guardar("nueva", "y").unwrap();
        let antes = b.mtime("nueva") - 1; // borrado anterior a la última edición de «nueva»
        let despues = b.mtime("vieja") + 1;
        let aplicadas = b
            .aplicar_borradas(&[("vieja".into(), despues), ("nueva".into(), antes)])
            .unwrap();
        assert_eq!(aplicadas, vec!["vieja"]);
        assert!(
            b.leer("nueva").is_ok(),
            "editada después del borrado: se queda"
        );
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
            "",
            "../fuera",
            "a/../b",
            "/abs",
            "C:\\x",
            "a//b",
            "a/",
            " a",
            "con",
            "CON.txt",
            "a\\b",
            ".history/x",
            "nota.",
            "a/./b",
            "x[[y]]",
            "x#y",
            "x|y",
            "x?",
            "x*",
            "<x>",
            "x\ty",
        ] {
            assert!(validar(r).is_err(), "debería rechazar «{r}»");
        }
        for r in [
            "nota",
            "Gimnasio/Semana 1",
            "año_2026/día-3",
            "nota.md",
            "Clase 2.0, intro (parte 1)",
            "¡Hola! Ideas & planes",
            "C++ y Rust",
        ] {
            assert!(validar(r).is_ok(), "debería aceptar «{r}»");
        }
    }
}
