# CC Tools Dev para Home Assistant

CC Tools Dev automatiza tareas de Creality Cloud desde Home Assistant. Es una edición independiente basada en [CC Tools de TitoTB](https://github.com/TitoTB/CC-Tools-HA) y en el trabajo de la comunidad de Aguacatec.

**Versión 1.0.90**. Compatible con Creality Cloud Dev HA 1.0.8.

### Novedades de 1.0.90

[Comparativa por versión con TitoTB y comprobaciones de la actualización](docs/Comparativa-1.0.90.md)

- **Impresoras.** Las paradas aceptadas y los cierres manuales dejan de generar falsas alarmas en Home Assistant. Si el registro de Creality indica finalización y error 1 a la vez, Dev contrasta el estado con la telemetría del mismo trabajo. Mantiene los errores de hardware y comprueba los puntos por separado.
- **Programaciones G-code.** Dev identifica la máquina aunque cambie su nombre. Si dos comparten nombre y faltan identificadores, pide volver a seleccionar la impresora. Los registros distinguen problemas de inventario y de catálogo.
- **Favoritos.** La estrella marca la prioridad local de un autor. Los boosts se reparten por autor y sus contadores se conservan al limpiar diseños. Se mantienen el límite diario y «Solo favoritos». El seguimiento individual comprueba el resultado por API.
- **Comentarios y puntos.** Dev registra los rechazos sin incluir el texto del comentario. Si falta la recompensa, consulta los movimientos. El contador incorpora «Modelos cualificados».
- **Acceso.** Puedes abrir CC Tools Dev desde el panel de Home Assistant con Ingress, incluido noVNC. El acceso directo sigue disponible en el puerto 8088 por defecto. Chromium admite respuestas lentas al comprobar la sesión.
- **Interfaz.** La tabla de diseños ocupa menos espacio. En Ajustes puedes elegir español, inglés o el idioma del navegador. Parte de la ayuda y algunos mensajes dinámicos siguen en español.
- **FlowSlicer y Make.** FlowSlicer se activa en modo manual. Antes del primer envío debes seleccionar y guardar una impresora compatible. La programación Make, el catálogo público y la valoración automática quedan desactivados por defecto. Se conservan las programaciones G-code y los datos de las versiones anteriores.

### Novedades de 1.0.89

- **Sorteo del canal 7.** Hecho para brillar usa el saldo que confirma Creality aunque ya haya dos premios guardados. Comprueba que se descuenta un boleto tras cada sorteo y evita mostrar un premio anterior como resultado nuevo.
- **Votación.** Si Creality tarda demasiado en devolver el historial, el módulo repite la consulta una vez con 30 segundos de espera. Si confirma el voto, continúa con los que faltan sin reenviarlo.
- **Registros.** La etiqueta «Canal: API» aparece en verde cuando se usa la API. El estado de la ejecución indica si se completó.

### Novedades de 1.0.88

- **Hecho para brillar.** Con el módulo activo, se consultan los votos y el saldo al cambiar la fecha local o la ronda de Creality. La consulta no vota, no utiliza boletos y no cuenta como ejecución. La tarjeta avisa si muestra datos guardados y la rueda indica la última comprobación.
- **Programación.** Las configuraciones nuevas usan la ventana de 08:00 a 17:00 en la zona horaria elegida. Se mantienen los horarios guardados. La próxima ejecución aparece en Planificación y se puede filtrar por «Hecho para brillar».
- **Sesión.** Volver a detectar la misma sesión de Chromium ya no invalida las consultas en curso. Si la sesión se renueva para la misma cuenta, se permite un segundo intento de lectura. Los votos y sorteos no se reenvían por este motivo.

### Novedades de 1.0.87

- **Sesión de Hecho para brillar.** Si falta la sesión de la API, el módulo comprueba el perfil de Chromium y verifica que pertenece a la cuenta configurada antes de votar.
- **Candidaturas.** Si Creality tarda demasiado en devolver la lista, se repite una vez la consulta con 30 segundos de espera. Se guarda el progreso confirmado aunque falle un paso posterior. Un guion indica que el saldo aún no se ha podido comprobar.
- **Sorteo del canal 7.** El envío usa el servicio del sorteo de Creality. Si Creality lo rechaza y el saldo no cambia, el sorteo automático queda en pausa durante esa ronda. Pulsa «Consultar» y revisa el saldo antes de usar «Sortear ahora». Si el resultado sigue siendo incierto, el módulo evita repetir el envío.
- **Diagnóstico.** El registro distingue la consulta de candidatos, la votación y el sorteo. Incluye el código y el mensaje depurado de Creality cuando están disponibles.

### Novedades de 1.0.86

- **Hecho para brillar.** La tarjeta muestra la última ejecución y la próxima en la zona horaria configurada. La programación elige una hora por ronda entre las 18:00 y las 22:00 de forma predeterminada. Se conserva al reiniciar y permite hasta tres reintentos, separados por diez minutos, dentro de la ventana.
- **Votación manual.** Pulsa «Consultar» en la rueda para comprobar la ronda y ejecutar modelos o creadores por separado, incluso con la programación apagada. Los votos son definitivos. Cada ronda comienza a las 00:00 UTC+8.
- **Elecciones.** Se respetan los votos de hoy. Por defecto se repiten las elecciones guardadas, se completan los huecos al azar y se sustituyen candidaturas retiradas. Puedes desactivar cada opción y elegir las categorías programadas. «Actualizar selección» importa votos de hoy y «Ver elecciones» muestra los nombres.
- **Sorteo del canal 7.** Por defecto se usan los boletos disponibles al ejecutar una votación. Desmarca la opción y guarda para usarlos con «Sortear ahora». «Consultar» y «Mis premios» no gastan boletos. El historial sigue accesible en Ajustes → Módulos al finalizar la campaña.
- **Telegram.** En Ajustes → Notificaciones puedes activar por separado los avisos de votación completa, incompleta, premio y error.

### Novedades de 1.0.85

- **Sesión y check-in.** Detecta el acceso «Sign in», reserva el indicador verde para sesiones confirmadas y recupera la API antes de recurrir al navegador.
- **Impresoras.** Abre programaciones existentes desde el selector y conserva los G-code seleccionados al actualizar. La búsqueda por API recupera los identificadores antiguos si el nombre es único en el inventario completo.
- **Hecho para brillar.** Consulta tus votos y boletos de Made to Shine - Creality Cloud Awards. «Mis premios» consulta el historial del canal 7 sin gastar boletos. Al terminar la votación, la tarjeta se oculta si tienes activada la ocultación de módulos en Ajustes. Abre la rueda de configuración y pulsa «Activar votación automática» o utiliza el interruptor de la tarjeta. Si no hay votos de hoy (UTC+8) ni elecciones guardadas, el módulo elige al azar dos creadores o tres modelos por premio y guarda esa selección para las siguientes rondas. Si ya votaste, importa tus elecciones del día, aunque sean parciales. Cada 15 minutos se comprueban las elecciones disponibles y se usan los boletos del canal 7, incluidos los que ya tengas. Para cambiar tus elecciones, desactiva el módulo antes de la siguiente ronda, vota manualmente y vuelve a importarlas.

### Novedades de 1.0.84

- La recuperación automática de sesión conserva los metadatos de cada cuenta y actualiza el huso horario al renovar el acceso.
- El check-in usa la API web y verifica el estado o el historial del día tras el envío.
- Colecciones y boosts recuperan el ID de diseños antiguos y continúan si no pueden verificarlo.
- Los diagnósticos incluyen el paso API y los datos depurados de la respuesta.
- La impresión muestra «Envío aceptado» hasta que la impresora confirma el trabajo y «Confirmación pendiente» tras dos minutos.

### Novedades de 1.0.83

- **Comentarios y logs.** Un comentario publicado con recompensa sin confirmar muestra «Ejecutada: Sí» y «Puntos: No verificado». Cuando Creality Cloud confirma el objetivo diario más tarde, la tarjeta actualiza el resultado y conserva la hora de la publicación.
- **API de Home Assistant.** Los eventos incluyen canal, ejecución y puntos. La confirmación posterior del objetivo y el cierre de una descarga pendiente generan eventos propios. Las descargas identifican el diseño y el resultado de la comprobación.
- **Disponibilidad y programación.** La API comunica cuándo se comprobó cada tarea y si sigue disponible en Creality Cloud. Si la programación queda en pausa por ausencia de la tarea, la próxima ejecución aparece vacía.
- **Subir diseños y Ajustes.** La API distingue la última ejecución de la última subida correcta. El menú Módulos de Ajustes incorpora su icono.

### Novedades de 1.0.82

- **Ajustes → Módulos.** Al desmarcar «Ocultar módulos tras dos días sin tarea en CC», el menú muestra de inmediato los módulos deshabilitados, incluido «Valorar perfil impresión». «Comprobar tareas ahora» actualiza el aviso según las tareas de la cuenta. La valoración sigue en pausa.
- **Diseños → Aplicar ahora.** Con el borrado automático activado, el botón revisa toda la lista usando el alcance guardado. Muestra cuántos diseños completados se retirarán y pide confirmación. «Solo el resto de diseños» protege a los autores favoritos. Al terminar, la lista se actualiza y muestra el número de diseños retirados.

### Novedades de 1.0.81

- **Tareas diarias.** Los objetivos se ajustan a los cupos de la cuenta en Creality Cloud. Cuando una tarea desaparece, su programación se pausa. Tras dos días consecutivos de ausencia, el módulo se oculta por defecto. En **Ajustes → Módulos** puedes mostrarlo o pulsar **Comprobar tareas ahora** para recuperar una tarea que haya vuelto.
- **Descubrir diseños.** El aviso identifica el diseño pendiente. Si el historial completo de la cuenta confirma que está ausente, se guarda la exclusión y se cierra el pendiente. La siguiente ejecución puede buscar otro diseño. Si el historial está incompleto, la reserva se conserva.
- **Enviar una impresión.** Tras dos comprobaciones sin confirmación se libera la reserva local de esa impresora. El siguiente envío de G-code queda disponible. Liberar la reserva no cancela un trabajo en la impresora.
- **Modelos descargados.** Mientras la valoración de perfiles esté suspendida, se ocultan el botón, el filtro y la columna Perfil, y se omite la consulta de valoraciones. Con el borrado automático activado, la próxima limpieza puede retirar diseños antiguos con Me gusta, Colección, Comentario y al menos un Boost. Se respeta el alcance «Solo el resto de diseños» para proteger a los autores favoritos.
- **Logs y Telegram.** Cada ejecución muestra el canal, si se ejecutó y si se acreditaron puntos. Las tres etiquetas se incluyen en el TXT. El aviso por retirar un diseño completado aparece en verde debajo del aviso de descarga.

### Novedades de 1.0.80

Cuando una descarga queda pendiente y falta la sesión API, CC Tools intenta recuperar la sesión y consulta el historial de la misma cuenta. Si ya guardó el fichero y falla la confirmación, comprueba el historial antes de dar la descarga por resuelta. Esta comprobación no solicita otra descarga.

Si el envío manual de una impresión encuentra una reserva anterior sin confirmar, muestra su fecha y la impresora. Después de comprobar que el Banco de trabajo está vacío, puedes cerrar esa reserva. Para enviar el G-code, pulsa de nuevo Enviar una impresión.

### Novedades de 1.0.79

- El contador y la programación de comentarios usan los cupos de CC: 1/1 de texto; las cinco tareas antiguas con imagen no se presuponen. Se conservan biblioteca y preferencias. Solo se habilita el cupo con imagen si CC lo confirma ese día.
- Un comentario ya completado elimina sus horarios pendientes, también al guardar ajustes o regenerar la agenda.
- Recuperación de descargas confirmadas aunque el diseño esté en cuarentena, conservando su exclusión. Nunca repite la descarga ni suma puntos por recuperarla.
- Diagnóstico específico de sesión, historial incompleto, diseño ausente, guardado local y cierre de reserva. La paginación sigue el total remoto cuando el servidor limita el tamaño de página.

### Cambios conservados de 1.0.78


- Recuperación de descargas pendientes mediante historial remoto, sin repetir envíos.
- Comprobación de tareas de comentarios y alternativa compatible con los límites configurados.
- Limpieza del historial visible de las últimas 24 horas o completo, con recálculo de estadísticas. Se conservan registros internos de seguridad, límites diarios, capturas y diagnósticos globales de Chromium.

### Cambios conservados de 1.0.77

- Corrige la issue #37: acepta redirecciones de idioma en Creality Cloud conservando el destino y los parámetros solicitados.

- Sesión y consultas API compartidas; descubrimiento, acciones, comentarios, impresión G-code, canje y MakeNow por API, conservando el respaldo en Chromium.
- Protección persistente ante envíos inciertos, conservación de favoritos y exclusiones, y correcciones de impresión de TitoTB 1.0.55.
- MakeNow actualizado a My Works y Create Custom; creación de proyectos vacíos sin generar modelos.
- Se conservan los datos de las funciones retiradas, pero no se inician nuevas impresiones 3MF ni valoraciones. Las subidas de diseños 3MF permanecen disponibles.

### Versiones anteriores

- **1.0.76:** desconexión fiable, seguimiento de tareas 3MF desde el Banco de trabajo y comprobación opcional de perfiles en lotes de 20.

- **1.0.75:** selector único de G-code y 3MF compatibles, impresión inmediata y programada de proyectos, identificación Gen2 y bloqueo de impresoras desconectadas. Añade filtros, borrado múltiple y limpieza configurable de Diseños descargados; mejora la comprobación de perfiles y corrige el contador Add Make.
- **1.0.74:** imprime y valora perfiles publicados para Add Make. Permite elegir impresora, estrellas y comentarios; revisa las impresiones pendientes de valorar y añade avisos de Telegram. Diseños descargados muestra perfiles y valoraciones, agrupa los autores favoritos arriba y retira los diseños completados.
- **1.0.73:** Realizar una impresión aplaza sus turnos si la impresora está ocupada y corrige el recuento duplicado de Finish a Print. Subir diseños permite enviar también el 3MF a la Galería de Proyectos. Favoritos incorpora seguimiento opcional y revisión manual. La tarjeta de valoración, presentada como Próximamente en esa versión, está operativa desde 1.0.74.

[![Añadir repositorio a Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fmicasadomotica%2FCC-Tools-Dev-HA)

[Novedades](cc_tools/CHANGELOG.md) · [Migrar desde CC Tools local o TitoTB](MIGRACION.md) · [Versiones publicadas](https://github.com/micasadomotica/CC-Tools-Dev-HA/releases)

## Instalación desde la tienda

Necesitas Home Assistant con Supervisor, conexión a Internet y un equipo **amd64** o **aarch64**.

**Puedes empezar de cero siguiendo el asistente. La migración es opcional**, también si ya utilizas Dev como app local. Elige cómo quieres pasar a la app del repositorio:

- **Empezar de cero:** instala la nueva app, inicia sesión y completa el asistente con los pasos siguientes. Tendrás una configuración nueva y un historial local vacío; vuelve a añadir tus favoritos y configura los módulos que utilices.
- **Conservar tus datos:** utiliza la opción **Migrar datos desde** en Configuración > Opciones de la nueva app. Puedes elegir **CC Tools Dev local** o **CC Tools de TitoTB**, un solo origen cada vez. Sigue [la guía de migración](MIGRACION.md) antes de iniciar el proceso: sustituye los datos del destino y conserva un respaldo.

Ambas opciones permiten actualizar después desde Home Assistant. Añadir el repositorio crea otra instalación y no transfiere los datos por sí solo.

1. Entra en **Ajustes > Apps > Instalar app** (en algunas versiones, **Aplicaciones > Tienda de aplicaciones**).
2. Abre **⋮ > Repositorios**, añade `https://github.com/micasadomotica/CC-Tools-Dev-HA` y pulsa **Añadir**. También puedes usar el botón anterior.
3. Busca **CC Tools Dev** dentro del repositorio **CC Tools Dev** e instala la app. Home Assistant descarga la imagen precompilada de la app para tu arquitectura.
4. Revisa la zona horaria y el puerto externo **8088** en **Configuración > Red**.
5. Inicia la app y abre `http://IP_DE_HOME_ASSISTANT:8088`, o pulsa **Abrir interfaz web**.
6. Completa el asistente e inicia sesión en Creality Cloud. Si has migrado, comprueba los datos restaurados en lugar de configurar otra cuenta.

Utiliza la URL del repositorio tal como aparece arriba, sin `#main` ni `.git`. La rama predeterminada es **main**. Mantener la misma URL evita crear otro identificador de instalación.

### Empezar de cero si ya tienes la app local

Antes de iniciar la nueva, espera a que terminen las tareas de la local. Desactiva su arranque automático y Watchdog, si lo utilizas, y detén la app. Desactiva también el reinicio automático de Creality Cloud Dev durante el cambio. Puedes conservar la local detenida como respaldo mientras compruebas la nueva.

En la nueva app, sigue el asistente y configura de nuevo tus favoritos y los ajustes que utilices: módulos, horarios, Telegram, impresoras y archivos de impresión. La sesión y los registros locales empiezan de cero. Lo publicado en tu cuenta de Creality Cloud permanece allí.

**Aviso sobre diseños ya subidos:** los archivos de `/media/cctools_3d_models` permanecen en el almacenamiento compartido de HA, pero el registro de cuáles entregó la app antigua está en sus datos privados y no se recupera al empezar de cero. Al escanear, la nueva app puede considerar esos diseños como pendientes. Antes de activar subidas manuales o programadas, mueve las carpetas de los diseños ya entregados a una ubicación fuera de `/media/cctools_3d_models`, o prepara una biblioteca que contenga únicamente diseños pendientes de subir. Si no tienes claro cuáles se entregaron, revísalos en Creality Cloud antes de publicarlos otra vez.

## Actualizar desde Home Assistant

1. Cuando haya una nueva versión, abre **CC Tools Dev** y revisa el changelog. Si no aparece, pulsa **Buscar actualizaciones** en la tienda.
2. Espera a que termine cualquier tarea en curso y crea una copia de seguridad de la app. Incluye también **media** si quieres respaldar los archivos de diseños.
3. Pulsa **Actualizar**. Home Assistant descarga la imagen precompilada de la nueva versión.
4. Comprueba que la app arranca y recarga la interfaz web.

Las actualizaciones de esta misma instalación conservan los datos de `/data`. Ya no necesitas descargar ZIP ni sustituir `/addons/cc_tools`. La detección de una versión nueva no implica que se instale automáticamente: puedes pulsar **Actualizar** desde HA.

Al detener la app, se bloquean nuevas tareas, se cierran Chromium y las conexiones de la interfaz y se esperan las escrituras pendientes. El Registro muestra **Cierre completado. Código de salida 0.** cuando termina correctamente. Los fallos reales de cierre siguen registrándose como error. Esta corrección se aplica a la app actualizada; una instalación local antigua conserva su comportamiento hasta que se actualice.

## Convivencia con CC Tools de TitoTB

| App | Instalación | Puerto habitual |
|---|---|---|
| CC Tools | Repositorio de TitoTB | 8080 |
| CC Tools Dev | Este repositorio | 8088 |

Cada app tiene sus propios datos, sesión y programación. Reparte las tareas entre ellas para evitar acciones duplicadas sobre la misma cuenta. Las recompensas y los límites diarios pertenecen a la cuenta de Creality Cloud.

Likes y colecciones requieren **Descubrir diseños** activado en la misma app. Los catálogos y configuraciones privados no se sincronizan. La biblioteca `/media/cctools_3d_models` está en el almacenamiento compartido de HA; evita que varias instalaciones suban o limpien los mismos archivos a la vez.

La instalación local anterior debe permanecer detenida cuando pases a la nueva, tanto si empiezas de cero como si migras. Puedes conservarla como respaldo temporal mientras compruebas la app del repositorio.

## Conectar Creality Cloud Dev

Utiliza la última versión de [Creality Cloud Dev](https://github.com/micasadomotica/Creality-Cloud-Dev-HA/releases/), integración independiente con dominio `creality_cloud_dev`, compatible con tener también la integración original.

En **Home Assistant 2026.11 o posterior**, instala la integración desde **Marketplace**:

[![Abrir Creality Cloud Dev en Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=micasadomotica&repository=Creality-Cloud-Dev-HA&category=integration)

Comprobado por el mantenedor el **10 de noviembre de 2026**: añadir Creality Cloud Dev desde este botón de Marketplace funciona correctamente en su instalación de Home Assistant.

1. Pulsa el botón anterior y acepta añadir el repositorio de tipo **Integración** si todavía no aparece. También puedes ir a **Ajustes > Marketplace > Añadir desde enlace** y pegar `https://github.com/micasadomotica/Creality-Cloud-Dev-HA`. Conecta GitHub si se solicita, abre el repositorio y pulsa **Instalar**. Reinicia Home Assistant si te lo pide.
2. En **Ajustes > Dispositivos y servicios > Añadir integración**, selecciona **Creality Cloud Dev**. Detecta automáticamente `34e9898c_cc_tools` si está iniciado y responde con un perfil válido. Si no puede detectarlo, introduce `http://IP_DE_HOME_ASSISTANT:8088` o `http://homeassistant.local:8088`, con el puerto que hayas configurado.
3. Si ya tenías el hub y conservas esa dirección, utiliza el existente. Para cambiar la dirección, usa **Reconfigurar**; no borres el hub ni lo añadas de nuevo.
4. Antes de activar **Reinicio automático**, comprueba que `restart_app` identifica la app del nuevo repositorio, con formato `<id_repositorio>_cc_tools`, y que `restart_app_name` es **CC Tools Dev**. Ya no debe apuntar a `local_cc_tools`.

Para **HA 2026.8–2026.10**, instala la integración desde **HACS**, añadiendo el mismo repositorio como tipo **Integración**, y reinicia Home Assistant. Si ya la instalaste con HACS, Marketplace la migra al actualizar HA a 2026.11 o posterior; conserva el hub existente. Consulta la [guía oficial de Marketplace](https://www.home-assistant.io/integrations/marketplace).

La integración resuelve el destino por dirección y puerto. Si conectas mediante la IP o el nombre de Home Assistant y otra app conserva también el puerto 8088, la coincidencia es ambigua aunque esté detenida: cámbiale el puerto a uno libre, por ejemplo 8089, y deja 8088 únicamente en la nueva. Durante el cambio de instalación mantén desactivado **Reinicio automático**, tanto si empiezas de cero como si migras.

### Datos para automatizaciones de Home Assistant

La API local conserva `apiVersion: 1`. Creality Cloud Dev HA 1.0.8 reenvía los eventos nuevos al bus de Home Assistant con el prefijo `creality_cloud_dev_`.

- En `GET /api/integration/status`, cada tarea indica la preferencia del usuario en `enabled`. `availableInCloud` vale `true` si la tarea figura en el catálogo de la cuenta, `false` si se comprobó su ausencia y `null` si se desconoce. `availabilityCheckedAt` y `missingDays` indican cuándo se comprobó y cuántos días de ausencia ha registrado CC Tools (hasta dos). Una tarea ausente tiene `nextRunAt` vacío. Las subidas exponen los mismos campos en `GET /api/integration/models`, con `nextUploadAt` para su próxima ejecución.
- En `GET /api/integration/events`, `channel` identifica el canal (`api`, `browser`, `mixed`, `unknown`). `executed` refleja la evidencia de ejecución (`yes`, `no`, `already_done`, `unconfirmed`). `points` informa de la recompensa (`yes`, `no`, `pending`, `unverified`). La pantalla de logs y su exportación utilizan los mismos criterios.
- El evento `creality_cloud_dev_daily_goal_confirmed` indica que la sincronización observó el objetivo de comentarios completado. `dailyGoal` contiene `kind` (`text` o `image`), `done`, `valid` y `checkedAt`. Por ejemplo, un comentario puede producir primero un `task_failed` con `executed: yes` y `points: unverified`, y después una confirmación del 1/1. `originalRunId` permite enlazarlos cuando se identifica la publicación. En otro caso vale `null`. Para contar comentarios, ten en cuenta que esta confirmación solo registra una lectura de CC.
- En descargas, `related` identifica el diseño por nombre, enlace e ID cuando están disponibles. `downloadCheck.status` distingue una comprobación pendiente (`pending`), un intento sin confirmar (`unconfirmed`), una descarga realizada (`downloaded`), una confirmada en el historial (`confirmed`) y una excluida (`excluded`). `downloadCheck.reason` aporta el resultado técnico disponible. El cierre de una reserva sin repetir la descarga genera `creality_cloud_dev_download_reconciled`.

### Creality Cloud Models

La integración crea un dispositivo independiente de las impresoras, vinculado al mismo hub de cuenta:

| Entidad | Qué muestra o controla |
|---|---|
| Scheduled upload models / Subidas de modelos programadas | Activa o pausa la programación guardada, conservando selección, horario, límite diario y limpieza automática. |
| Categoría predeterminada | Categoría y subcategoría, por ejemplo `Impresoras 3D / Otro`. |
| Diseños disponibles | Número de diseños válidos y pendientes de envío en el último escaneo. |
| Last model upload / Último diseño subido | Nombre del último modelo enviado correctamente, con ID y enlace en los atributos. |
| Last upload / Última subida | Fecha y hora del último envío confirmado. |
| Next upload / Próxima subida | Fecha y hora previstas de la próxima ejecución programada. |
| Uploads today / Subidas hoy | Diseños enviados correctamente hoy, según la zona horaria de CC Tools. |

Guarda primero la programación inicial en **Subir diseños** de CC Tools. Después puedes activarla o pausarla desde Home Assistant. El interruptor incluye el último resultado y mensaje de error en sus atributos; apagarlo no cancela un envío en curso.

Los sensores utilizan el registro persistente de entregas, incluso cuando los archivos locales ya se han limpiado. **Subidas hoy** cuenta diseños enviados, manuales o programados; no equivale a los puntos ni a la recompensa **Upload Models**, que depende de la aprobación de Creality. Sin envíos anteriores, la última subida aparece desconocida. Con la programación apagada, la próxima subida aparece desconocida.

Para incorporar estas entidades a una instalación existente, actualiza primero CC Tools Dev y después la integración desde **Ajustes > Actualizaciones** o desde **Marketplace** (HACS en HA 2026.8–2026.10), y reinicia Home Assistant. Conserva el hub existente para mantener sus entidades e historial.

## Descubrir diseños

La programación propone **10 diseños por día** en una instalación nueva. Una actualización conserva el límite que ya tengas guardado, incluido un valor inferior. Puedes ajustarlo entre 0 y 10 en la configuración del módulo.

Desde 1.0.54, si una petición de guardado de la programación llega a la API sin el campo de cantidad o con un valor no numérico, el valor de respaldo también es 10. Un valor válido enviado por el usuario, incluido 0 o 1, se respeta.

Las nuevas programaciones de **Realiza una impresión** también proponen **10 impresiones por día** y conservan los valores de los perfiles existentes. En Telegram puedes activar o desactivar por separado los avisos de éxito y error de añadir a una colección, crear un proyecto y subir un diseño.

## Añadir a la colección (Collection Models)

Guarda un diseño pendiente en **Default Collections** de tu cuenta y comprueba la recompensa diaria **Collection Models**. Requiere una sesión de Creality Cloud iniciada y **Descubrir diseños** activado en la misma instalación para su programación. Omite los diseños propios, los que ya están guardados y la acción si la recompensa diaria ya está completada.

El guardado en colecciones fallaba desde los navegadores de PC y solo funcionaba desde la app móvil de Creality Cloud. Dev incorpora una vía de guardado directa para resolver ese problema. Dev obtiene el identificador del modelo de los datos de su ficha y envía el guardado directamente a la API de Creality Cloud con la sesión autenticada. Después recarga la ficha y consulta la recompensa. El punto solo se cuenta cuando Creality Cloud lo confirma; si el resultado es incierto, no vuelve a enviar el mismo modelo automáticamente.

## Crear un proyecto (MakeNow)

El módulo consulta primero la recompensa diaria. Si está pendiente, elige la herramienta permitida con menos proyectos y espacio disponible: Lampshade Generator, FrameStudio, ClickerMaker, FlexiWeave, CubeMe, SnapForm, MagicRelief o SignForge. FrameStudio, ClickerMaker, SnapForm y MagicRelief tienen un límite de 50 proyectos en el cliente actual; las otras herramientas permitidas, 30. Las plantillas comparten el cupo de su herramienta.

Consulta y crea por API con la sesión común. Sube el documento del proyecto vacío y verifica su identidad antes de dar la creación por confirmada. Chromium sirve de respaldo antes del envío y admite los recorridos My Works / Create Custom y New Project. Nunca genera, finaliza ni elimina proyectos. Conserva las exclusiones de AI Create Lab, Fanforge-Football y FlexiToys; las herramientas nuevas no se activan automáticamente.

Los cupos completos se consultan cuando faltan datos, tienen más de siete días, no queda espacio o pulsas Actualizar cupos. Antes de crear se revalida la herramienta elegida. Los intentos y los proyectos quedan registrados por perfil CC. Un envío incierto bloquea otra creación, incluso al día siguiente o tras reiniciar, hasta revisar y resolver el intento. Los reintentos manuales con recompensa 0/1 solo se permiten cuando no existe ese bloqueo.

La recompensa se verifica en la tarjeta de tareas de Creality Cloud. Crear un proyecto o abrir el editor no demuestra que se haya acreditado. El identificador temporal -1 no cuenta como proyecto guardado. Dev conserva los proyectos anteriores y avisa cuando una herramienta se llena.

## Diseños descargados

Los diseños de autores favoritos aparecen juntos encima del resto. La búsqueda y los filtros se aplican a ambos grupos.

Mientras **Valorar perfil impresión** esté deshabilitado, la página oculta la columna y el filtro **Perfil**, además del botón **Comprobar perfiles**. Descubrir diseños omite la consulta de valoraciones y conserva los datos de perfil que ya tenga el diseño.

Para el borrado automático, un diseño descargado está completo cuando tiene Me gusta, Colección, Comentario y al menos un Boost. La siguiente limpieza puede retirar diseños anteriores que ya cumplan estas condiciones, aunque tengan perfiles pendientes. Al retirar un diseño, la app lo excluye de futuras descargas.

Encima de la tabla, **Eliminar automáticamente los diseños completados** está activado por defecto para **Todos los diseños**. Puedes desmarcarlo para conservarlos o elegir **Solo el resto de diseños** para proteger a los autores favoritos. El ajuste se guarda al cambiarlo y se aplica a todas las páginas, independientemente de los filtros. Con el borrado activado, pulsa **Aplicar ahora** para revisar los candidatos y confirmar la limpieza en ese momento. Al reactivarlo o ampliar el alcance a Todos, se pide confirmación si ya hay diseños completados que se eliminarán. El borrado manual sigue disponible.

## Realizar una impresión

Desde 1.0.73, antes de una impresión programada se comprueba si la impresora está imprimiendo o en pausa. Si está ocupada, el turno y el resto del plan del día se aplazan hasta el final previsto más 2 minutos, con un aplazamiento mínimo de 10 minutos y máximo de 3 horas. El intento queda como omitido en Logs y no consume el límite diario.

El contador de **Finish a Print** utiliza la lectura final de recompensas para evitar duplicados por diferencias horarias. Las copias ya guardadas se eliminan en la siguiente lectura.

En **Mis impresoras**, **Actualizar impresoras** actualiza el nombre, el modelo y el estado. La impresión habitual usa archivos G-code por API, con Chromium de respaldo antes del envío. Conserva cantidades, horarios, perfiles de impresora y seguimiento. Las impresoras ocupadas se aplazan y las desconectadas se bloquean. No se repite un envío incierto; se conserva su registro para revisarlo. Los datos anteriores de impresión 3MF quedan guardados y una impresión que ya estuviera pendiente no se libera por retirar ese formato.

### FlowSlicer y Make · Experimental

En **Configuración de impresiones > FlowSlicer y Make**, actualiza el inventario y elige una **Ender-3 V3 (F001)**. Comprueba que tiene boquilla de **0,4 mm** y filamento compatible con el perfil **Hyper PLA**. Guarda los ajustes y revisa la confirmación.

- **Envío manual.** Pulsa **Buscar perfiles de favoritos**, revisa el modelo y la bandeja y confirma el envío. El laminado se realiza en Creality Cloud en modo normal.
- **Programación Make.** Si activas esta opción, la máquina podrá arrancar sin confirmación por envío. Define el horario, el intervalo y el límite diario. Make rota los autores y elige trabajos de más de 15 y menos de 90 minutos. Comprueba la duración también después del laminado. Solo usa el catálogo público si lo autorizas y se agotan los favoritos.
- **Valoración.** Elige de una a cinco estrellas solo si quieres que se publique una valoración automática al verificar el fin del trabajo. Al cambiar los ajustes se anula la valoración pendiente de ese trabajo.
- **Seguimiento.** Pulsa **Consultar estado** para ver la reserva. Si Creality aceptó el envío, Dev vuelve a consultar el trabajo tras reiniciar. Si falta el identificador de tarea, la reserva permanece bloqueada. Revisa el Banco de trabajo antes de intervenir. Desactivar FlowSlicer no detiene la máquina.
- **Permisos de laminado.** Ante el código `400006` se espera una hora antes de volver a laminar. Si se repite, la espera sube a dos, cuatro y finalmente seis horas.

**Comprueba que la cama esté libre antes de cada impresión.** La aplicación puede comprobar si la máquina está conectada y disponible, pero no detecta una pieza sobre la cama. Activa la programación solo si puedes supervisarla y retirar cada pieza. MakeNow y la subida de proyectos funcionan por separado.

## Valorar perfil impresión (Add Make)

Temporalmente suspendido en 1.0.77 porque Creality Cloud retiró la tarea. La tarjeta y sus notificaciones están ocultas; no se ejecuta manualmente, por programación ni desde el monitor. Se conservan comentarios, estrellas, ajustes e historial para una posible recuperación futura. Las referencias a este módulo en el changelog describen versiones anteriores.

## Favoritos y seguimiento

Desde 1.0.73, al añadir un perfil a Favoritos puedes elegir si también quieres seguirlo en Creality Cloud. Si lo guardas sin seguirlo, puedes hacerlo después con **Seguir**.

**Seguido** solo aparece tras confirmar el seguimiento con la cuenta conectada. Si la comprobación falla, queda **Sin verificar** y puedes reintentar. **Revisar seguimiento** comprueba manualmente los favoritos en un proceso independiente; las tareas diarias y la actualización de diseños no hacen esa revisión. Quitar un favorito mantiene el seguimiento en Creality Cloud.

## Subir diseños (Upload Models)

Publica diseños desde una biblioteca local de Home Assistant, de forma manual o con una programación de **1 a 5 diseños diarios**. Requiere una sesión de Creality Cloud iniciada y el perfil de la cuenta actualizado en Dev.

En la configuración del módulo, abre **Mis diseños** y pulsa el botón de carpeta para importar desde el PC los archivos de un diseño. Dev crea la biblioteca en `/media/cctools_3d_models`. También puedes copiar allí una subcarpeta por diseño y pulsar **Escanear carpeta**.

Prepara estos archivos para cada diseño:

| Archivo | Requisitos |
|---|---|
| Un `.3mf` | Con configuración de Creality Print, Bambu Studio u Orca Slicer; máximo 256 MB. Su nombre, sin extensión, se usa como título. |
| Una portada web | JPG, JPEG, PNG o WebP estática, proporción **4:3**; máximo 20 MB. Por ejemplo, `portada.jpg`. |
| `info.txt` | Texto UTF-8 con etiquetas y descripción; admite las líneas opcionales `CATEGORIA:` y `SUBIR: Si` o `SUBIR: No`. Máximo 32 KB y hasta 20 etiquetas de 30 caracteres cada una. |
| Imágenes opcionales | `portada2` para la app en **3:4** e `imagen1` a `imagen9` en **4:3**, con cualquiera de las extensiones de imagen anteriores; máximo 20 MB por archivo. |

Ejemplo de `info.txt` para publicar el diseño y subir también su 3MF a Proyectos:

```text
CATEGORIA: Impresoras 3D / Otro
SUBIR: Si
ETIQUETAS: caja, organizador
DESCRIPCION: Caja organizadora con compartimentos para piezas pequeñas.
```

Dev valida los archivos y detecta duplicados por su contenido. Selecciona los diseños y pulsa **Subir seleccionados**, o configura la cantidad diaria, la franja horaria y los diseños de la primera ejecución y pulsa **Programar**.

La **categoría predeterminada** se guarda al cambiar los selectores de categoría y subcategoría y se aplica tanto a subidas manuales como programadas. Su valor inicial es **Impresoras 3D / Otro**. La línea opcional `CATEGORIA: Categoría / Subcategoría` de `info.txt` tiene prioridad para ese diseño. Si falta o está vacía, se usa el selector. Si no coincide con una combinación disponible, el diseño se marca para revisar; no se sustituye por otra categoría. Puedes consultar las diez categorías y sus subcategorías en los selectores del módulo.

### Subir también el 3MF a la Galería de Proyectos

Desde [1.0.73](https://github.com/micasadomotica/CC-Tools-Dev-HA/releases/tag/v1.0.73), puedes añadir esta línea opcional al `info.txt` de cada diseño:

```text
SUBIR: Si
```

Después de entregar el Modelo 3D, Dev sube también ese 3MF a la **Galería de Proyectos** del Banco de trabajo y FlowSlicer, donde aparece en **Archivos de impresión** de tu perfil. Lo guarda como proyecto **sin enviarlo a imprimir**. Esta opción se aplica tanto a las subidas manuales como a las programadas.

| Línea en `info.txt` | Resultado |
|---|---|
| `SUBIR: Si` | Publica el Modelo 3D y sube además el 3MF a Proyectos, salvo que esté marcada la casilla de cancelación. |
| `SUBIR: No` | Publica únicamente el Modelo 3D. |
| Línea ausente o `SUBIR:` vacío | Equivale a `SUBIR: No`. |
| Otro valor o más de una línea `SUBIR:` | Marca el diseño para revisar; corrige el archivo antes de subirlo. |

Se acepta también `Sí`, con tilde, y no se distinguen mayúsculas de minúsculas. Usa una sola línea `SUBIR:`; puede ir antes o después de las demás líneas de `info.txt`. Esta instrucción no se añade a la descripción ni a las etiquetas publicadas.

La casilla **Cancelar subida 3MF a Proyectos**, desmarcada por defecto, tiene prioridad sobre `info.txt`: al marcarla se omite la subida adicional aunque el diseño indique `SUBIR: Si`. El Modelo 3D se sigue publicando. Desmarcarla permite subir a Proyectos los diseños que lo pidan en su archivo.

Dev importa el 3MF con **Importar archivo local** y lo guarda con **Save**. Si ya hay un proyecto con el mismo nombre y tamaño, no lo duplica. El resultado queda en el historial; si falla la subida a Proyectos, la entrega del Modelo 3D se conserva.

La subida a Proyectos se conserva como función independiente de publicación. El antiguo módulo Add Make sigue suspendido. FlowSlicer tiene su propia opción de valoración.

### Publicación, recompensas y limpieza

La subida automatiza el formulario web de Creality Cloud: carga los archivos, completa las etiquetas y la descripción y entrega el diseño como **Original, Gratis y Público**, en la categoría indicada en `info.txt` o en el selector del módulo, con licencia **CC BY-NC**. Al subir o programar autorizas que acepte la declaración de derechos de autor para esos diseños.

La tarjeta muestra la recompensa **Upload Models** sobre **5**, aunque hayas programado menos diseños. En **Mis diseños**, debajo de **Entregado** aparece la fecha original de entrega, que no cambia al volver a escanear.

La entrega queda registrada por cuenta para evitar duplicados. Si el resultado es incierto, revisa el **Banco de trabajo** de Creality antes de repetirla. Entregar un diseño no confirma la recompensa **Upload Models**: queda pendiente de aprobación. La limpieza local es opcional y está desactivada por defecto. **Limpiar diseños** se guarda al marcar la casilla y funciona también con las subidas desactivadas, sin tener que seleccionar diseños ni pulsar Programar. Desde el día siguiente a la entrega comprueba que el diseño esté publicado en el perfil antes de eliminar sus archivos. Conserva los archivos adicionales, modificados o sin confirmación pública.

## Desarrollo y publicaciones

- **main** es la rama predeterminada y contiene la versión que ofrece la tienda de Home Assistant.
- Las ramas de trabajo se integran después de las comprobaciones. Para publicar, sigue [PUBLICACION.md](PUBLICACION.md).
- Las versiones de este repositorio usan etiquetas **vX.Y.Z**. El historial anterior se conserva, partiendo del commit `07fbf22ae26969877eda19a551d9c923c98fb71d` de **dev-v1.0.49**.
- El [repositorio anterior](https://github.com/micasadomotica/CC-Tools-HA) conserva las publicaciones históricas.

## Soporte

Comunica los problemas de Dev en [Issues](https://github.com/micasadomotica/CC-Tools-Dev-HA/issues), indicando la versión y los pasos para reproducirlos. Para la edición original, consulta el [repositorio de TitoTB](https://github.com/TitoTB/CC-Tools-HA).

## Aviso y licencia

CC Tools no es una aplicación oficial ni está afiliada con Creality o Creality Cloud. Respeta las normas de la plataforma.

Se conserva el trabajo de TitoTB y la comunidad de Aguacatec, su historial y la [licencia MIT](LICENSE).
