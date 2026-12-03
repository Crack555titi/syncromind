//! Secretos (clave AES de la Bóveda y clave de Gemini) en el almacén seguro del sistema:
//! llavero de Windows/macOS/Linux e iOS (Keychain). Android no tiene soporte en `keyring`,
//! así que allí se guardan en el almacenamiento privado de la app (aislado por el sandbox de Android).

use std::path::PathBuf;
use std::sync::OnceLock;

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Carpeta privada de la app; solo se usa en Android.
pub fn iniciar(dir: PathBuf) {
    let _ = DIR.set(dir);
}

#[cfg(not(target_os = "android"))]
fn entrada(nombre: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("SyncroMind", nombre).map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
fn archivo(nombre: &str) -> Result<PathBuf, String> {
    // shortcut: archivo en el sandbox privado de la app; pasar a Android Keystore si se distribuye en tiendas.
    DIR.get()
        .map(|d| d.join(format!("{nombre}.secreto")))
        .ok_or_else(|| "Almacén de secretos sin iniciar.".to_string())
}

/// Ok(None) si no existe.
pub fn leer(nombre: &str) -> Result<Option<Vec<u8>>, String> {
    #[cfg(not(target_os = "android"))]
    return match entrada(nombre)?.get_secret() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("No se pudo leer el llavero del sistema: {e}")),
    };
    #[cfg(target_os = "android")]
    match std::fs::read(archivo(nombre)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn guardar(nombre: &str, valor: &[u8]) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    return entrada(nombre)?
        .set_secret(valor)
        .map_err(|e| e.to_string());
    #[cfg(target_os = "android")]
    std::fs::write(archivo(nombre)?, valor).map_err(|e| e.to_string())
}

pub fn borrar(nombre: &str) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    return match entrada(nombre)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    };
    #[cfg(target_os = "android")]
    match std::fs::remove_file(archivo(nombre)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
