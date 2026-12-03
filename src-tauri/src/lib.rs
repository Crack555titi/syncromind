mod boveda;
mod estudio;
mod gimnasio;

use boveda::{Boveda, Nota};
use estudio::{Estudio, Vista};
use gimnasio::{Bitacora, Gimnasio};
use tauri::{Manager, State};

const BLOQUEADA: &str = "Bóveda bloqueada: resuelve el micro-reto en Estudio.";

#[tauri::command]
fn listar_notas(b: State<Boveda>) -> Vec<String> {
    b.listar()
}

#[tauri::command]
fn leer_nota(b: State<Boveda>, e: State<Estudio>, ruta: String) -> Result<Nota, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    b.leer(&ruta)
}

#[tauri::command]
fn guardar_nota(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
    contenido: String,
) -> Result<String, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    b.guardar(&ruta, &contenido)
}

#[tauri::command]
fn crear_nota(b: State<Boveda>, e: State<Estudio>, ruta: String) -> Result<String, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    b.crear(&ruta)
}

#[tauri::command]
fn estado_estudio(e: State<Estudio>) -> Vista {
    e.ver()
}

#[tauri::command]
fn iniciar_estudio(e: State<Estudio>, nota: Option<String>, minutos: u64) -> Result<Vista, String> {
    e.iniciar(nota, minutos)
}

#[tauri::command]
fn cancelar_estudio(e: State<Estudio>) -> Result<Vista, String> {
    e.cancelar()
}

/// Verifica el código; si es correcto levanta el bloqueo y registra la sesión en `Sesiones/`.
/// `etiqueta` es la fecha local que envía la interfaz; la valida la Bóveda como cualquier ruta.
#[tauri::command]
fn resolver_reto(
    b: State<Boveda>,
    e: State<Estudio>,
    codigo: String,
    etiqueta: String,
) -> Result<String, String> {
    let sesion = e.resolver(&codigo)?;
    let ruta = format!("Sesiones/Estudio {etiqueta}");
    b.guardar(&ruta, &sesion.registro())?;
    Ok(ruta)
}

#[tauri::command]
fn gimnasio_listar(b: State<Boveda>, g: State<Gimnasio>) -> Result<Bitacora, String> {
    g.listar(&b)
}

#[tauri::command]
fn gimnasio_crear(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
    enfoque: String,
    objetivo: f64,
) -> Result<Bitacora, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    g.crear(&b, &nombre, &enfoque, objetivo)
}

#[tauri::command]
fn gimnasio_objetivo(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
    objetivo: f64,
) -> Result<Bitacora, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    g.fijar_objetivo(&b, &nombre, objetivo)
}

/// `fecha` (AAAA-MM-DD) es la fecha local de la interfaz; Rust valida su formato.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn gimnasio_registrar(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
    series: u32,
    reps: u32,
    peso: f64,
    fecha: String,
) -> Result<Bitacora, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    g.registrar(&b, &nombre, series, reps, peso, &fecha)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Estudio::default())
        .manage(Gimnasio::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?.join("boveda");
            std::fs::create_dir_all(&dir)?;
            let clave = boveda::clave_del_llavero(&dir)?;
            app.manage(Boveda::abrir(dir, &clave));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            listar_notas,
            leer_nota,
            guardar_nota,
            crear_nota,
            estado_estudio,
            iniciar_estudio,
            cancelar_estudio,
            resolver_reto,
            gimnasio_listar,
            gimnasio_crear,
            gimnasio_objetivo,
            gimnasio_registrar
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar SyncroMind");
}
