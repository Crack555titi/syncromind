# 02_Especificacion_Diseno_Soberania_Cromatica.md

## Filosofía Visual: Cero Ruido, Máxima Precisión
El diseño abandona las estéticas decorativas para adoptar un entorno de trabajo clínico, inmersivo y profesional. Toda la interfaz se rige estrictamente por la **Regla del 60-30-10**.

## Paleta de Control Estricto
1. **Espacio (60% - Fondo Base):** Gris Carbón Absoluto (`#121418`). Elimina el rebote de luz de los negros puros protegiendo la vista durante sesiones extensas, manteniendo la profundidad visual.
2. **Estructura (30% - Contenedores y Texto):** Negros mate y grises de soporte (`#181B20`, `#191C24`), con tipografía en blanco suave (`#E0E0E0`). Definen la arquitectura sin generar contraste agresivo.
3. **Interacción (10% - Acentos Funcionales):**
   * **Azul Acero (`#4D76A1`):** Denota estados pasivos, estructura, cronómetros activos y navegación. Induce a la calma mental sin apagar el interés.
   * **Ámbar de Alta Visibilidad (`#FFB000`):** Reservado **exclusivamente** para alertas de bloqueo, finalización de bloques Pomodoro e hitos de sobrecarga superados. Nunca inunda la pantalla; marca el logro o la acción crítica.

## Mapeo de Pantallas Definitivas
* **Dashboard Inicial (El Centro):** Retícula tripartita plana, sin bordes ni relieves. Acceso directo a `BÓVEDA`, `ESTUDIO` y `GIMNASIO`. Al pasar el cursor, solo el borde superior se ilumina con un trazo fino en Azul Acero (`#4D76A1`).
* **Apartado Bóveda:** Interfaz de dos paneles (árbol de directorios a la izquierda, editor Markdown a la derecha) sin barras de herramientas flotantes. Al seleccionar texto aparece un icono minimalista de candado en Azul Acero que despliega el hash `SHA-256` del archivo. Un punto minúsculo en verde oscuro (`#1B4332`) en la esquina superior derecha confirma que el archivo está cifrado localmente y libre de inyecciones.
* **Apartado Estudio:** Pantalla dividida al 50%. A la izquierda, la nota activa; a la derecha, sobre fondo negro mate, un cronómetro circular de trazo fino en Azul Acero. Al llegar a cero, el círculo parpadea una vez en Ámbar (`#FFB000`), se bloquea y la nota de la izquierda se atenúa al 20% de opacidad (ilegible e ineditable) hasta que el usuario resuelva e ingrese el código del micro-reto.
* **Apartado Gimnasio:** Lista vertical de tarjetas compactas (`#191C24`, borde cero). Cada ejercicio incluye una barra de carga horizontal rellena en Azul Acero hasta la última marca de tonelaje. El objetivo de sobrecarga se delimita con una línea discontinua en Ámbar (`#FFB000`); al superarlo, el segmento se ilumina en sólido.