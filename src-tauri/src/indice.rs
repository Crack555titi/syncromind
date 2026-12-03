//! Índice de la Bóveda (funciones puras, sin disco): enlaces [[ ]], menciones sin enlazar,
//! etiquetas #tag (cuerpo y frontmatter YAML) y consultas de búsqueda combinables.

/// Destinos de los `[[destino]]`, `[[destino|alias]]` y `[[destino#sección]]` del texto, sin repetir.
pub fn enlaces_salientes(texto: &str) -> Vec<String> {
    let mut v: Vec<String> = Vec::new();
    for (dentro, _) in texto.split("[[").skip(1).filter_map(|t| t.split_once("]]")) {
        let d = dentro.split(['|', '#']).next().unwrap_or("").trim();
        if !d.is_empty() && !v.iter().any(|x| x.eq_ignore_ascii_case(d)) {
            v.push(d.to_string());
        }
    }
    v
}

/// `destino` → ruta existente: exacta o por nombre de archivo, sin distinguir mayúsculas (como Obsidian).
pub fn resolver<'a>(destino: &str, rutas: &'a [String]) -> Option<&'a String> {
    let d = destino.to_lowercase();
    rutas
        .iter()
        .find(|r| r.to_lowercase() == d)
        .or_else(|| rutas.iter().find(|r| nombre(r).to_lowercase() == d))
}

pub fn nombre(ruta: &str) -> &str {
    ruta.rsplit('/').next().unwrap_or(ruta)
}

/// ¿Menciona `texto` a `nombre` como palabra suelta, fuera de `[[ ]]`? (mención sin enlazar)
pub fn menciona(texto: &str, nombre: &str) -> bool {
    if nombre.chars().count() < 3 {
        return false; // nombres muy cortos darían falsos positivos
    }
    let mut limpio = String::new();
    for (i, parte) in texto.split("[[").enumerate() {
        limpio.push_str(if i == 0 {
            parte
        } else {
            parte.split_once("]]").map_or("", |(_, d)| d)
        });
        limpio.push(' ');
    }
    let (t, n) = (limpio.to_lowercase(), nombre.to_lowercase());
    t.match_indices(&n).any(|(i, _)| {
        let antes = t[..i].chars().next_back();
        let despues = t[i + n.len()..].chars().next();
        !antes.is_some_and(char::is_alphanumeric) && !despues.is_some_and(char::is_alphanumeric)
    })
}

/// Separa el frontmatter YAML (`---` … `---` al inicio) del cuerpo.
pub fn frontmatter(texto: &str) -> (Option<&str>, &str) {
    let Some(resto) = texto
        .strip_prefix("---\n")
        .or_else(|| texto.strip_prefix("---\r\n"))
    else {
        return (None, texto);
    };
    match resto.find("\n---") {
        Some(i) => {
            let tras = &resto[i + 4..];
            (
                Some(&resto[..i]),
                tras.strip_prefix('\n')
                    .or_else(|| tras.strip_prefix("\r\n"))
                    .unwrap_or(tras),
            )
        }
        None => (None, texto),
    }
}

fn es_char_tag(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '/')
}

/// Etiquetas en minúsculas: `#tag` del cuerpo y `tags:` del frontmatter (`[a, b]`, `a, b` o lista `- a`).
pub fn etiquetas(texto: &str) -> Vec<String> {
    let (fm, cuerpo) = frontmatter(texto);
    let mut v: Vec<String> = Vec::new();
    let mut agregar = |t: &str| {
        let t = t
            .trim()
            .trim_start_matches('#')
            .trim_matches(['"', '\''])
            .to_lowercase();
        if !t.is_empty()
            && t.chars().all(es_char_tag)
            && !t.chars().all(|c| c.is_ascii_digit())
            && !v.contains(&t)
        {
            v.push(t);
        }
    };
    if let Some(fm) = fm {
        let mut en_lista = false;
        for linea in fm.lines() {
            if let Some(valor) = linea.strip_prefix("tags:") {
                let valor = valor.trim().trim_start_matches('[').trim_end_matches(']');
                valor.split(',').for_each(&mut agregar);
                en_lista = valor.trim().is_empty();
            } else if en_lista && linea.trim_start().starts_with("- ") {
                agregar(&linea.trim_start()[2..]);
            } else {
                en_lista = false;
            }
        }
    }
    let chars: Vec<char> = cuerpo.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace() || chars[i - 1] == '(') {
            let j = (i + 1..chars.len())
                .find(|&k| !es_char_tag(chars[k]))
                .unwrap_or(chars.len());
            if j > i + 1 {
                agregar(&chars[i + 1..j].iter().collect::<String>());
            }
            i = j;
        } else {
            i += 1;
        }
    }
    v
}

/// Consulta: `#tag` (todas deben estar), `"frase exacta"`, `dias:N` (modificadas en los últimos N días)
/// y palabras sueltas (en la ruta o en el texto). Todo sin distinguir mayúsculas.
#[derive(Debug, Default, PartialEq)]
pub struct Consulta {
    pub tags: Vec<String>,
    pub frases: Vec<String>,
    pub palabras: Vec<String>,
    pub dias: Option<u64>,
}

impl Consulta {
    pub fn parsear(q: &str) -> Self {
        let mut c = Consulta::default();
        let mut resto = String::new();
        for (i, trozo) in q.split('"').enumerate() {
            if i % 2 == 1 {
                if !trozo.trim().is_empty() {
                    c.frases.push(trozo.trim().to_lowercase());
                }
            } else {
                resto.push_str(trozo);
                resto.push(' ');
            }
        }
        for p in resto.split_whitespace() {
            if let Some(t) = p.strip_prefix('#').filter(|t| !t.is_empty()) {
                c.tags.push(t.to_lowercase());
            } else if let Some(n) = p.strip_prefix("dias:").and_then(|n| n.parse().ok()) {
                c.dias = Some(n);
            } else {
                c.palabras.push(p.to_lowercase());
            }
        }
        c
    }

    pub fn coincide(&self, ruta: &str, texto: &str, edad_dias: Option<u64>) -> bool {
        let t = texto.to_lowercase();
        let r = ruta.to_lowercase();
        let tags = etiquetas(texto);
        self.tags.iter().all(|x| {
            tags.iter()
                .any(|y| y == x || y.starts_with(&format!("{x}/")))
        }) && self.frases.iter().all(|f| t.contains(f))
            && self.palabras.iter().all(|p| r.contains(p) || t.contains(p))
            && self.dias.is_none_or(|d| edad_dias.is_some_and(|e| e <= d))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enlaces_y_resolucion() {
        let t = "Ver [[Ownership|dueño]], [[Rust/Prestamos#reglas]], [[ownership]] y [[ ]].";
        assert_eq!(enlaces_salientes(t), vec!["Ownership", "Rust/Prestamos"]);
        let rutas = vec!["Rust/Ownership".to_string(), "Rust/Prestamos".to_string()];
        assert_eq!(resolver("ownership", &rutas).unwrap(), "Rust/Ownership");
        assert_eq!(
            resolver("rust/prestamos", &rutas).unwrap(),
            "Rust/Prestamos"
        );
        assert!(resolver("Nada", &rutas).is_none());
    }

    #[test]
    fn menciones_sin_enlazar() {
        assert!(menciona("Hoy repasé ownership en Rust.", "Ownership"));
        assert!(
            !menciona("Hoy repasé [[Ownership]].", "Ownership"),
            "ya enlazada no cuenta"
        );
        assert!(
            !menciona("ownerships varios", "Ownership"),
            "solo palabra completa"
        );
        assert!(!menciona("a b c", "a"), "nombres muy cortos se ignoran");
    }

    #[test]
    fn etiquetas_de_cuerpo_y_frontmatter() {
        let t = "---\ntags: [Rust, entrenamiento]\nmateria: x\n---\n# Título\nTexto #Fuerza y #2026 y C# y (#piernas/cuadriceps).";
        assert_eq!(
            etiquetas(t),
            vec!["rust", "entrenamiento", "fuerza", "piernas/cuadriceps"]
        );
        let lista = "---\ntags:\n  - uno\n  - dos\nestado: ok\n---\ncuerpo";
        assert_eq!(etiquetas(lista), vec!["uno", "dos"]);
        assert_eq!(frontmatter("sin fm"), (None, "sin fm"));
    }

    #[test]
    fn consultas_combinables() {
        let c = Consulta::parsear("#rust \"un único dueño\" dias:7 owner");
        assert_eq!(c.tags, vec!["rust"]);
        assert_eq!(c.frases, vec!["un único dueño"]);
        assert_eq!(c.palabras, vec!["owner"]);
        assert_eq!(c.dias, Some(7));
        let texto = "#Rust\nCada valor tiene UN ÚNICO DUEÑO (ownership).";
        assert!(c.coincide("Rust/Ownership", texto, Some(2)));
        assert!(
            !c.coincide("Rust/Ownership", texto, Some(30)),
            "demasiado vieja"
        );
        assert!(!c.coincide("Rust/Ownership", "sin etiqueta un único dueño", Some(1)));
        assert!(
            Consulta::parsear("#piernas").coincide("x", "#piernas/cuadriceps", None),
            "subetiquetas"
        );
    }
}
