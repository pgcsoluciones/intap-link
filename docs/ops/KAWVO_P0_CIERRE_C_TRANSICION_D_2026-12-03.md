# P0 — Cierre C y transición D (2026-12-03)

Candidato exacto: 6f683817d9d934b7bfec9d783bd7f37eb880d4bd (PR #209 Draft). C1, C2a, C2b-R1 y C2c.2 aceptados por sus recibos originales; no repetir. C2c.2: 15/15, 62 fixtures, 110 tablas, FK0, cero escrituras Prod/Preview, cero envíos. Pendiente validación funcional autenticada; no es aceptación P0.

## Coste y retención — criterio del operador
- Usar exclusivamente el stack y cuenta Cloudflare existentes: recursos incluidos en opciones gratuitas y suscripción actual de USD 5, sin nuevas suscripciones, upgrades, compras ni presupuestos separados. Verificar que nuevos recursos necesarios caben en las cuotas actuales; si no caben, detener esa creación. No certificar coste exacto ni cuota restante sin evidencia de cuenta.
- Reutilizar D1 QA 820ab72e-c7c3-4eab-90a0-0eec7604a1e1. Crear solo recursos indispensables de QA en el mismo stack con autorización de alcance, no autorización de gasto adicional.
- Preservar fixtures/journals privados y recibos sanitizados hasta cerrar QA; limpiar recursos temporales por alcance autorizado tras aceptación. La expiración de sesiones sintéticas 2026-12-08T06:28:00Z es técnica, no fecha contractual de eliminación de recursos. No borrar datos ni evidencias automáticamente.
- No usar datos/cookies reales ni secretos heredados en entorno aislado. Producción y Preview oficial R4-SP congelados hasta reconciliación autorizada.

## D/E — transición directa a Preview funcional
Contrato KAWVO_P0_AUTHORITY_RELEASE_GATE_2026-11-29.md y bitácora P0 30 noviembre pp. 20–21: separar entorno QA del Preview acumulado, coordinar App/API compatibles, origen explícito, D1/R2 QA si necesario, sin crons/rutas oficiales ni servicios externos por defecto. No exponer fixture especial sin control de acceso. API-only es opción técnica, no fase obligatoria independiente. Priorizar App/Web/Worker integrado y validación manual autenticada en navegador/móvil; pruebas mínimas de despliegue, sin repetir controles D1 cerrados. Si se cambia aplicación para permitir QA, gate build específico y CI del SHA resultante. Reconciliar R4-SP antes de intervenir Preview oficial; no merge ni producción hasta aceptación contractual.

## Supersesión
No ejecutar OPS 2bae505a8367c83ab7851fe9df62b0cd97d935c2: autorización de USD 1 y retención fija no aprobadas, sustituidas por este criterio. Ninguna creación Cloudflare se confirma por publicar este documento. Próximo runner debe respetar método habitual y alcance mínimo necesario.
