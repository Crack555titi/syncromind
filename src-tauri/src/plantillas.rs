//! Plantillas reutilizables: notas normales (cifradas) dentro de `_plantillas/` en la Bóveda.
//! Si la carpeta está vacía se crean las tres de base. `{{titulo}}` y `{{fecha}}` se rellenan al usarlas.

use crate::boveda::{Boveda, validar};

pub const CARPETA: &str = "_plantillas";

const BASE: [(&str, &str); 3] = [
    (
        "Apunte Tecnico",
        "---\nmateria: \nestado: borrador\nfecha: {{fecha}}\ntags: [apunte]\n---\n# {{titulo}}\n> [!NOTE] Idea clave en una frase\n## Conceptos\n- \n## Ejemplo\n```text\n\n```\n## Dudas\n- [ ] ",
    ),
    (
        "Resumen de Clase",
        "---\nmateria: \nestado: pendiente\nfecha: {{fecha}}\ntags: [clase]\n---\n# {{titulo}}\n## Temas vistos\n- \n## Resumen\n\n## Para repasar\n- [ ] \n> [!WARN] Examen o entrega",
    ),
    (
        "Bitacora de Sesion",
        "---\nmateria: \nestado: en curso\nfecha: {{fecha}}\ntags: [sesion]\n---\n# {{titulo}}\n## Objetivo de la sesión\n\n## Lo que hice\n- \n## Bloqueos\n> [!WARN] \n## Próximo paso\n- [ ] ",
    ),
];

/// Nombres de las plantillas disponibles (crea las de base la primera vez).
pub fn listar(b: &Boveda) -> Result<Vec<String>, String> {
    let prefijo = format!("{CARPETA}/");
    let mut v: Vec<String> = b
        .listar()
        .into_iter()
        .filter_map(|r| r.strip_prefix(&prefijo).map(String::from))
        .collect();
    // Las de base se crean una sola vez: si el usuario las eliminó, no vuelven a aparecer.
    if v.is_empty() && !b.borradas().iter().any(|(r, _)| r.starts_with(&prefijo)) {
        for (nombre, texto) in BASE {
            b.crear_con(&format!("{prefijo}{nombre}"), texto)?;
        }
        v = BASE.iter().map(|(n, _)| n.to_string()).collect();
    }
    Ok(v)
}

/// Contenido de la plantilla `nombre` con `{{titulo}}` y `{{fecha}}` rellenados.
pub fn instanciar(b: &Boveda, nombre: &str, titulo: &str, fecha: &str) -> Result<String, String> {
    let ruta = format!("{CARPETA}/{nombre}");
    validar(&ruta)?;
    let ok_fecha = fecha.len() == 10
        && fecha.char_indices().all(|(i, c)| {
            if i == 4 || i == 7 {
                c == '-'
            } else {
                c.is_ascii_digit()
            }
        });
    if !ok_fecha {
        return Err(format!("Fecha no válida: «{fecha}»."));
    }
    Ok(b.leer(&ruta)?
        .contenido()
        .replace("{{titulo}}", titulo)
        .replace("{{fecha}}", fecha))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crea_las_de_base_y_rellena() {
        let b = Boveda::de_prueba("plantillas");
        assert_eq!(
            listar(&b).unwrap(),
            vec!["Apunte Tecnico", "Resumen de Clase", "Bitacora de Sesion"]
        );
        assert_eq!(listar(&b).unwrap().len(), 3, "no duplica");
        let t = instanciar(&b, "Resumen de Clase", "Clase 3", "2026-12-03").unwrap();
        assert!(t.starts_with("---\nmateria: \nestado: pendiente\nfecha: 2026-12-03\n"));
        assert!(t.contains("# Clase 3"));
        assert!(instanciar(&b, "../fuera", "x", "2026-12-03").is_err());
        assert!(instanciar(&b, "Resumen de Clase", "x", "ayer").is_err());
        b.eliminar_carpeta(CARPETA).unwrap();
        assert!(listar(&b).unwrap().is_empty(), "eliminadas: no reaparecen");
        b.crear_con(&format!("{CARPETA}/Mia"), "x").unwrap();
        assert_eq!(listar(&b).unwrap(), vec!["Mia"]);
    }
}
