# KAW-KIT-001 — Gestión y ampliación de kits dinámicos

Aprobación funcional del propietario: 2026-12-08 21:19Z. Base d9b897447d8ca4e79aa7a3b83df04ae84ec9b0ca. Sin autorización de despliegue productivo.

## Alcance
Una presentación, múltiples productos físicos. Destinos presentación, bancos y reseñas. Identificadores permanentes, QR/NFC coherentes. Ampliación por cantidad desde Super Admin sin crear cuenta/perfil. Mis productos visible directamente en menú principal; nombre y ubicación editables por propietario, consulta de código, destino, copiar enlace y descargar QR. Solicitud de ampliación. Estadísticas individuales sujetas a auditoría de infraestructura.

## Compatibilidad y autoridad
Reutilizar intap_artifacts, artifact_activation_codes, artifact_display_identifiers y resolver /l/ existente. No duplicar inventario ni activar otra cuenta. Preservar códigos legacy, Team, patrocinados y controles de publicación. Los prefijos bk-/rs- deben reconciliarse con isPublicCodeShape (actualmente alfanumérico sin guion) y rutas existentes antes de decidir representación pública. No ampliar permisos por defecto. Nombre/ubicación privados; no alteran destino ni código. Super Admin genera y asigna; propietario administra metadatos de sus dispositivos. Migraciones aditivas únicamente si necesarias. KawTag separado.

## Macrolotes
KIT-A: auditoría, contrato, datos, motor y compatibilidad. KIT-B: Super Admin, ampliación, Mis productos, pruebas integrales. KIT-C: Preview, QA propietario, integración exacta, CI, autorización productiva explícita, despliegue y QA final. Resolver observaciones no bloqueantes dentro del lote. No repetir despliegues ambiguos. OPS separados, evidencias y rollback. No tocar Producción durante A/B.

## Auditoría inicial
B2_DYNAMIC_ARTIFACTS_HANDOFF_2026-08-11.md confirma resolución 302 no-store por slug actual. 0027_intap_artifacts.sql confirma inventario, propietario, perfil, estados y secreto de activación separado. artifact-controls.ts contiene suspensión/reactivación/desvinculación y link-current; scan-status.ts contiene puertas de publicación y Team. artifacts.ts restringe formato de public_code. Deben auditarse resolver efectivo, middleware, rutas UI, multicuenta y patrocinados antes de implementar. Implementación funcional desarrollada; aceptación final pendiente de QA Preview.


## Correctivo KIT-R01

- Cada producto nuevo generado por el flujo base incorpora tres enlaces permanentes: principal, BK y RS.
- Los enlaces complementarios derivan del identificador principal y no crean inventario físico adicional.
- BK y RS resuelven dinámicamente el slug vigente del perfil vinculado.
- Los enlaces complementarios no constituyen credenciales de activación.
- Se conserva LINK-FIRST para el producto principal.
- La credencial de activación permanece interna.
- Generación individual y masiva de hasta 100 productos.
- Ampliación administrativa simultánea con cantidades independientes BK y RS.
- El propietario descarga los QR desde las secciones correspondientes.
- Se elimina la solicitud comercial de ampliación desde Mis productos.
- Se protege la vinculación de kits base y ampliaciones mediante guardas SQL.
- Migración aditiva 0156_artifact_base_kits.sql.
- Pruebas HTTP locales: generación, autorización, idempotencia, ampliación y resolución.
- Pendiente: CI del candidato, migración Preview, capacidad D1 remota, QA LINK-FIRST y selección de cuenta activa en interfaz.
- No constituye autorización de merge ni despliegue a Producción.

## Correctivo KIT-R02

- En Super Admin, el código abre la ficha de inventario desde la generación, la ampliación y la lista paginada.
- La ficha recupera los enlaces Principal, BK y RS de los kits base usando el registro persistido. Los productos de ampliación conservan su destino y enlace propios.
- El Excel individual contiene los datos y enlaces del producto. El Excel del lote recupera los integrantes originales del recibo de generación o ampliación en `artifact_kit_requests`, con el estado vigente del inventario.
- Cada enlace de la ficha permite copiarlo, abrirlo y descargar su QR en PNG o PDF vectorial. El PDF usa una página de 50 × 50 mm con un margen blanco de cuatro módulos.
- Las lecturas reutilizan el permiso de inventario de Super Admin y el esquema existente.

## Aclaración funcional del propietario — 2026-12-09

La descarga, copia, impresión y reutilización de los QR BK y RS ya asociados a la cuenta es libre y repetible desde sus respectivas secciones, bajo la autoridad del propietario de la cuenta activa. No constituye ampliación, no consume inventario, no crea códigos ni dispositivos y no requiere autorización administrativa. La ampliación se reserva a productos físicos adicionales con identificadores independientes, asignados por Super Admin. Criterio de aceptación: las descargas repetidas conservan el enlace y no mutan inventario ni asociaciones; se mantiene el aislamiento entre cuentas.

## Evidencia de cierre de controles locales — 2026-12-09

Candidato funcional `095bc1c65968f5fc424dfb08582ba3f7052ff5ec`: CI #1882 success (48356837560); Multicuenta CI #1881 success (48356671544). Se incorporaron pruebas HTTP de recuperación privada antes de publicación, aislamiento, repetición sin mutación de inventario, selección activa, pestaña obsoleta y concurrencia de ampliación. La concurrencia usa SQLite simulado, no certifica D1 remoto. Próxima fase: preparar OPS Preview, verificar migraciones 0155/0156 y capacidad D1, QA autenticado de paneles y LINK-FIRST. No autoriza merge ni producción.
