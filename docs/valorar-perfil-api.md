# «Valorar perfil impresión»: llamadas de Creality Cloud capturadas

Captura del 29/11/2026 con la cuenta **miembro**, en la web de Creality Cloud (Chrome), lanzando el perfil «capa de 0,2 mm, 2 paredes, 15% de relleno» del modelo «tetra · boxes» (perfil para K2, 20 placas, compatible con la Ender-3 V3) en la HA Ender-3 V3 (F001) y valorándolo después.

No se guardan tokens ni credenciales. La web añade a cada petición las cabeceras `__CXY_TOKEN_`, `__CXY_UID_`, `__CXY_APP_ID_`, `__CXY_DUID_`, `__CXY_REQUESTID_`, etc., igual que en el resto de módulos (`waitForAuthenticationHeaders`).

## Dónde corre FlowSlicer

### Proyectos privados: impresión inmediata y programada

La Galería de Proyectos abre los 3MF propios en
`/es/flowslicer/slice/edit?saveProjectId=<id>` (comprobado el 29/11/2026).
`finishPrintExecution` reutiliza el envío de FlowSlicer para estos proyectos;
los G-code mantienen la vía `checkGcodePrintDevice` / `addSingleTask`.

Los registros programables guardan `kind: "3mf"`, `projectId`, el modelo compatible
y `plateIndex` (placa 1 por defecto). La selección mezcla G-code y proyectos,
pero muestra 3MF solo para la impresora Gen2 correspondiente. Un proyecto privado
no se convierte en un perfil comunitario ni habilita por sí solo una valoración.

Si la nube acepta la tarea antes de generar `printId`, se conserva `taskId` y el
monitor consulta `queryPrintTask` para obtener el registro. La cola permanece
bloqueada durante ese intervalo. El envío vuelve a comprobar la conexión y la
compatibilidad del modelo; FlowSlicer debe mostrar libre la impresora seleccionada.

Pruebas locales: persistencia de proyectos y cantidades, selección por impresora,
bloqueo durante el laminado, apertura de proyecto y cambio de impresora con una
interfaz simulada. El envío completo a Creality Cloud requiere validación con una
impresora; estas pruebas no envían trabajos reales.

### Perfiles comunitarios

- «Cortar» abre `/es/flowslicer/slice/edit?...&print3mfId=<profileId>`, y el editor es una app **Flutter** dentro de un **iframe** del mismo dominio: `/flow-slicer/slice/edit`, que tras enviar pasa a `/flow-slicer/device`.
- Las llamadas a la API se hacen con `XMLHttpRequest` y `responseType = arraybuffer`.

## Secuencia del lanzamiento

1. **Abrir el editor:** `flowSlicerConfig`, `3mfDetail {id: profileId}`, `printer3mf/list`, `slice/profile/user/list`, `devices/getDevices` y `3mfDownload {id: profileId, clientPlatform: "web", ...}`. Esta última devuelve una URL firmada para bajar el 3MF del perfil.
   - `3mfDetail` incluye `plateList[]`: por placa da `x`, `y` y `z` (tamaño en mm), `hasGcode`, `printTime` y `filamentWeight`. Sirve para comprobar si la placa cabe en la impresora (por ejemplo, 220×220×250 en la Ender-3 V3).
2. **Elegir impresora y laminar** (`slice/profile/official/...`). El navegador adapta el proyecto a la impresora elegida («Exporting print file…»).
3. **Comprobar derechos:** `POST /api/cxy/v3/model/getUserSliceRight {userId}` →
   `{"isVip": true, "sliceUserRight": {"isVip": true, "remainingSpeedUpCount": 0, "usedSpeedUpCount": 0, "year": "", "month": ""}}`.
   **Pendiente: comparar con la cuenta no miembro.**
4. **Subir el 3MF adaptado:** con `getOssInfo` y `getAliyunInfo` (credenciales STS temporales), el navegador sube el 3MF a OSS como `model/<hash>.3mf`.
5. **Crear la impresión:** `POST /api/rest/print/cluster/ctl/createConvenientPrint` con:
   ```json
   {
     "deviceName": "<deviceName de la impresora>",
     "taskName": "<título del modelo>",
     "plateGcodeName": "plate_1.gcode", "plateIndex": 1,
     "basePlate": "Textured PEI Plate", "copyNum": 1,
     "isSpeedUp": true, "support3mf": 0, "enableSelfTest": true, "nozzleDiameters": "0.4",
     "colorFilaments": [{"index": 1, "type": "PLA", "name": "Hyper PLA", "color": "#FFFFFFFF"}],
     "filamentsList": [], "extraSliceParam": "{...}", "userPrintParam": {...},
     "enableCfs": false,
     "fileKey": "model/<hash>.3mf", "fileType": 0,
     "modelId": "<modelGroupId>", "modelGroupName": "<título>",
     "secondName": "<resumen del perfil>", "name3mf": "<título>_plate_1",
     "thumbnail": "<url>", "originModel3mfId": "<profileId>",
     "processPreset": {"fileName": "0.20mm Standard @Creality Ender-3 V3 0.4 nozzle"},
     "enableAlgorithm": false
   }
   ```
   Devuelve `taskInfo.taskId`. El laminado definitivo lo hace el servidor (`isSpeedUp`: laminado acelerado).
6. **Seguimiento:** `ctl/getAvailableDevices`, `ctl/queryPrintTask {deviceName}` (`printInfo.id` es el `printId` y `taskInfo.secondName` el resumen del perfil), `print/record/detail {id: printId}`, `devices/pollState` e `iotrouter/rpc/twoway/<tbId>`.

**Conclusión sobre el lanzamiento:** el 3MF que se manda a imprimir lo prepara y sube el propio navegador desde la app Flutter. No es solo una llamada a la API, así que el módulo debe **automatizar la interfaz de FlowSlicer** con Playwright: «Cortar» → impresora → «Send Print» → `plate_1` → «Start Printing» → «Confirm». Después comprueba el resultado con la API (`queryPrintTask` y `record/detail`).

## Valoración

`POST /api/cxy/comment/postComment`:

```json
{
  "item": {
    "avgScore": 5, "content": "", "pictures": [], "contentItems": [], "topScore": 0,
    "targetId": "<modelGroupId>", "type": 1,
    "printerInfo": {"id": 0, "name": "", "internalName": "<impresora del perfil, p. ej. F021>", "wikiUrl": "", "workbenchEntries": []}
  },
  "printId": "<printId de la impresión terminada>"
}
```

- **Respuesta:** la reseña, con `id3mf` igual al perfil (el servidor la enlaza a partir del `printId`), `avgScore`, `userId` y `status` (1 recién creada, 2 publicada).
- **Lectura posterior:** la web la consulta con `POST /api/cxy/comment/commentInfo {id}`.
- **En el código:** `postComment` ya se usa para los comentarios (`modelBoostTask.js`), así que se puede reutilizar sin pasar por la interfaz.

## Búsqueda de modelos con perfil para una impresora

El usuario propuso (29/11/2026) usar el filtro de la comunidad como fuente de candidatos:

`https://www.crealitycloud.com/es/model-category/3d-printers?printTime=1&hasCubeMeModel=1&hasCfgFile=1&filterType=10&printers=F001&nozzleDiameter=0.4&filamentTypes=PLA`

- `printers=F001`: código interno de la impresora (el `printerInterName` de la impresora elegida).
- `hasCfgFile=1`: solo modelos con perfil de impresión («Configuración de impresión»).
- `nozzleDiameter=0.4` y `filamentTypes=PLA`: boquilla y filamento.
- `printTime=1`: parece limitar a impresiones cortas (por confirmar).
- `hasCubeMeModel=1` y `filterType=10`: por confirmar.

Posibles usos: alimentar «Valorar perfil impresión» cuando no queden perfiles sin valorar en los diseños descargados, o hacer que Descubrir diseños priorice modelos con perfil para la impresora elegida. Hay que capturar qué llamada a la API hace esa página.

## Impresiones pendientes de valorar («Impresiones y puntuación»)

La página `/es/user/<usuario o id>/print-record` carga `POST /api/cxy/v3/print/record/list {page, pageSize}`. Cada registro trae `id` (el `printId`), `displayVersion`, `id3mf` (el perfil), `printState`, `commentId`, `modelGroupId`, `modelGroupName`, `printer` (la impresora usada) y `model3mfInfo` (`model3mfName` y `printerInternalName`, la impresora del perfil).

- **Botón verde «Calificaciones»:** `displayVersion = "cxy-gen2"`, `id3mf` con valor, `printState = 2` y `commentId` vacío.
- **Botón gris «Ver calificaciones»:** el registro ya tiene `commentId`.

**Valorar desde esa página** (captura del 29/11/2026, cuenta no miembro, con comentario): el diálogo «Calificaciones» (5 estrellas, comentario y «Confirmar») es de la propia página, no de un iframe, y llama a la misma `POST /api/cxy/comment/postComment`:

```json
{"item": {"type": 1, "targetId": "<modelGroupId>", "avgScore": 5,
          "content": "Se ha impreso perfecto.",
          "contentItems": [{"type": -1, "label": "", "text": "Se ha impreso perfecto."}],
          "pictures": []},
 "printId": "<printId>"}
```

La diferencia con FlowSlicer es que no manda `printerInfo` ni `topScore` y sí manda el texto. Las dos formas funcionan. Tras confirmar, el registro pasa a «Ver calificaciones» (`commentId` con valor). Antes de abrir el diálogo, la página consulta `record/list {page: 1, pageSize: 2, id3mf}`.

El módulo, antes de lanzar un perfil nuevo, valora la impresión pendiente más reciente con `postComment` (`printId`, `modelGroupId` y `model3mfInfo.printerInternalName`).

## Cuenta no miembro (captura del 29/11/2026)

Perfil «PETG | Every printer!» (K2 Plus) del modelo «Creality Printer Scraper Tool», enviado a la impresora virtual «HAb - Ender-3 V3» de esa cuenta.

- **`getUserSliceRight`** devuelve `{"isVip": false, "sliceUserRight": {"isVip": false, "year": "2026", "month": "11", "remainingSpeedUpCount": 2, "usedSpeedUpCount": 1}}`.
  - Los no miembros tienen **3 laminados acelerados al mes**. La web lo avisa: «Non-members have N trial uses left this month».
- **El flujo es el mismo** que con la cuenta miembro: `createConvenientPrint` con `isSpeedUp: true`, `fileKey` del 3MF adaptado y `processPreset` de la Ender-3 V3. La impresión arrancó.
- **Descarga del 3MF:** `3mfDownload` devuelve una URL de `oss-us-east-1.aliyuncs.com`, sin acelerar (con la cuenta miembro, `oss-accelerate`). La primera vez falló con «Model download failed» y «Retry» no la recuperó, hubo que **recargar la página**. El módulo debe reintentar recargando.
- **Sin comprobar:** qué pasa con `remainingSpeedUpCount: 0`, es decir, si se envía con `isSpeedUp: false` y lamina sin acelerar o si la web lo bloquea. El módulo debería leer `getUserSliceRight` antes de lanzar y avisar si no quedan laminados acelerados.

## Pendiente

- **Cuenta no miembro con 0 laminados acelerados:** comprobar si se puede seguir imprimiendo.
- **Perfil hecho para la Ender-3 V3** (`pInternalName` F001): comprobar si se salta el paso de adaptar y subir el 3MF.
