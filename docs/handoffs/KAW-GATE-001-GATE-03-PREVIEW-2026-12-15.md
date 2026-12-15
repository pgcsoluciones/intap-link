# GATE-03 · Controles comerciales en Preview

Base `0f142669bdd5e994271e5730fc650f6cc6f8210d` del PR #223. Este lote se concentra en habilitar, bloquear y asignar activadores, siguiendo la referencia de comportamiento de KawTag.

- Productos de Super Admin: la ficha muestra la venta por escaneo y las acciones disponibles. El inventario incluye el formulario de activadores, por correo verificado, con retirada de permiso.
- KawMed: selección de un código MED del inventario y control de venta en la ficha Master MEDM recuperada. Ambos conservan su inventario nativo.
- QR/NFC pendiente: el Super Admin y el agente autorizado pueden confirmar **Habilitar para venta** en el enlace público de Kawlink, en la entrada directa de App y en las pantallas MED/MEDM. La confirmación mantiene el enlace y permite que el comprador continúe en su propio dispositivo. En compradores se conserva el aviso de producto pendiente.
- Bloqueo comercial: Super Admin puede volver a bloquear una habilitación de un dispositivo que sigue sin vincular. Se preservan las asociaciones vigentes y los Masters Link con propietario activo asignado al patrocinador. El bloqueo y el evento se escriben en una transacción. La migración aditiva 0163 registra la acción y conserva la auditoría anterior.
- El runner `scripts/run-preview-kaw-gate-03.sh SHA` usa el commit remoto exacto y un checkout limpio. Requiere 0161/0162 en Preview, respalda D1 localmente, publica App/Web en ramas aisladas, aplica solo 0163 y apunta el Worker de Preview a los dos deployments inmutables. Comprueba que el JS de ambos dominios coincide con los builds locales. Si falla después de una escritura remota, conservar el recibo y comprobar el estado antes de repetir. Las versiones del Worker se guardan antes y después. Producción y el merge están fuera de este lote.

## QA autenticado

En **Super Admin → Productos**, asignar un activador con correo verificado y comprobar que aparece en la lista. En el QR de un producto de prueba pendiente, probar la vista de comprador y la de Super Admin o activador. Habilitar, recargar como comprador y confirmar que comienza la vinculación. Antes del reclamo, bloquear desde la ficha y comprobar que el aviso vuelve a aparecer. Retirar el permiso de agente y confirmar que su sesión deja de ofrecer la acción. Repetir el bloqueo y la habilitación en un código de prueba KawMed. Los dispositivos que ya tienen dueño deben conservar el acceso. Usar los dominios canónicos de Preview para las sesiones.

Evidencia local: pruebas HTTP GATE-01/02/03 con SQLite sintético, TypeScript API y builds Preview de App y Web. QA visual autenticado y ejecución remota del runner requieren la sesión Cloudflare del propietario.

## Ajuste de autorización por correo

Super Admin autoriza o retira un correo aunque todavía no exista una cuenta. El operador solo necesita iniciar sesión por el flujo habitual con ese correo. La API compara el correo de la sesión autenticada con la autorización activa y revalida el permiso al escribir. Crear un perfil o consumir previamente un enlace mágico deja de ser un requisito. Autorizar un correo no crea usuarios ni perfiles. La migración aditiva 0164 conserva las autorizaciones todavía efectivas y mantiene la auditoría anterior. Los nuevos cambios se auditan por correo con actor y fecha. El permiso por correo permite habilitar dispositivos, mientras el bloqueo y el otorgamiento de permisos mantienen la autoridad de Super Admin.

El runner de Preview acepta `--activator-email` para este lote. Verifica 0163 y aplica exclusivamente 0164 sobre D1 Preview. Se mantiene la revisión por SHA y el QA visual en Preview.

## Entrada pública para activadores

Un dispositivo pendiente muestra el aviso público y un enlace discreto **Activar**. Ese enlace abre `/activadores` con producto y código validados. La pantalla ofrece **Soy comprador** y un modal para contactar al vendedor, sin pedir credenciales. El enlace mágico y Google devuelven al dispositivo original en la pantalla del activador. La API revalida la sesión y el permiso comercial antes de habilitar. La sesión autorizada que escanea sigue viendo la acción directa.

El runner admite `--activator-access`, exige 0163 registrada en Preview y aplica únicamente 0164 si aún está pendiente. Se publican App, Web y Worker porque este ajuste incluye la pantalla, el enlace público y la continuación de autenticación. QA físico y OAuth real siguen pendientes de Preview.
