# 03_Arquitectura_Datos_y_Seguridad.md

## Integridad y Aislamiento Local
La comunicación entre el frontend (TypeScript) y el backend (Rust/Tauri) opera bajo un aislamiento estricto. Toda clave API gestionada vía BYOK se almacena exclusivamente en el llavero nativo del sistema operativo (*OS Keyring*), nunca en texto plano ni en archivos de configuración expuestos.

## Metadatos de Sesión (YAML Frontmatter)
Todas las notas generadas o vinculadas a sesiones de enfoque o entrenamiento deben estructurarse con el siguiente encabezado estándar para permitir su indexación local sin bases de datos externas pesadas:

```yaml
---
tipo_sesion: Estudio | Gimnasio
duracion_minutos: 25
enfoque_sistema: Hipertrofia | Fuerza | Cognitivo
tonelaje_objetivo: 000
reto_fisico_verificado: true
---
```