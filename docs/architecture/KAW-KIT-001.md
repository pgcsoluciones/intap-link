# KAW-KIT-001 — Gestión y ampliación de kits dinámicos

Aprobación funcional del propietario: 2026-12-08 21:19Z. Base d9b897447d8ca4e79aa7a3b83df04ae84ec9b0ca. Sin autorización de despliegue productivo.

## Alcance
Una presentación, múltiples productos físicos. Destinos presentación, bancos y reseñas. Identificadores permanentes, QR/NFC coherentes. Ampliación por cantidad desde Super Admin sin crear cuenta/perfil. Mis productos visible directamente en menú principal; nombre y ubicación editables por propietario, consulta de código, destino, copiar enlace y descargar QR. Solicitud de ampliación. Estadísticas individuales sujetas a auditoría de infraestructura.

## Compatibilidad y autoridad
Reutilizar intap_artifacts, artifact_activation_codes, artifact_display_identifiers y resolver /l/ existente. No duplicar inventario ni activar otra cuenta. Preservar códigos legacy, Team, patrocinados y controles de publicación. Los prefijos bk-/rs- deben reconciliarse con isPublicCodeShape (actualmente alfanumérico sin guion) y rutas existentes antes de decidir representación pública. No ampliar permisos por defecto. Nombre/ubicación privados; no alteran destino ni código. Super Admin genera y asigna; propietario administra metadatos de sus dispositivos. Migraciones aditivas únicamente si necesarias. KawTag separado.

## Macrolotes
KIT-A: auditoría, contrato, datos, motor y compatibilidad. KIT-B: Super Admin, ampliación, Mis productos, pruebas integrales. KIT-C: Preview, QA propietario, integración exacta, CI, autorización productiva explícita, despliegue y QA final. Resolver observaciones no bloqueantes dentro del lote. No repetir despliegues ambiguos. OPS separados, evidencias y rollback. No tocar Producción durante A/B.

## Auditoría inicial
B2_DYNAMIC_ARTIFACTS_HANDOFF_2026-08-11.md confirma resolución 302 no-store por slug actual. 0027_intap_artifacts.sql confirma inventario, propietario, perfil, estados y secreto de activación separado. artifact-controls.ts contiene suspensión/reactivación/desvinculación y link-current; scan-status.ts contiene puertas de publicación y Team. artifacts.ts restringe formato de public_code. Deben auditarse resolver efectivo, middleware, rutas UI, multicuenta y patrocinados antes de implementar. Sin cambios funcionales todavía.
