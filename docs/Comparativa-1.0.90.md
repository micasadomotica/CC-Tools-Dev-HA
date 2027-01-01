# CC Tools Dev 1.0.90 · Comparativa con TitoTB

La base de Dev es [1.0.89](https://github.com/micasadomotica/CC-Tools-Dev-HA/tree/v1.0.89), commit `f9c2b62`. La revisión de [TitoTB de 1.0.60 a 1.0.73](https://github.com/TitoTB/CC-Tools-HA/compare/v1.0.60...v1.0.73) abarca 13 versiones, desde `489c35e` hasta `dd6e0fa`. Las numeraciones son independientes. El código adaptado conserva la [licencia MIT de Aguacatec](../LICENSE).

## Cambios incorporados en Dev

| TitoTB | Aportación | Resultado en 1.0.90 |
|---|---|---|
| 1.0.60 | Abrir programaciones y conservar G-code | Dev ya lo tenía desde 1.0.85. Se amplían las comprobaciones de identidad. |
| 1.0.61 | Diagnóstico de comentarios y recompensas | Se registra el rechazo depurado y se comprueban los movimientos cuando falta el abono. |
| 1.0.62 | Paradas y estados finales contradictorios | Se corrigen registros antiguos, métricas y eventos de Home Assistant. La telemetría debe corresponder al mismo trabajo. |
| 1.0.63 | Votos y sorteos de Hecho para brillar | Se conserva el sistema de Dev con elecciones por categoría y comprobación del saldo del canal 7. |
| 1.0.64 | Cambios en avisos de premios | Dev mantiene su aviso opcional. |
| 1.0.65 | FlowSlicer, Make, idiomas, comunidad y puntos | Se integran el catálogo de favoritos, la lectura de 3MF, Make y los modelos cualificados. La traducción al inglés es parcial. |
| 1.0.66 | Recuperación de envíos | La reserva persiste antes de enviar. Si hay tarea aceptada, el monitor consulta su evolución tras reiniciar. |
| 1.0.67 | Sincronización de miembros de la comunidad | La selección de Dev usa favoritos locales. Se prescinde del directorio externo y de su cola de altas. |
| 1.0.68 | Seguimiento, sesión, inventario, diagnóstico y reintentos | Seguimiento individual por API, espera de perfil de hasta 45 segundos tras navegar, identidad de impresora y esperas de laminado. Dev conserva su sincronización de cupos. |
| 1.0.69 | Avisos de seguimiento comunitario | Se conserva la revisión individual de Dev. |
| 1.0.70 | Laminado normal | Se desactiva la aceleración forzada de FlowSlicer. |
| 1.0.71 | Agenda y tabla de diseños | Se compacta la tabla y se comprueba la hora de Hecho para brillar en la planificación de Dev. |
| 1.0.72 | Ingress | Acceso privado del Supervisor en 8099 y acceso directo en 8088 por defecto. Incluye noVNC y WebSocket. |
| 1.0.73 | Prioridad de autores y reparto de boosts | La estrella fija la prioridad local. Los contadores se guardan por cuenta y autor. Se omite la conexión con WordPress y Patreon. |

## Qué cambia en las mismas condiciones

Resultados al ejecutar las funciones de ambos proyectos con datos simulados. Las dos primeras filas usan registros manuales con el estado histórico `failed`. En TitoTB se aplica su normalización antes de obtener los eventos.

| Caso | Dev 1.0.89 | TitoTB 1.0.73 |
|---|---|---|
| Orden de parada aceptada | Home Assistant recibe `task_failed` | Sin evento de fallo por la orden |
| El usuario cierra el seguimiento | `task_failed` | Sin evento de fallo |
| La orden de parada falla de verdad | `task_failed` | `task_failed` |
| Estado finalizado, `printErr=1` y telemetría reciente del mismo trabajo que confirma el fin | Mantiene el fallo | Reconoce la finalización y conserva el código |
| Telemetría de otro trabajo, anterior al fin o con error de hardware | Ninguna de las tres pruebas da éxito | Mismo resultado |
| Dos impresoras llamadas Taller y un perfil sin identificador al refrescar la interfaz | Asocia los datos de Taller-01, la primera | Deja el perfil sin asignar |
| A tiene cuatro boosts en otro diseño. B tiene cero. A1 y B1 no tienen ninguno y A1 es más antiguo | Propone A1 primero | Propone B1 primero |

La prueba de impresoras cubre el formulario de programación. El envío por API de Dev tiene comprobaciones adicionales y esta prueba no demuestra que se imprimiera en otra máquina. La prueba de boosts compara candidatos antes de consultar permisos y saldo.

## Verificación antes de distribuir

1. Ejecutar `npm ci` y `node --test --test-concurrency=1` desde `cc_tools`. El caso de migración que comprueba permisos y enlaces con tar requiere Linux.
2. Probar la interfaz con los scripts de Playwright de [Validate](../.github/workflows/validate.yml). Los escenarios de FlowSlicer usan servicios simulados.
3. Construir y comprobar las imágenes para amd64 y aarch64 según [PUBLICACION.md](../PUBLICACION.md). Validar el acceso directo e Ingress, noVNC, la sesión y la conservación de datos al actualizar una instancia de prueba.
4. Verificar que FlowSlicer se abra en modo manual y sin máquina preseleccionada tras actualizar desde 1.0.89. La programación Make, el catálogo público y la valoración deben quedar apagados. Para una prueba física, seguir la [guía de impresiones](../README.md#realizar-una-impresión) y supervisar una máquina compatible. Si falta el identificador de tarea, revisar el Banco de trabajo y conservar la reserva.
