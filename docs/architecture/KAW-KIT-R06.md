# KAW-KIT-R06 — Inventario universal y distribución
Autorizado por Juan Luis Prince el 2026-12-09. Base main f55b2d1091bd1a2a9cd4f5742cdc3d08a8331467 (PR #221). No equivale a autorización de despliegue sin QA Preview.
## Invariantes
- Un inventario físico y motor KIT; generación exclusiva Super Admin. Modalidades Free, Plus, Med, Team, master patrocinador y beneficiario patrocinado, preservando reglas y series existentes.
- Generar y asignar son operaciones separables. Patrocinador recibe KIT ya fabricados; sus códigos de activación no crean KIT ni inventario. Vincular el dispositivo existente al beneficiario.
- Principal/BK/RS conservan URLs, NFC y códigos físicos. Entitlements, consentimiento, publicación y aislamiento de cuentas no se relajan.
- Contador 200 y aviso físico resueltos según propietario; no reabrir. Preservar R04/R05 y descargas.
## M1
Auditar generadores, resolver público, scopes, perfiles y esquema vigente. Reutilizar intap_artifacts, artifact_base_kits, artifact_display_identifiers, artifact_activation_codes, artifact_kit_requests y asociaciones existentes. Extraer motor común transaccional e idempotente; conservar series y roles. Carpetas administrativas con creación, renombrado, movimiento individual/masivo y eliminación sin borrar dispositivos. Lote original inmutable. Migraciones aditivas solo si necesarias.
## M2
Selector de modalidad y carpeta en Super Admin. Vistas Med y Patrocinio limitadas por autoridad existente; Master solo su inventario. Selección de KIT patrocinados disponibles por código, lote, carpeta, tipo, cantidad y filtros; asignación atómica a patrocinador, sin regenerar. Trazabilidad de generación, clasificación, asignación, entrega registrada, activación y cambios de estado, con actor, fecha, entidad y estado anterior/nuevo; no inferir entrega. Paginación servidor 25/50/100, contadores reales, selección entre páginas y alcance explícito de selección masiva. Descargas autorizadas reutilizan exportadores existentes.
## M3
Adaptar activación y resolución para perfiles Link independientes, patrocinados y Team según auditoría. KawMed conserva su autoridad de activación, serie M y carpetas; su fabricación como KIT de Link queda diferida por decisión del propietario. El onboarding aprobado de Link tiene tres pasos y conserva los perfiles como borrador hasta su publicación explícita. Regularización selectiva e idempotente de legacy sin cambiar códigos ni propietarios. Pruebas de autorización cruzada, concurrencia, rollback, reintentos, publicación, enlaces y descargas, migraciones vacías y sobre baseline. CI y revisión independiente; Preview aislado y QA autenticado por propietario antes de Producción. No tocar producción ni main durante desarrollo.
## Evidencia inicial
En baseline R04 se observó sponsored-code-generation.ts sin inserción en artifact_base_kits; sponsored-consent-claim.ts vincula artifact existente a sponsored_profiles; consulta KIT normal usa profiles. Revalidar en base R05 antes de editar. No afirmar compatibilidad Med/Team sin inspección. Verificar alcance de panel administrativo frente a master y permisos de carpetas.
## Estado
PR #222 contiene el candidato de implementación de M1, M2 y M3. Incluye las migraciones 0155–0159 en `api/migrations` y `api/migrations-preview`, además de las copias de revisión en `docs/releases/kawvo-kit-proposed-migrations`. Ninguna migración remota se ha aplicado. La activación diferenciada usa la clasificación de inventario como guía y deja que la autorización real siga en los validadores existentes; el onboarding independiente guarda borrador privado en tres pasos. El KIT MED continúa diferido y conserva su motor, serie M y carpetas nativas. La CI del commit candidato y el QA autenticado en Preview deben aprobarse antes de integrar o desplegar Producción.

## Carpetas de Super Admin

La migración aditiva `0157_artifact_folders.sql` registra las carpetas y sus miembros. La asignación de carpeta se guarda por producto físico y conserva su lote de fabricación. El listado admite el filtro `folder` y la opción Sin clasificar. Super Admin puede crear, renombrar, eliminar y mover una selección explícita de hasta 500 dispositivos. Eliminar una carpeta libera sus asociaciones y conserva los productos.

Al generar un lote se puede escoger una carpeta. La clasificación se guarda en la misma transacción que el inventario y forma parte del recibo idempotente.

La asignación por códigos a patrocinadores valida el conjunto completo en D1. El lote comercial, las asociaciones y el evento administrativo se guardan juntos. Una selección incompatible se rechaza completa. El selector de stock por modalidad se integra en un cambio posterior.

## Generación y selección de inventario patrocinado

Productos permite generar KIT en la serie patrocinada P, con credencial deshabilitada hasta que se asignen. En Super Admin → Patrocinadores, el selector lista los KIT base P sin titular, perfil ni patrocinador, con filtros por código y carpeta, paginación y selección entre páginas. La API valida el conjunto dentro de la transacción y habilita la credencial interna únicamente para los productos asignados. El flujo de vinculación manual existente sigue disponible. La modalidad estándar conserva los recibos anteriores. Los perfiles y los destinos específicos de cada modalidad siguen su propio flujo de QA.

Los enlaces BK y RS de un KIT patrocinado resuelven al perfil publicado del beneficiario asociado al dispositivo. La resolución comprueba que coincidan el titular, el dispositivo y el patrocinador. El enlace principal conserva el flujo de escaneo y activación patrocinada.

## Filtro de lote de fabricación

En Productos y en el selector de KIT para Patrocinadores, escribe el código físico o público de cualquier integrante del lote. El filtro consulta el recibo de generación original y se combina con carpeta, tipo, disponibilidad y paginación. Los recibos de ampliación y los lotes comerciales de asignación tienen un propósito distinto y quedan fuera de este filtro. Los productos históricos sin recibo de generación siguen accesibles por su código individual.

La ficha de Producto muestra la creación y activación cuando existe una fecha registrada, y las asignaciones respaldadas por auditoría con su operador y lote comercial. Los eventos no se reconstruyen a partir de estados actuales. El registro de entrega, clasificación y cambios de estado se incorpora por separado.

## Clasificación comercial y trazabilidad de distribución

Migración aditiva 0158. Free, Plus y Team identifican el destino comercial del stock, sin conceder derechos de plan ni membresía. Se conserva el flujo de activación vigente y la serie L; patrocinado permanece en serie P. Modalidad filtrable y visible en ficha y Excel. Las clasificaciones históricas no se infieren. Los eventos de clasificación, movimiento de carpeta, entrega física expresamente confirmada y cambios de estado por Super Admin registran operador, fecha y valores anteriores/nuevos. La entrega es idempotente, no altera credenciales ni activa el perfil. No se reconstruye entrega histórica. Los cambios de estado usan una guarda de concurrencia y una transacción. MED y Master Patrocinador requieren integración con sus autoridades propias; no se fabrican códigos de activación ordinarios bajo esas etiquetas.

El flujo directo de venta de Super Admin → Patrocinadores reutiliza la persistencia de KIT común, numeración P, recibo de fabricación, clasificación y auditoría de asignación en la misma transacción. Su reintento recupera el mismo lote desde la solicitud guardada en sesión. El Master distribuye los productos existentes, sin fabricar inventario adicional.

El beneficiario administra su KIT físico desde Inicio del panel patrocinado y el panel anterior. El endpoint privado exige perfil exacto, titular, asociación activa, contexto multicuenta y correspondencia de patrocinador. Permite nombre/ubicación privados y reutilizar enlaces y QR, sin emitir códigos nuevos ni modificar destinos.

La asignación manual de códigos no puede reclasificar stock nuevo Free, Plus, Team o estándar como patrocinado. Se conserva el flujo de inventario histórico sin clasificación y se exige disponibilidad del conjunto completo.

El KIT Master se fabrica para un patrocinador concreto desde su ficha en Super Admin, con serie P, clasificación sponsor_master y recibo original; la generación repetida recupera el mismo Master existente y no genera beneficiarios. Los enlaces BK/RS del Master nuevo solo resuelven si el patrocinador conserva la asociación exacta, su perfil Master está publicado y el propietario tiene membresía activa. No se retrofabrica inventario histórico. Productos enlaza directamente a los gestores Master y KawMed. MED conserva por ahora su motor de acceso y serie M; no se representan sus códigos como KIT de Link sin una asociación compatible.

El gestor KawMed lista códigos independientes y patrocinados con paginación de servidor (7 por página en UI, máximo 100 por petición), totales reales, búsqueda por código físico o de acceso, médico, lote, programa y patrocinador. Conserva el contrato de listado anterior para consumidores existentes y ofrece fichas móviles sin la tabla ancha. Se mantiene la autoridad de activación MED y su propia serie; integrar fabricación universal de MED sigue pendiente.

Con 0159, KawMed utiliza las mismas carpetas comerciales mediante una asociación separada a medical_access_codes; conserva la identidad M y las credenciales nativas. Selección entre páginas, creación, filtro, asignación al generar y movimiento en bloque con auditoría de operador y carpeta anterior/nueva. Eliminar carpeta conserva todos los códigos y registra la desvinculación. El uso público de enlaces KIT de Link en MED sigue pendiente de integración específica de su resolver y destinos válidos.


## M3-A — Diseño de integración MED (pendiente de implementación)

Auditoría del candidato a3ee9b8: baseKitRecords escribe exclusivamente registros dependientes de intap_artifacts; 0156 y 0158 tienen FK a esa tabla y 0158 no admite MED. El POST de lotes MED conserva medical_access_codes, medical_display_identifiers, medical_code_batches y sus carpetas, con serie M y máximo vigente de 500. No insertar un artefacto Link ficticio ni cambiar las credenciales MED para satisfacer esas FK.

Propuesta técnica a validar: separar la identidad física nativa de la representación común del KIT mediante una asociación tipada y única; conservar la autoridad de cada resolver. Extraer la fabricación compartida sin convertir el código de acceso MED en un código Link. La asociación y el recibo deben persistirse en la misma transacción que la fabricación nativa, con reintento idempotente y rechazo de solicitudes incompatibles. Mantener la numeración M y los lotes históricos; no retrofabricar automáticamente. Los destinos complementarios MED deben definirse según las capacidades reales del perfil médico, sin exponer datos privados ni inventar equivalencias BK/RS.

Criterios de aceptación: fabricación independiente y patrocinada MED, unicidad concurrente, rollback completo, reintento sin duplicados, preservación de códigos históricos, aislamiento entre patrocinadores, resolución pública condicionada a publicación y autoridad nativa, descarga autorizada y compatibilidad con Link R04/R05. Probar migraciones sobre baseline y base vacía. No aplicar migraciones remotas ni integrar main antes del QA autenticado. Este apartado documenta diseño y riesgos; no acredita implementación ni CI nueva.


## Decisión del propietario — 10 diciembre 2026 (prevalece sobre M3-A)
KIT MED queda diferido a una fase futura y no bloquea R06. Mantener activación MED nativa, serie M, patrocinadores y carpetas existentes. No exigir BK/RS ni Google Reviews para MED; evaluar en el futuro un sistema propio de evaluación de atención médica. Antes de integrar R06, retirar o aislar los cambios experimentales MED posteriores a a3ee9b8, incluida la dependencia de 0160 en fabricación, verificando el diff y conservando las mejoras anteriores. Continuar activación diferenciada Link y onboarding de tres pasos; QA autenticado Preview obligatorio. No aplicar migraciones remotas ni desplegar producción por esta decisión.
