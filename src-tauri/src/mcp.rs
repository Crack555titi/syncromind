//! Servidor MCP (Model Context Protocol) por stdio para que IAs externas (Claude Desktop, Claude Code…)
//! LEAN la Bóveda. Se arranca con `syncromind --mcp`: el cliente lanza el proceso y habla JSON-RPC
//! por stdin/stdout, así que no se abre ningún puerto de red.
//! Reglas: apagado por defecto (Ajustes → IA externa), solo lectura, carpetas excluidas y,
//! mientras el Pomodoro bloquea la Bóveda, no se lee nada.

use crate::boveda::Boveda;
use crate::ia;
use serde_json::{Value, json};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const BANDERA: &str = "--mcp";
const IDENTIFICADOR: &str = "com.syncromind.app";
const MARCA_BLOQUEO: &str = "bloqueo";
const MAX_RESULTADOS: usize = 50;
const MAX_CARACTERES: usize = 100_000;

/// Carpeta de datos de la app (la misma que usa Tauri). `SYNCROMIND_DATOS` la cambia (pruebas).
pub fn dir_datos() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("SYNCROMIND_DATOS") {
        return Some(PathBuf::from(d));
    }
    let base = if cfg!(target_os = "windows") {
        PathBuf::from(std::env::var_os("APPDATA")?)
    } else if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support")
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(".local/share")))?
    };
    Some(base.join(IDENTIFICADOR))
}

fn ahora_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// La app deja esta marca (hora de fin del bloque) al iniciar un Pomodoro y la quita al resolver o cancelar.
pub fn marcar_bloqueo(datos: &Path, fin_ms: u64) {
    let _ = std::fs::write(datos.join(MARCA_BLOQUEO), fin_ms.to_string());
}

pub fn quitar_bloqueo(datos: &Path) {
    let _ = std::fs::remove_file(datos.join(MARCA_BLOQUEO));
}

fn bloqueado(datos: &Path) -> bool {
    std::fs::read_to_string(datos.join(MARCA_BLOQUEO))
        .ok()
        .and_then(|t| t.trim().parse::<u64>().ok())
        .is_some_and(|fin| ahora_ms() >= fin)
}

pub struct Contexto {
    pub boveda: Boveda,
    pub datos: PathBuf,
}

fn visible(ruta: &str, excluir: &[String]) -> bool {
    !excluir
        .iter()
        .any(|c| ruta == c || ruta.starts_with(&format!("{c}/")))
}

fn texto<'a>(args: &'a Value, campo: &str) -> Result<&'a str, String> {
    args.get(campo)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Falta el argumento «{campo}»."))
}

fn herramienta(ctx: &Contexto, nombre: &str, args: &Value) -> Result<String, String> {
    let cfg = ia::leer_config(&ctx.boveda)?;
    if !cfg.mcp_activo {
        return Err("El acceso de IAs externas está desactivado. Actívalo en SyncroMind → Ajustes → IA externa (MCP).".into());
    }
    if bloqueado(&ctx.datos) {
        return Err(
            "La Bóveda está bloqueada por el Pomodoro: resuelve el micro-reto en SyncroMind."
                .into(),
        );
    }
    let b = &ctx.boveda;
    let lista = |v: Vec<String>| {
        let v: Vec<String> = v
            .into_iter()
            .filter(|r| visible(r, &cfg.mcp_excluir))
            .take(MAX_RESULTADOS)
            .collect();
        if v.is_empty() {
            "(ninguna nota)".to_string()
        } else {
            v.join("\n")
        }
    };
    match nombre {
        "listar_notas" => Ok(lista(b.listar())),
        "buscar_notas" => {
            let q = texto(args, "consulta")?;
            if q.len() > 500 {
                return Err("Consulta demasiado larga.".into());
            }
            Ok(lista(b.buscar(q)))
        }
        "leer_nota" => {
            let ruta = texto(args, "ruta")?;
            if !visible(ruta, &cfg.mcp_excluir) {
                return Err(format!("«{ruta}» está en una carpeta excluida."));
            }
            let t = b.leer(ruta)?.contenido().to_string();
            Ok(if t.chars().count() > MAX_CARACTERES {
                t.chars().take(MAX_CARACTERES).collect::<String>() + "\n…(recortada)"
            } else {
                t
            })
        }
        _ => Err(format!("Herramienta desconocida: «{nombre}».")),
    }
}

fn herramientas() -> Value {
    json!([
        {
            "name": "buscar_notas",
            "description": "Busca notas en la Bóveda de SyncroMind. Combina palabras, #etiquetas, \"frase exacta\" y dias:N (modificadas en los últimos N días). Devuelve rutas.",
            "inputSchema": { "type": "object", "properties": { "consulta": { "type": "string", "description": "Ej.: #rust \"un único dueño\" dias:30" } }, "required": ["consulta"] },
            "annotations": { "readOnlyHint": true }
        },
        {
            "name": "leer_nota",
            "description": "Devuelve el Markdown de una nota de la Bóveda por su ruta (p. ej. «Rust/Ownership»).",
            "inputSchema": { "type": "object", "properties": { "ruta": { "type": "string" } }, "required": ["ruta"] },
            "annotations": { "readOnlyHint": true }
        },
        {
            "name": "listar_notas",
            "description": "Lista las rutas de las notas de la Bóveda (máximo 50).",
            "inputSchema": { "type": "object", "properties": {} },
            "annotations": { "readOnlyHint": true }
        }
    ])
}

/// Respuesta JSON-RPC a un mensaje (None para notificaciones, que no se responden).
pub fn responder(ctx: &Contexto, msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let metodo = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let resultado = match metodo {
        "initialize" => json!({
            "protocolVersion": msg.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "syncromind", "version": env!("CARGO_PKG_VERSION") },
            "instructions": "Bóveda personal de notas Markdown de SyncroMind (solo lectura). Usa buscar_notas y luego leer_nota."
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": herramientas() }),
        "tools/call" => {
            let nombre = msg
                .pointer("/params/name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let vacio = json!({});
            let args = msg.pointer("/params/arguments").unwrap_or(&vacio);
            match herramienta(ctx, nombre, args) {
                Ok(t) => json!({ "content": [{ "type": "text", "text": t }] }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            }
        }
        _ => {
            return Some(
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("Método no soportado: {metodo}") } }),
            );
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": resultado }))
}

/// Bucle stdio: una petición JSON por línea, una respuesta por línea.
pub fn servir() -> Result<(), String> {
    let datos = dir_datos().ok_or("No se encontró la carpeta de datos de SyncroMind.")?;
    let dir = datos.join("boveda");
    // No se crea una clave nueva: sin la de la app, las notas serían ilegibles.
    let clave: [u8; 32] = crate::secreto::leer("boveda-aes256")?
        .ok_or("Abre SyncroMind al menos una vez antes de usar el servidor MCP.")?
        .try_into()
        .map_err(|_| "La clave de la Bóveda en el llavero está dañada.")?;
    let ctx = Contexto {
        boveda: Boveda::abrir(dir, &clave),
        datos,
    };
    let mut salida = std::io::stdout().lock();
    for linea in std::io::stdin().lock().lines() {
        let linea = linea.map_err(|e| e.to_string())?;
        if linea.trim().is_empty() {
            continue;
        }
        let respuesta = match serde_json::from_str::<Value>(&linea) {
            Ok(msg) => responder(&ctx, &msg),
            Err(_) => Some(
                json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "JSON no válido" } }),
            ),
        };
        if let Some(r) = respuesta {
            writeln!(salida, "{r}").map_err(|e| e.to_string())?;
            salida.flush().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(nombre: &str, activo: bool) -> Contexto {
        let b = Boveda::de_prueba(nombre);
        b.guardar("Rust/Ownership", "# Ownership #rust\nUn único dueño.")
            .unwrap();
        b.guardar("Diario/Hoy", "secreto #rust").unwrap();
        let cfg = ia::Config {
            mcp_activo: activo,
            mcp_excluir: vec!["Diario".into()],
            ..Default::default()
        };
        b.guardar_datos("ia", &serde_json::to_vec(&cfg).unwrap())
            .unwrap();
        let datos =
            std::env::temp_dir().join(format!("syncromind-mcp-{nombre}-{}", std::process::id()));
        std::fs::create_dir_all(&datos).unwrap();
        quitar_bloqueo(&datos);
        Contexto { boveda: b, datos }
    }

    fn llamar(c: &Contexto, nombre: &str, args: Value) -> (bool, String) {
        let r = responder(c, &json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": nombre, "arguments": args } })).unwrap();
        (
            r.pointer("/result/isError").is_some(),
            r.pointer("/result/content/0/text")
                .unwrap()
                .as_str()
                .unwrap()
                .to_string(),
        )
    }

    #[test]
    fn protocolo_basico() {
        let c = ctx("mcp-proto", true);
        let r = responder(&c, &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(r["result"]["serverInfo"]["name"], "syncromind");
        assert!(
            responder(
                &c,
                &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
            )
            .is_none()
        );
        let t = responder(
            &c,
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        )
        .unwrap();
        assert_eq!(t["result"]["tools"].as_array().unwrap().len(), 3);
        let e = responder(
            &c,
            &json!({ "jsonrpc": "2.0", "id": 3, "method": "resources/list" }),
        )
        .unwrap();
        assert_eq!(e["error"]["code"], -32601);
    }

    #[test]
    fn lee_busca_y_respeta_exclusiones() {
        let c = ctx("mcp-leer", true);
        assert_eq!(
            llamar(&c, "leer_nota", json!({ "ruta": "Rust/Ownership" })),
            (false, "# Ownership #rust\nUn único dueño.".into())
        );
        assert_eq!(
            llamar(&c, "buscar_notas", json!({ "consulta": "#rust" })),
            (false, "Rust/Ownership".into()),
            "Diario excluido"
        );
        assert_eq!(llamar(&c, "listar_notas", json!({})).1, "Rust/Ownership");
        assert!(
            llamar(&c, "leer_nota", json!({ "ruta": "Diario/Hoy" })).0,
            "carpeta excluida"
        );
        assert!(
            llamar(&c, "leer_nota", json!({ "ruta": "../fuera" })).0,
            "ruta peligrosa"
        );
        assert!(llamar(&c, "leer_nota", json!({})).0, "sin argumento");
        assert!(
            llamar(&c, "borrar_todo", json!({})).0,
            "no hay herramientas de escritura"
        );
    }

    #[test]
    fn apagado_y_bloqueo() {
        let c = ctx("mcp-apagado", false);
        let (err, t) = llamar(&c, "listar_notas", json!({}));
        assert!(err && t.contains("desactivado"));
        let c = ctx("mcp-bloqueo", true);
        marcar_bloqueo(&c.datos, ahora_ms() + 60_000); // bloque en curso: todavía se puede leer
        assert!(!llamar(&c, "listar_notas", json!({})).0);
        marcar_bloqueo(&c.datos, ahora_ms() - 1); // tiempo agotado: Bóveda bloqueada
        let (err, t) = llamar(&c, "listar_notas", json!({}));
        assert!(err && t.contains("bloqueada"));
        quitar_bloqueo(&c.datos);
        assert!(!llamar(&c, "listar_notas", json!({})).0);
    }
}
