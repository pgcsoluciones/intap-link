# Kawlink R06 — Lote 15: conflicto de correo en activación Team

Base aprobada en Preview: `cbb8e4912cba21bc704ae4816541b10ffd2b516c` (`fix/kawlink-r06-multiaccount-onboarding`).

## Contrato y alcance

- Una cuenta ordinaria con presentación existente no debe reutilizarse para una asignación Team. Informar que debe utilizar otro correo. La excepción designada es `intapcard@gmail.com`.
- Mantener el flujo corporativo vigente: Master prepara dispositivo, colaborador usa su acceso Team, identidad interna aislada. No convertir ni sobrescribir la presentación previa. Un contacto público heredado del Master no constituye una identidad verificada del colaborador.
- No conceder acceso por coincidencia de correo de contacto. No cambiar cuentas históricas ni consumir códigos o dispositivos rechazados.
- El mismo usuario autenticado no puede crear/vincular un independiente nuevo desde una cuenta Team o patrocinada ordinaria. Se conserva la excepción multicuenta autorizada y el enlace de dispositivos independientes a su presentación existente.

## Cambios

- `team-email-guard.ts`, `team-corporate.ts`: normalizar correo, detectar presentación registrada y correo personal delegado Team, revalidar dentro de la inserción de identidad del lote D1 atómico. El contacto de un nuevo colaborador queda guardado también cuando el Master no tiene fila de contacto.
- `team-join-authority.ts`, `team-v2.ts`: autoridad única de ingreso; eliminar ruta duplicada retirada que reutilizaba el perfil del usuario. No rehabilitar el ingreso directo antiguo.
- `team-browser-authority.ts`, `TeamActivationAuthorityGate.tsx`: mensaje explícito para cuenta autenticada en conflicto.
- `link-activation-modality.ts`, `scan-to-claim.ts`, `index.ts`: impedir mezcla Team/patrocinado con independiente en las activaciones indicadas; revalidar en escritura.
- `sponsored-consent-claim.ts`: revalidar autoridad Link antes de adquirir patrocinado en el lote atómico.
- `test-r06-team-email-guard.mjs`: pruebas de SQL SQLite, rutas del Worker y activación independiente real con fixture.

## Validación y limitaciones

Sin nueva migración, sin cambios en configuración de producción, sin deploy, sin push. Pruebas locales con Node 24.24.0. Se requiere QA autenticado en Preview tras aplicar y desplegar por el operador. El modelo Team actual usa identidad sintética y contacto opcional; **no** equivale a verificación global del correo de acceso de todos los colaboradores. No se cambia el alta de Master, Trial, KawMed, edición de correos ni otras rutas de administración. Una futura identidad verificada transversal requiere contrato y auditoría específicos; no inferir identidad de un contacto público. Los tres checks de texto de `audit-team-browser-authority.mjs` en AdminLogin y el literal de confirmación en `test-p0-activation-confirmation.mjs` ya difieren en la base aprobada; no se relajan sus asserts.

QA: (1) asignar Team con correo de independiente, esperar 409 y código intacto; (2) repetir con correo nuevo autorizado, completar preparación Team y verificar perfil independiente intacto; (3) validar Intapcard, enlace independiente existente y separación de perfiles; (4) validar que el contacto heredado del Master sigue funcionando. No aprobar release por HTTP 200 solamente.
