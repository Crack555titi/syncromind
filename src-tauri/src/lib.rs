mod boveda;
mod calendario;
mod estudio;
mod gimnasio;
mod ia;
mod indice;
pub mod mcp;
mod metas;
mod plantillas;
mod secreto;
mod sincro;

use boveda::{Boveda, Conexiones, Nota, Version};
use estudio::{Estudio, Verificacion, Vista};
use gimnasio::{Bitacora, Gimnasio, Serie};
use ia::Ia;
use tauri::{Manager, State};

/// Carpeta de datos de la app (para la marca de bloqueo que lee el servidor MCP).
struct Datos(std::path::PathBuf);

const BLOQUEADA: &str = "Bóveda bloqueada: resuelve el micro-reto en Estudio.";

/// Durante el bloqueo del Pomodoro no se lee ni se escribe la Bóveda.
fn libre(e: &Estudio) -> Result<(), String> {
    if e.bloqueado() {
        Err(BLOQUEADA.into())
    } else {
        Ok(())
    }
}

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

/// Crea una nota vacía o, con `plantilla`, desde `_plantillas/<plantilla>` (`fecha` = fecha local AAAA-MM-DD).
#[tauri::command]
fn crear_nota(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
    plantilla: Option<String>,
    fecha: Option<String>,
) -> Result<String, String> {
    libre(&e)?;
    match plantilla {
        Some(p) => {
            let titulo = indice::nombre(&ruta).to_string();
            let texto = plantillas::instanciar(&b, &p, &titulo, fecha.as_deref().unwrap_or(""))?;
            b.crear_con(&ruta, &texto)
        }
        None => b.crear(&ruta),
    }
}

/// Elimina una nota para siempre (y sus versiones). Se propaga a los dispositivos vinculados.
#[tauri::command]
fn eliminar_nota(b: State<Boveda>, e: State<Estudio>, ruta: String) -> Result<(), String> {
    libre(&e)?;
    b.eliminar(&ruta)
}

/// Elimina una carpeta con todas sus notas, para siempre. Devuelve cuántas notas se borraron.
#[tauri::command]
fn eliminar_carpeta(b: State<Boveda>, e: State<Estudio>, carpeta: String) -> Result<usize, String> {
    libre(&e)?;
    b.eliminar_carpeta(&carpeta)
}

#[tauri::command]
fn listar_plantillas(b: State<Boveda>, e: State<Estudio>) -> Result<Vec<String>, String> {
    libre(&e)?;
    plantillas::listar(&b)
}

#[tauri::command]
fn conexiones(b: State<Boveda>, e: State<Estudio>, ruta: String) -> Result<Conexiones, String> {
    libre(&e)?;
    b.conexiones(&ruta)
}

#[tauri::command]
fn etiquetas(b: State<Boveda>, e: State<Estudio>) -> Result<Vec<(String, usize)>, String> {
    libre(&e)?;
    Ok(b.etiquetas())
}

/// Búsqueda avanzada: `#tag`, `"frase exacta"`, `dias:N` y palabras.
#[tauri::command]
fn buscar_notas(
    b: State<Boveda>,
    e: State<Estudio>,
    consulta: String,
) -> Result<Vec<String>, String> {
    libre(&e)?;
    if consulta.len() > 500 {
        return Err("Consulta demasiado larga.".into());
    }
    Ok(b.buscar(&consulta))
}

#[tauri::command]
fn historial_nota(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
) -> Result<Vec<Version>, String> {
    libre(&e)?;
    boveda::validar(&ruta)?;
    Ok(b.historial(&ruta))
}

#[tauri::command]
fn leer_version(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
    id: u64,
) -> Result<String, String> {
    libre(&e)?;
    b.leer_version(&ruta, id)
}

#[tauri::command]
fn restaurar_version(
    b: State<Boveda>,
    e: State<Estudio>,
    ruta: String,
    id: u64,
) -> Result<String, String> {
    libre(&e)?;
    b.restaurar(&ruta, id)
}

#[tauri::command]
fn estado_estudio(e: State<Estudio>) -> Vista {
    e.ver()
}

#[tauri::command]
fn iniciar_estudio(
    e: State<Estudio>,
    d: State<Datos>,
    nota: Option<String>,
    minutos: u64,
) -> Result<Vista, String> {
    let v = e.iniciar(nota, minutos)?;
    let fin = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |t| t.as_millis() as u64)
        + minutos * 60_000;
    mcp::marcar_bloqueo(&d.0, fin); // las IAs externas tampoco leen la Bóveda durante el bloqueo
    Ok(v)
}

#[tauri::command]
fn cancelar_estudio(e: State<Estudio>, d: State<Datos>) -> Result<Vista, String> {
    let v = e.cancelar()?;
    mcp::quitar_bloqueo(&d.0);
    Ok(v)
}

// ---------- Sincronización por WiFi ----------

#[derive(serde::Serialize)]
struct EstadoSincro {
    /// Esta PC recibe (solo escritorio).
    servidor: bool,
    escuchando: bool,
    direccion: Option<String>,
    /// Código de 6 dígitos vigente y segundos que le quedan (solo con «Vincular un dispositivo» abierto).
    codigo: Option<String>,
    segundos: u64,
    par: Option<String>,
    ultima: Option<u64>,
    error: Option<String>,
    movil: bool,
}

#[tauri::command]
fn sincro_estado(
    b: State<Boveda>,
    #[allow(unused)] app: tauri::AppHandle,
) -> Result<EstadoSincro, String> {
    let c = sincro::leer_config(&b);
    #[cfg(desktop)]
    let (escuchando, vinculo) = (
        app.state::<sincro::servidor::Servidor>().activo(),
        app.state::<sincro::Vinculo>()
            .codigo()
            .filter(|_| c.servidor),
    );
    #[cfg(not(desktop))]
    let (escuchando, vinculo): (bool, Option<(String, u64)>) = (false, None);
    let (codigo, segundos) = vinculo.map_or((None, 0), |(c, s)| (Some(c), s));
    Ok(EstadoSincro {
        servidor: c.servidor,
        escuchando,
        direccion: sincro::ip_local().map(|ip| format!("{ip}:{}", sincro::puerto())),
        codigo,
        segundos,
        par: c.par,
        ultima: c.ultima,
        error: c.error,
        movil: cfg!(any(target_os = "android", target_os = "ios")),
    })
}

/// Activa o apaga la recepción en esta PC (crea el código de vínculo la primera vez).
#[cfg(desktop)]
#[tauri::command]
fn sincro_servidor(
    b: State<Boveda>,
    srv: State<sincro::servidor::Servidor>,
    app: tauri::AppHandle,
    activar: bool,
) -> Result<(), String> {
    let mut c = sincro::leer_config(&b);
    if activar {
        if secreto::leer(sincro::SECRETO_SERVIDOR)?.is_none() {
            secreto::guardar(sincro::SECRETO_SERVIDOR, &sincro::nuevo_secreto())?;
        }
        srv.arrancar(app)?;
    } else {
        srv.detener();
    }
    c.servidor = activar;
    sincro::guardar_config(&b, &c)
}

/// Abre el vínculo durante 2 minutos: la PC muestra un código de 6 dígitos que cambia cada 30 s.
#[cfg(desktop)]
#[tauri::command]
fn sincro_abrir_vinculo(v: State<sincro::Vinculo>) {
    v.abrir();
}

/// Desvincula todos los dispositivos: cambia el secreto de sincronización de esta PC.
#[tauri::command]
fn sincro_nuevo_codigo() -> Result<(), String> {
    secreto::guardar(sincro::SECRETO_SERVIDOR, &sincro::nuevo_secreto())
}

async fn sincro_correr(b: &Boveda, g: &Gimnasio, ia: &Ia) -> Result<sincro::Resumen, String> {
    let mut c = sincro::leer_config(b);
    let par = c
        .par
        .clone()
        .ok_or("Este dispositivo no está vinculado con ninguna PC.")?;
    let secreto = secreto::leer(sincro::SECRETO_CLIENTE)?
        .ok_or("Falta el código de vínculo: vuelve a vincular.")?;
    let url = format!("http://{par}/sincro");
    let http = ia.http();
    let resultado = sincro::sincronizar(b, g, &secreto, |cuerpo| {
        let peticion = http.post(&url).timeout(std::time::Duration::from_secs(20)).body(cuerpo).send();
        let par = par.clone();
        async move {
            let r = peticion.await.map_err(|_| format!("No se encontró la PC en {par}. ¿Está encendida, con SyncroMind abierto y en la misma WiFi?"))?;
            if r.status() == 403 {
                return Err("La PC rechazó el código de vínculo. Vuelve a vincular con el código actual.".into());
            }
            r.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())
        }
    })
    .await;
    c.error = resultado.as_ref().err().cloned();
    if resultado.is_ok() {
        c.ultima = Some(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as u64),
        );
    }
    sincro::guardar_config(b, &c)?;
    resultado
}

/// Vincula este dispositivo con una PC y sincroniza por primera vez.
#[tauri::command]
async fn sincro_vincular(
    b: State<'_, Boveda>,
    g: State<'_, Gimnasio>,
    ia: State<'_, Ia>,
    direccion: String,
    codigo: String,
) -> Result<sincro::Resumen, String> {
    let direccion = sincro::validar_direccion(&direccion)?;
    let url = format!("http://{direccion}/vincular");
    let http = ia.http();
    let secreto = sincro::vincular(&codigo, |cuerpo| async move {
        let r = http
            .post(&url)
            .timeout(std::time::Duration::from_secs(20))
            .body(cuerpo)
            .send()
            .await
            .map_err(|_| "No se encontró la PC. ¿Está encendida, con SyncroMind abierto y en la misma WiFi?".to_string())?;
        if r.status() == 403 {
            return Err("La PC no acepta vínculos ahora: pulsa «VINCULAR UN DISPOSITIVO» en la PC (o espera el próximo código).".into());
        }
        r.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())
    })
    .await?;
    secreto::guardar(sincro::SECRETO_CLIENTE, &secreto)?;
    let mut c = sincro::leer_config(&b);
    c.par = Some(direccion);
    sincro::guardar_config(&b, &c)?;
    sincro_correr(&b, &g, &ia).await
}

#[tauri::command]
async fn sincro_ahora(
    b: State<'_, Boveda>,
    g: State<'_, Gimnasio>,
    ia: State<'_, Ia>,
) -> Result<sincro::Resumen, String> {
    sincro_correr(&b, &g, &ia).await
}

#[tauri::command]
fn sincro_desvincular(b: State<Boveda>) -> Result<(), String> {
    secreto::borrar(sincro::SECRETO_CLIENTE)?;
    let mut c = sincro::leer_config(&b);
    c.par = None;
    c.ultima = None;
    c.error = None;
    sincro::guardar_config(&b, &c)
}

/// Ruta de este ejecutable, para la configuración del cliente MCP (`<ruta> --mcp`).
#[tauri::command]
fn mcp_comando() -> Result<String, String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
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
    d: State<'_, Datos>,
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
    mcp::quitar_bloqueo(&d.0);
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
    seleccion: Option<String>,
) -> Result<String, String> {
    if e.bloqueado() {
        return Err(BLOQUEADA.into());
    }
    let nota = b.leer(&ruta)?;
    let (s, u) = ia::prompt_nota(
        &accion,
        nota.contenido(),
        pregunta.as_deref(),
        seleccion.as_deref(),
    )?;
    let t = ia.completar(&b, &s, &u, false).await?;
    Ok(if accion == "formato" {
        ia::sin_valla(&t)
    } else {
        t
    })
}

/// Primeros `n` caracteres de una nota (para dar contexto a la IA).
fn extracto(b: &Boveda, ruta: &str, n: usize) -> Option<String> {
    Some(b.leer(ruta).ok()?.contenido().chars().take(n).collect())
}

/// Chat de la sección IA y de la burbuja: conoce lo que estás estudiando, tus notas recientes y tu calendario.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // cada argumento es parte de la llamada IPC
async fn ia_chat(
    b: State<'_, Boveda>,
    e: State<'_, Estudio>,
    ia: State<'_, Ia>,
    m: State<'_, metas::Metas>,
    mensajes: Vec<ia::Mensaje>,
    nota: Option<String>,
    desde: String,
    hasta: String,
) -> Result<String, String> {
    libre(&e)?;
    let mut ctx = Vec::new();
    let vista = e.ver();
    let estudiando = vista.activo.then_some(vista.nota).flatten();
    if let Some(r) = &estudiando
        && let Some(t) = extracto(&b, r, 3000)
    {
        ctx.push(format!(
            "Está estudiando ahora (Pomodoro en curso) la nota «{r}»:\n{t}"
        ));
    }
    if let Some(r) = nota.filter(|r| Some(r) != estudiando.as_ref())
        && let Some(t) = extracto(&b, &r, 3000)
    {
        ctx.push(format!("Tiene abierta en pantalla la nota «{r}»:\n{t}"));
    }
    let mut recientes: Vec<(u64, String)> = b
        .listar()
        .into_iter()
        .filter(|r| !r.starts_with("_plantillas/"))
        .map(|r| (b.mtime(&r), r))
        .collect();
    recientes.sort_by_key(|x| std::cmp::Reverse(x.0));
    if !recientes.is_empty() {
        let nombres: Vec<&str> = recientes.iter().take(10).map(|(_, r)| r.as_str()).collect();
        ctx.push(format!("Notas editadas hace poco: {}", nombres.join(", ")));
    }
    if let Ok(Some(ev)) = calendario::eventos(&b, &ia.http(), &desde, &hasta).await
        && !ev.is_empty()
    {
        let lineas: Vec<String> = ev
            .iter()
            .map(|x| format!("- {} · {}", x.inicio, x.titulo))
            .collect();
        ctx.push(format!(
            "Próximos eventos de su calendario:\n{}",
            lineas.join("\n")
        ));
    }
    if let Ok(v) = m.listar(&b)
        && !v.is_empty()
    {
        ctx.push(format!("Sus metas de estudio:\n{}", metas::resumen(&v)));
    }
    let (s, u) = ia::prompt_chat(&ctx.join("\n\n"), &mensajes)?;
    ia.completar(&b, &s, &u, false).await
}

/// Foto de apuntes o PDF → nota nueva en «Importados/» con el texto transcrito. Devuelve su ruta.
#[tauri::command]
async fn importar_archivo(
    b: State<'_, Boveda>,
    e: State<'_, Estudio>,
    ia: State<'_, Ia>,
    nombre: String,
    mime: String,
    datos: String,
) -> Result<String, String> {
    libre(&e)?;
    let (s, i) = ia::prompt_transcribir();
    let texto = ia::sin_valla(&ia.gemini_archivo(&b, s, i, &mime, &datos).await?);
    let base = nombre_importado(&nombre);
    let existentes = b.listar();
    let ruta = (1..)
        .map(|n| {
            if n == 1 {
                format!("Importados/{base}")
            } else {
                format!("Importados/{base} ({n})")
            }
        })
        .find(|r| !existentes.contains(r))
        .unwrap_or_default();
    b.crear_con(&ruta, &texto)?;
    Ok(ruta)
}

/// «Clase 3 (foto).JPG» → «Clase 3 (foto)»: solo caracteres que la Bóveda acepta en un título.
fn nombre_importado(archivo: &str) -> String {
    let base = archivo.rsplit(['/', '\\']).next().unwrap_or("");
    let base = base.rsplit_once('.').map_or(base, |(b, _)| b);
    let limpio: String = base
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " -_(),".contains(c) {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect();
    let limpio = limpio.trim().to_string();
    if limpio.is_empty() || boveda::validar(&limpio).is_err() {
        "Importado".into()
    } else {
        limpio
    }
}

/// Voz → texto (en el idioma en que hables).
#[tauri::command]
async fn ia_voz(
    b: State<'_, Boveda>,
    ia: State<'_, Ia>,
    mime: String,
    datos: String,
) -> Result<String, String> {
    let (s, i) = ia::prompt_voz();
    ia.gemini_archivo(&b, s, i, &mime, &datos).await
}

/// Pizarra: la IA lee las operaciones escritas a mano, da el resultado y corrige.
#[tauri::command]
async fn ia_pizarra(
    b: State<'_, Boveda>,
    ia: State<'_, Ia>,
    imagen: String,
    pregunta: Option<String>,
) -> Result<String, String> {
    let (s, i) = ia::prompt_pizarra(pregunta.as_deref());
    ia.gemini_archivo(&b, &s, &i, "image/png", &imagen).await
}

#[tauri::command]
fn metas_listar(b: State<Boveda>, m: State<metas::Metas>) -> Result<Vec<metas::Meta>, String> {
    m.listar(&b)
}

#[tauri::command]
fn metas_crear(
    b: State<Boveda>,
    m: State<metas::Metas>,
    nombre: String,
    tipo: metas::Tipo,
    objetivo: f64,
    unidad: String,
    limite: Option<String>,
) -> Result<Vec<metas::Meta>, String> {
    m.crear(&b, &nombre, tipo, objetivo, &unidad, limite)
}

#[tauri::command]
fn metas_sumar(
    b: State<Boveda>,
    m: State<metas::Metas>,
    id: u64,
    fecha: String,
    cantidad: f64,
) -> Result<Vec<metas::Meta>, String> {
    m.sumar(&b, id, &fecha, cantidad)
}

#[tauri::command]
fn metas_cronometro(
    b: State<Boveda>,
    m: State<metas::Metas>,
    id: u64,
    fecha: String,
) -> Result<Vec<metas::Meta>, String> {
    m.cronometro(&b, id, &fecha)
}

#[tauri::command]
fn metas_eliminar(
    b: State<Boveda>,
    m: State<metas::Metas>,
    id: u64,
) -> Result<Vec<metas::Meta>, String> {
    m.eliminar(&b, id)
}

#[tauri::command]
fn calendario_conectado(b: State<Boveda>) -> Result<bool, String> {
    Ok(calendario::url(&b)?.is_some())
}

#[tauri::command]
fn calendario_guardar(b: State<Boveda>, url: String) -> Result<(), String> {
    calendario::guardar(&b, &url)
}

#[tauri::command]
async fn calendario_eventos(
    b: State<'_, Boveda>,
    ia: State<'_, Ia>,
    desde: String,
    hasta: String,
) -> Result<Option<Vec<calendario::Evento>>, String> {
    calendario::eventos(&b, &ia.http(), &desde, &hasta).await
}

#[cfg(test)]
mod pruebas_importar {
    #[test]
    fn nombres_importados() {
        assert_eq!(
            super::nombre_importado("C:\\fotos\\Clase 3 (foto).JPG"),
            "Clase 3 (foto)"
        );
        assert_eq!(super::nombre_importado("../../CON.pdf"), "Importado");
        assert_eq!(
            super::nombre_importado("apuntes#1[final].pdf"),
            "apuntes 1 final"
        );
        assert_eq!(super::nombre_importado(".pdf"), "Importado");
    }
}

/// Coach personal: bitácora de los últimos 14 días, récords y notas con #entrenamiento.
#[tauri::command]
async fn ia_coach(
    b: State<'_, Boveda>,
    g: State<'_, Gimnasio>,
    ia: State<'_, Ia>,
    pregunta: Option<String>,
    hoy: String,
) -> Result<String, String> {
    let mut contexto = g.resumen(&b, &hoy)?;
    let notas: Vec<String> = b
        .buscar("#entrenamiento")
        .into_iter()
        .take(3)
        .filter_map(|r| {
            let t = b
                .leer(&r)
                .ok()?
                .contenido()
                .chars()
                .take(1500)
                .collect::<String>();
            Some(format!("### {r}\n{t}"))
        })
        .collect();
    if !notas.is_empty() {
        contexto.push_str(&format!(
            "\n\nNotas del usuario etiquetadas #entrenamiento:\n{}",
            notas.join("\n\n")
        ));
    }
    let (s, u) = ia::prompt_coach(&contexto, pregunta.as_deref());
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
fn gimnasio_registrar(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
    serie: Serie,
    fecha: String,
) -> Result<Bitacora, String> {
    libre(&e)?;
    g.registrar(&b, &nombre, serie, &fecha)
}

#[tauri::command]
fn gimnasio_guardar_rutina(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
    ejercicios: Vec<String>,
) -> Result<Bitacora, String> {
    libre(&e)?;
    g.guardar_rutina(&b, &nombre, ejercicios)
}

#[tauri::command]
fn gimnasio_borrar_rutina(
    b: State<Boveda>,
    e: State<Estudio>,
    g: State<Gimnasio>,
    nombre: String,
) -> Result<Bitacora, String> {
    libre(&e)?;
    g.borrar_rutina(&b, &nombre)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Actualización automática desde syncromind-releases (firmada); en móvil la gestionan las tiendas.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(sincro::servidor::Servidor::default())
        .manage(sincro::Vinculo::default());
    builder
        .manage(Estudio::default())
        .manage(metas::Metas::default())
        .manage(Gimnasio::default())
        .manage(Ia::default())
        .setup(|app| {
            let datos = app.path().app_data_dir()?;
            secreto::iniciar(datos.clone());
            mcp::quitar_bloqueo(&datos); // el bloqueo vive en memoria: al arrancar no hay ninguno
            app.manage(Datos(datos.clone()));
            let dir = datos.join("boveda");
            std::fs::create_dir_all(&dir)?;
            let clave = boveda::clave_del_llavero(&dir)?;
            app.manage(Boveda::abrir(dir, &clave));
            // Si esta PC recibía sincronizaciones, vuelve a escuchar al arrancar.
            #[cfg(desktop)]
            if sincro::leer_config(&app.state::<Boveda>()).servidor
                && let Err(e) = app
                    .state::<sincro::servidor::Servidor>()
                    .arrancar(app.handle().clone())
            {
                eprintln!("Sincronización: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            listar_notas,
            leer_nota,
            guardar_nota,
            crear_nota,
            listar_plantillas,
            eliminar_nota,
            eliminar_carpeta,
            ia_chat,
            importar_archivo,
            ia_voz,
            ia_pizarra,
            calendario_conectado,
            metas_listar,
            metas_crear,
            metas_sumar,
            metas_cronometro,
            metas_eliminar,
            calendario_guardar,
            calendario_eventos,
            conexiones,
            etiquetas,
            buscar_notas,
            historial_nota,
            leer_version,
            restaurar_version,
            estado_estudio,
            iniciar_estudio,
            cancelar_estudio,
            preparar_reto_ia,
            resolver_reto,
            gimnasio_listar,
            gimnasio_crear,
            gimnasio_objetivo,
            gimnasio_registrar,
            gimnasio_guardar_rutina,
            gimnasio_borrar_rutina,
            ia_nota,
            ia_coach,
            ia_estado,
            ia_configurar,
            ia_guardar_clave,
            ia_borrar_clave,
            mcp_comando,
            sincro_estado,
            #[cfg(desktop)]
            sincro_servidor,
            #[cfg(desktop)]
            sincro_abrir_vinculo,
            sincro_nuevo_codigo,
            sincro_vincular,
            sincro_ahora,
            sincro_desvincular
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar SyncroMind");
}
