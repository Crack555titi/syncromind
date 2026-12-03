mod boveda;
mod estudio;
mod gimnasio;
mod ia;
mod secreto;

use boveda::{Boveda, Nota};
use estudio::{Estudio, Verificacion, Vista};
use gimnasio::{Bitacora, Gimnasio};
use ia::Ia;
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
fn enlaces_entrantes(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
) -> Result<Vec<String>, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    boveda::validar(&ruta)?;
    Ok(b.enlaces_entrantes(&ruta))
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

/// Al bloquearse, intenta convertir la cuenta aritmética en una pregunta de repaso sobre la nota estudiada.
/// Si no hay nota o la IA no responde, se queda la cuenta: el bloqueo nunca depende de la IA.
#[tauri::command]
async fn preparar_reto_ia(
    b: State<'_, Boveda>,
    e: State<'_, Estudio>,
    ia: State<'_, Ia>,
) -> Result<Vista, String> {
    let Some((id, nota)) = e.reto_pendiente_ia() else {
        return Ok(e.ver());
    };
    if let Ok(n) = b.leer(&nota) {
        let (s, u) = ia::prompt_reto(n.contenido());
        if let Some((p, r)) = ia
            .completar(&b, &s, &u, true)
            .await
            .ok()
            .and_then(|t| ia::parse_reto(&t))
        {
            e.mejorar(id, p, r);
        }
    }
    Ok(e.ver())
}

/// Verifica el reto (código exacto o respuesta juzgada por la IA); si es correcto levanta el bloqueo
/// y registra la sesión en `Sesiones/`. `etiqueta` es la fecha local de la interfaz; la valida la Bóveda.
#[tauri::command]
async fn resolver_reto(
    b: State<'_, Boveda>,
    e: State<'_, Estudio>,
    ia: State<'_, Ia>,
    codigo: String,
    etiqueta: String,
) -> Result<String, String> {
    let id = match e.verificacion()? {
        Verificacion::Codigo { id, codigo: c } if c == codigo.trim() => id,
        Verificacion::Codigo { .. } => return Err("Código incorrecto.".into()),
        Verificacion::Ia {
            id,
            pregunta,
            esperada,
        } => {
            let (s, u) = ia::prompt_juicio(&pregunta, &esperada, &codigo);
            match ia
                .completar(&b, &s, &u, true)
                .await
                .ok()
                .and_then(|t| ia::parse_juicio(&t))
            {
                Some(true) => id,
                Some(false) => {
                    return Err("Respuesta incorrecta. Repasa la nota e inténtalo de nuevo.".into());
                }
                None => {
                    e.degradar(id);
                    return Err("La IA no responde: resuelve la cuenta para desbloquear.".into());
                }
            }
        }
    };
    let sesion = e.cerrar(id)?;
    let ruta = format!("Sesiones/Estudio {etiqueta}");
    b.guardar(&ruta, &sesion.registro())?;
    Ok(ruta)
}

/// Asistente de la Bóveda: resumir, explicar, generar preguntas o responder sobre la nota abierta.
#[tauri::command]
async fn ia_nota(
    b: State<'_, Boveda>,
    e: State<'_, Estudio>,
    ia: State<'_, Ia>,
    ruta: String,
    accion: String,
    pregunta: Option<String>,
) -> Result<String, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    let nota = b.leer(&ruta)?;
    let (s, u) = ia::prompt_nota(&accion, nota.contenido(), pregunta.as_deref())?;
    ia.completar(&b, &s, &u, false).await
}

/// Coach personal: consejo de entrenamiento a partir de la bitácora del Gimnasio.
#[tauri::command]
async fn ia_coach(
    b: State<'_, Boveda>,
    g: State<'_, Gimnasio>,
    ia: State<'_, Ia>,
    pregunta: Option<String>,
) -> Result<String, String> {
    let bitacora = g.resumen(&b)?;
    let (s, u) = ia::prompt_coach(&bitacora, pregunta.as_deref());
    ia.completar(&b, &s, &u, false).await
}

#[tauri::command]
async fn ia_estado(b: State<'_, Boveda>, ia: State<'_, Ia>) -> Result<ia::Estado, String> {
    ia.estado(&b).await
}

#[tauri::command]
fn ia_configurar(b: State<Boveda>, ia: State<Ia>, config: ia::Config) -> Result<(), String> {
    ia.configurar(&b, config)
}

/// La clave se escribe en el llavero del sistema y nunca vuelve a la interfaz.
#[tauri::command]
fn ia_guardar_clave(clave: String) -> Result<(), String> {
    Ia::guardar_clave(&clave)
}

#[tauri::command]
fn ia_borrar_clave() -> Result<(), String> {
    Ia::borrar_clave()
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
        .manage(Ia::default())
        .setup(|app| {
            let datos = app.path().app_data_dir()?;
            secreto::iniciar(datos.clone());
            let dir = datos.join("boveda");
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
            enlaces_entrantes,
            estado_estudio,
            iniciar_estudio,
            cancelar_estudio,
            preparar_reto_ia,
            resolver_reto,
            gimnasio_listar,
            gimnasio_crear,
            gimnasio_objetivo,
            gimnasio_registrar,
            ia_nota,
            ia_coach,
            ia_estado,
            ia_configurar,
            ia_guardar_clave,
            ia_borrar_clave
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar SyncroMind");
}
