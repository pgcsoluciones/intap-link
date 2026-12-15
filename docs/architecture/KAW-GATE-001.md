# KAW-GATE-001 — Contrato de proyecto y bitácora: activación comercial de enlaces dinámicos

Fecha: 2026-12-15 (UTC; 14 de diciembre en Santo Domingo).
Responsable propietario: Juan Luis Prince. Repositorio: pgcsoluciones/intap-link.
Base auditada: 375afcaaac59fbdfcf411e517adbf644f1562b61.
Rama aislada: feature/kaw-gate-001-sale-enablement.
Estado: contrato documentado por orden del propietario; auditoría parcial, implementación y QA pendientes. No constituye autorización de despliegue.

## 1. Mandato y límites
Separar fabricación de habilitación comercial. El enlace dinámico permanente debe pasar un control antes de comenzar su recorrido natural de activación. Una vez autorizado, continúa exactamente por su modalidad vigente. No reconstruir onboarding, identidad, planes, permisos, LINK-FIRST, R06, ni destinos. R06 está aprobado y en producción según el propietario; no se reabre. No cambiar QR, NFC, public_code ni URL permanente. La habilitación no crea perfiles, no concede membresía, no asigna plan ni sustituye autenticación. No pedir datos del comprador: modelo al portador sujeto a las reglas de modalidad. Habilitar al entregar, no al fabricar. No confundir habilitación con propiedad o publicación.

## 2. Política temporal y compatibilidad
Política recuperada en la conversación: creados hasta 30 noviembre 2026 exentos; desde 1 diciembre 2026, no vinculados, requieren habilitación; nuevos dispositivos nacen bloqueados. Los ya vinculados mantienen su comportamiento, incluso si fueron creados después del corte. Usar created_at original, nunca updated_at, impresión o entrega. Precisar zona horaria del corte antes de ejecutar migración (D1 usa timestamps UTC; no asumir equivalencia con medianoche dominicana). BK/RS dependen del principal; ampliaciones ya vinculadas se preservan. No aplicar habilitación indiscriminada a inventario heredado. Entregados después del corte sin vincular: clasificar por evidencia de entrega y preparar habilitación controlada; si no hay evidencia, revisión del propietario antes de lanzamiento. Fechas inválidas o asociaciones contradictorias: inventariar, no resolver por suposición. No bloquear clientes actuales. Confirmar alcance de códigos médicos nativos y masters antes de modificar sus rutas: su inclusión fue propuesta técnica, no autorización para ampliar el proyecto.

## 3. Referencia KawTag (no copiar arquitectura)
Repositorio pgcsoluciones/kawtag, árbol inspeccionado a16a17a21c96895bbbeb6e85a63fac2e32eeb732.
- api/migrations/0017_sale_enable.sql: devices.sale_enabled default 0 y activation_agents(account_id, granted_by, granted_at).
- api/src/devices/sale-enable.ts: GET /activation/gate, POST /activation/enable, GET/POST /admin/activation-agents. Permisos verificados también en escritura, identidad por correo verificado, auditoría condicionada al cambio, reintentos idempotentes. Autorizaciones nominativas vigentes no se anulan silenciosamente.
- app/src/activation/PlateGate.tsx y ActivationAgents.tsx; tests/g3/sale-control.test.mjs y sale-control-ui.test.mjs; docs/HABILITACION_PLACAS_POR_ESCANEO.md.
- KawTag bloquea disponibles heredadas; Kawlink aplica corte temporal distinto. Su contrato documenta riesgo al portador y preservación de placas activas. No se ha verificado aquí su despliegue.

## 4. Auditoría Kawlink
intap_artifacts: id, public_code único, product_type, status (unassigned, available, activated, suspended, revoked), owner_user_id, profile_id, activated_at, created_at, updated_at. Migración 0027_intap_artifacts.sql. artifact_activation_codes: hash secreto, estados active/used/revoked, expiración, intentos. Una credencial activa no prueba venta. No existe sold en estados principales; available tampoco prueba ausencia de venta.
artifact_activation_intents y artifact_activation_claims: inicio, consumo y confirmación de escaneo. scan-to-claim.ts usa batch con guardas de propiedad, estado e intención. Conservarlas y comprobar concurrencia real.
artifact_base_kits (0156_artifact_base_kits.sql), artifact_display_identifiers, artifact_inventory_events, artifact_kit_requests: identidad, kit, trazabilidad e inventario existente. Revisar evidencia de entrega R06 sin cambiar su semántica.
team_link_codes: active/expired/disabled/used; team_workspaces, team_members. Código de vinculación no equivale a dispositivo físico.
sponsor_artifacts: available/activated/inactive; sponsored_profiles: draft/published/suspended; sponsor_tenants, sponsor_members, sponsor_batches. Conservar autoridad, consentimiento y asociación.
medical_access_codes y medical_sponsor_masters: identidad nativa separada; medical_profiles draft/active/inactive. No fabricar registros Link ficticios. Alcance médico pendiente de ratificación.
Fuentes inspeccionadas: api/src/artifacts.ts, index.ts, scan-to-claim.ts, sponsored-scan.ts, sponsored-consent-claim.ts, team-v2.ts, medical-access-codes.ts, kit-destinations.ts; web/src/components/ArtifactLinkResolver.tsx y sponsored/SponsoredAwareArtifactResolver.tsx. scan-status.ts y SuperAdminArtifacts.tsx son puntos de integración identificados; completar lectura de rutas y componentes antes de editar.

## 5. Superficie de protección
Rutas con prefijo /api/v1:
- POST /public/artifacts/scan/status y /scan/start; GET /me/artifacts/scan/pending; POST /me/artifacts/scan/confirm.
- GET /public/artifacts/:publicCode/resolve; POST /public/artifacts/identify.
- POST /public/team/code/inspect-v2 y demás rutas efectivas de reserva/vinculación (inventario final pendiente).
- POST /me/sponsored-profile/claim y /me/sponsored/master-claim.
- Si se ratifica alcance médico: GET /public/kawmed/claim/:code, GET /me/kawmed/claim-check/:code, POST /me/kawmed/claim y rutas master correspondientes.
- Enumerar todas las escrituras de asociación y rutas alternativas, incluidas rutas directas, antes de implementar. No reactivar endpoints retirados.
El control público precede la selección de modalidad. La API debe validar también inicio y confirmación; no confiar en navegador, localStorage ni parámetros del cliente. Revalidar permiso y elegibilidad dentro de escritura atómica; no dejar perfiles huérfanos ante carreras. No interferir con redirecciones ya vinculadas, suspensiones, revocaciones ni permisos vigentes.

## 6. Modalidades
Independiente/Free y Plus: control previo, recorrido y derechos intactos. Team: solo Super Admin genera/asigna códigos Team al Master conforme al contrato vigente; colaboradores usan mecanismo existente; no cambiar autoridad de vinculación. Patrocinado: experiencia Free/independiente con condiciones de patrocinio, mantener su implementación nativa y consentimiento; no inventar selector adicional. Master patrocinador: preservar autoridad específica. BK/RS: destinos derivados, no credenciales independientes; comprobar principal sin romper destinos. Ampliaciones vinculadas: exentas de nueva activación. KawMed: adaptación únicamente si se confirma alcance de sus enlaces nativos.

## 7. Modelo propuesto (no DDL definitivo)
Estado comercial separado de status: pendiente, habilitado; condiciones derivadas exento por antigüedad y ya vinculado. Campos candidatos sale_enabled, sale_enabled_at, sale_enabled_by, sale_enable_note opcional. Relación de agentes vinculada a identidad autenticada existente, correo verificado y no ambiguo; reutilizar auditoría y permisos actuales. Migración aditiva, default seguro para nuevos, clasificación de legado basada en evidencia; no regenerar enlaces. No registrar comprador. Identificar última migración, restricciones y mecanismos de rollback antes de asignar número. No aplicar D1 remota sin autorización.
Super Admin: habilitar individual/lote, otorgar/retirar permiso de agente. Agente: habilitar individual por escaneo dentro de alcance autorizado, sin acceso administrativo general, sin autoasignación ni acceso a datos ajenos. Master Team/propietario: sin permiso comercial salvo autorización expresa; mantienen derechos actuales. Retirar permiso de agente impide nuevas habilitaciones, no desactiva dispositivos ya entregados. Alcance de agente y reversión de habilitación de dispositivo no definidos: no implementar facultades adicionales por inferencia.
Registrar actor, fecha, dispositivo, acción, nota opcional y resultado; idempotencia y control de carreras, permisos comprobados al escribir.

## 8. UX móvil
Cliente bloqueado: mensaje claro «Tu dispositivo aún no está habilitado», contacto con vendedor/soporte, sin botón que inicie activación. Activador autenticado: escanea mismo QR/NFC, identifica dispositivo, confirma «Habilitar para venta», recibe confirmación y cliente continúa recorrido vigente. No pedir correo del comprador, PIN extra ni segundo desbloqueo. Sin sesión: autenticación existente para vendedor. No exponer datos privados.
Super Admin: reutilizar inventario existente con estado comercial y de activación, búsqueda código/lote/dispositivo, actor y fecha, selección individual/colectiva. Antes de acción colectiva mostrar alcance exacto y confirmar; servidor valida selección y cambios concurrentes. Gestión de agentes por correo y retirada de permiso. Mobile-first 320/360/390/430, sin scroll horizontal. Bocetos de conversación eran demostraciones, no pantallas implementadas.

## 9. Riesgos y aceptación
- Legado y entregados: clasificación previa y reconciliación; preservar perfiles activos, drafts vinculados, Team, patrocinados y destinos BK/RS.
- Bypass: llamadas directas a API, URL manual, sesión antigua, manipulación cliente; bloqueo servidor.
- Concurrencia: dos compradores, dos activadores, retirada de permiso concurrente, reintento; una sola asociación válida, sin huérfanos ni auditoría duplicada.
- Agente sin permiso/revocado, usuario normal, Master sin autorización: denegados; agente no obtiene rol admin.
- Fechas: antes, justo en y después del corte; fechas anómalas; vinculados posteriores.
- Habilitación colectiva: alcance explícito, mezcla de elegibles/no elegibles, cambios entre vista y confirmación; sin afectar terceros.
- QR/NFC: misma URL antes/después, no reimpresión. Suspensión/revocación conservadas. Pruebas de regresión de R06 solo como protección, no reabrir su desarrollo.
- Riesgo al portador: tras habilitar, quien tenga enlace puede intentar reclamar antes del comprador; habilitar en entrega.
- Pruebas unitarias, integración D1 local, concurrencia, UI móvil, builds/CI; QA autenticado real en Preview antes de producción. Distinguir pruebas locales de D1 remota.

## 10. Lotes
GATE-00: auditoría de solo lectura, contrato, inventario de rutas y clasificación real. Estado: parcial; siguiente prioridad consulta D1 solo lectura (agregados, sin PII), identificar tablas/columnas y corte.
GATE-01: persistencia, autoridad, auditoría, migración local compatible.
GATE-02: control de entrada y guardas de asociación por modalidad.
GATE-03: interfaz pública, vendedor, Super Admin y agentes.
GATE-04: pruebas seguridad/concurrencia/regresión y builds.
GATE-05: Preview autorizado, QA físico y autenticado.
GATE-06: promoción explícita por SHA, backup/recuperación, migración y comprobación posterior según contrato vigente.
Cada lote: ID, rama/base/HEAD, problema, objetivo, archivos/capas/endpoints/tablas/permisos/migraciones permitidos, exclusiones, aceptación, pruebas y recuperación. Agrupar trabajo, no detener por controles no bloqueantes. No mezclar R06 ni cambios estructurales ajenos.

## 11. Método híbrido y bitácora
Propietario ejecuta comandos autenticados de Cloudflare y QA; agente prepara código, pruebas, comandos exactos y verifica resultados. Local: $HOME/Desktop/intap-link-universal-bilingual-audit; rama anterior feature/kaw-kit-r06-universal-inventory limpia y HEAD igual a base auditada. Remoto github; origin histórico local. Node instalado pero no estaba en PATH; se recuperó con $HOME/.nvm/versions/node/v24.12.0/bin (npm 11.6.2, Wrangler disponible según diagnóstico). No reinstalar ni repetir diagnóstico sin motivo. Primeros comandos fallaron por PATH y salida temprana de inicialización NVM; corregidos. Se descartó propuesta de repetir pruebas R06 al aclarar propietario el objetivo. No se ejecutaron esas pruebas en esta etapa.
Gobernanza AGENTS.md, CLAUDE.md, README.md, .agent/rules/reglasclaras.md y contratos/nested AGENTS aplicables. No escribir main, merge, despliegue ni migración remota sin autorización. Verificar automatismos antes de push; workflows GitHub inspeccionados: deploy manual, quality en PR/main; configuración externa Pages no verificada. No iniciar despliegue. Mantener separación Preview/Producción y recibos exactos.
Al cierre documental: no cambios de código, no migraciones, no QA nuevo, no despliegue. Solo rama y contrato documental. No confundir aprobado, implementado, integrado, desplegado y probado.

## 12. Decisiones y pendientes reales
Ratificar zona horaria del corte y tratamiento de entregados posteriores sin evidencia; determinar alcance médico/master nativo y alcance de agentes si se requiere restricción adicional. No pedir al propietario datos obtenibles del repo. No volver a solicitar decisiones ya acordadas salvo contradicción concreta. Clasificación de producción todavía no ejecutada; preparar SELECT de solo lectura con esquema verificado. Completar rutas de bypass y autoridad antes de DDL. No declarar auditoría cerrada ni seguridad validada hasta obtener evidencia.

## 13. Decisión ejecutada en GATE-01

El propietario autorizó Kawlink y KawMed con persistencia nativa separada, corte `2026-12-01T04:00:00Z` y clasificación pendiente de los 42 candidatos Kawlink hasta su habilitación comercial. La equivalencia horaria y el estado de los candidatos sustituyen las decisiones pendientes de las secciones anteriores. El lote local, la auditoría de rutas y la asignación de guardas a GATE-02 se registran en [GATE-01](../handoffs/KAW-GATE-001-GATE-01-2026-12-15.md).

## 14. Implementación de GATE-02

Las rutas de ingreso y los lotes de asociación consultan el estado de GATE-01 a través de las vistas de cada producto. La migración `0162` preserva los Masters Link con vínculo histórico exacto y deja sujetos a habilitación sus futuros reemplazos. Los comandos de pruebas y prerrequisitos del Worker quedan en [GATE-02](../handoffs/KAW-GATE-001-GATE-02-2026-12-15.md).
