# P0 — Cierre C y transición D (2026-12-03)

Candidato exacto: 6f683817d9d934b7bfec9d783bd7f37eb880d4bd (PR #209 Draft).
C1, C2a, C2b-R1 y C2c.2 aceptados por sus recibos originales; no repetir. C2c.2: 15/15, 62 fixtures, 110 tablas, FK0, cero escrituras Prod/Preview, cero envíos. No es aún certificación nativa ni aceptación P0.

## Coste/retención (propuesta, aceptación expresa del operador al ejecutar)
- Mantener plan actual, sin contratar servicios ni ampliar cuotas; reutilizar D1 QA 820ab72e-c7c3-4eab-90a0-0eec7604a1e1. En esta etapa crear solo Worker kawvo-p0-qa si no existe; sin Pages/R2/DNS/crons/servicios de pago nuevos. No afirmar coste cero: consumo agregado y plan real se verifican en Dashboard, D1 Metrics y Workers Usage; interrumpir si hay alerta de coste o cuotas. Presupuesto operativo propuesto incremental <= USD 1 para la ventana QA, no es límite de facturación automático; no continuar si requiere ampliación.
- Cloudflare publica 5M lecturas/100k escrituras diarias en D1 Free, 5 GB compartidos; Paid incluye 25 mil millones lecturas, 50 millones escrituras y 5 GB mensuales, exceso según tarifas. Workers Free 100k solicitudes/día compartidas. Los 62 fixtures no equivalen a filas facturadas. Fuente: https://developers.cloudflare.com/d1/platform/pricing/ y https://developers.cloudflare.com/workers/platform/pricing/.
- Retener fixtures, evidencias y recursos hasta completar QA funcional, máximo inicial 2026-12-08T06:28:00Z (expiry sintética). Gate QA expira automáticamente en esa fecha. Si se necesita extender, nueva autorización; no renovar automáticamente. Al terminar, deshabilitar acceso y aprobar limpieza específica de recursos QA; no borrar DB ni journals sin verificación y autorización. Conservar recibos sanitizados en GitHub y journals privados en Mac, nunca publicar tokens.
- No usar datos/cookies reales ni proveedores externos. Producción y Preview oficial congelados.

## D — Host-safe
Primero Worker QA API-only, módulo protector de acceso por secreto aleatorio, allowlist GET mínima, hostname exacto, expiración; sin cron ni rutas oficiales. En el mismo comando de creación: comprobar nombre ausente, binding D1 exacto, confirmar configuración y smoke nativo de identidad. Sin pruebas C repetidas. No habilitar acceso público a fixtures sin gate.
Siguiente: App/Web QA con origen explícito, selector de activación parametrizado por build exclusivamente QA, same-origin API, control de acceso para navegador, nueva CI si cambia aplicación. No usar .env.preview ni frontdoor oficial sin override. Las pruebas funcionales autenticadas (móvil/escritorio, Team, QR/NFC, PWA) ocurren allí antes de aceptar P0. No afirmar que el Worker API-only es el Preview funcional.
