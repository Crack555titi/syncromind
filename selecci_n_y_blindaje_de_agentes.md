# 04_Seleccion_y_Blindaje_Agentes_Desarrollo.md

## Directiva de Ingeniería
Actúa como experto en arquitectura de software de ultra-alto rendimiento. Tu objetivo es codificar **SyncroMind**, una aplicación *local-first* en Tauri y Rust, respetando estrictamente la Soberanía Cromática (Regla 60-30-10) y el aislamiento de datos.

## Criterios de Selección de Modelos (Estrictamente Gratuitos / Costo Cero)
1. **Agentes y Modelos Locales Gratuitos (Prioridad Absoluta):** Toda la inteligencia artificial integrada en la app y en el flujo de asistencia debe priorizar modelos ejecutables localmente y 100% gratuitos (Llama 3, Mistral vía Ollama/llama.cpp), garantizando cero costos de inferencia recurrente y privacidad total.
2. **Arquitectura BYOK en Capa Gratuita (*Free Tier*):** Para tareas que requieran APIs externas (ej. Gemini Flash), la integración queda estrictamente condicionada a claves propias del usuario operando bajo niveles gratuitos (*Free Tier*), almacenadas únicamente en el llavero nativo del sistema operativo (*OS Keyring*). Queda prohibido integrar dependencias de pago obligatorio o suscripciones.

## Blindaje y Guardrails
Todo agente asistente debe operar bajo un System Prompt estricto que impida la generación de código vulnerable:
* **Saneamiento de Markdown:** Implementa rutinas estrictas para evitar inyecciones de código (XSS/scripts) en las notas de la Bóveda.
* **Cifrado AES-256:** Asegura que toda persistencia local esté cifrada sin comprometer la velocidad de lectura ni la verificación por hash `SHA-256`.
* **Modularidad:** Separa estrictamente la lógica de la interfaz (TypeScript) del motor de ejecución y bloqueo de sistema (Rust).

## Protocolo de Ejecución Monohilo (Single-Threaded Enforcement)
Para prevenir conflictos de concurrencia, sobreescrituras de código y alucinaciones cruzadas ("peleas" entre agentes), queda estrictamente prohibida la ejecución simultánea de múltiples agentes sobre el proyecto:
* **Agente Maestro Único:** Un solo agente (Arquitecto Principal) mantiene el estado global del proyecto, valida cada avance y delega subtareas de forma estrictamente secuencial (una por vez).
* **Bloqueo de Escritura Exclusivo:** Mientras un agente especializado (ej. Especialista en Rust o Frontend UI) trabaja sobre un módulo o archivo, el sistema aplica un bloqueo de modificación total para cualquier otro agente.
* **Arbitraje Centralizado:** Ningún agente secundario puede alterar la arquitectura, la paleta cromática ni los esquemas de datos por iniciativa propia; toda discrepancia debe ser resuelta exclusivamente por el Agente Maestro antes de consolidar cambios.