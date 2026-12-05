# R4 UX R3 · Promoción de App y Web a Preview compartido

Candidato `5ca195412f57f8754cdad42a5b21a046b131ed6b`. [CI del candidato](https://github.com/pgcsoluciones/intap-link/actions/runs/47476379869). Stage acreditado por `R4_UX_R3_STAGE_APP_WEB_PASS` y [carga Web en Linux](https://github.com/pgcsoluciones/intap-link/actions/runs/47555955205). El propietario autorizó activar App y Web de este candidato en Preview compartido.

| Superficie | Deployment Pages | Origen candidato | Bundle |
| --- | --- | --- | --- |
| App | `9cbed209-87d0-4afa-8e31-1ad1d6be6f13` | `https://9cbed209.intap-web2.pages.dev` | `index-D_cDTOmj.js` |
| Web | `dfcb16fd-0802-4697-a0f4-7d9014835f02` | `https://dfcb16fd.intap-link.pages.dev` | `index-C_znIRET.js` y `KawvoTrial-FXVqDVGs.js` |

El Worker `intap-api-preview` parte del despliegue `cb303b3e-8b0b-458d-a9c1-91dce37eb6fa` con la versión `264fa91b-3246-4fb4-bed8-d85825b23d54` al 100 %. Esa versión es el punto de reversión. Su módulo conserva SHA-256 `ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030`.

Se reutiliza el método JSON recuperado en G7.1 y el transporte de R4, según [el contrato operativo](KAWVO_PREVIEW_APP_PROMOTION_CONTRACT_2026-11-24.md). La adaptación autorizada cambia dos bindings de origen y hereda los otros 37 de la versión activa. El script exige inventario completo, Stage exacto, orígenes vigentes comprobados, módulo y runtime idénticos, marcadores exclusivos para cada POST y verificación de la versión inactiva antes de asignarle tráfico. Los proyectos Pages y el Worker de Producción se comprueban por lectura. Una respuesta ambigua requiere reconciliar antes de cualquier acción adicional.

Criterio técnico de cierre: ID nuevo activo al 100 %, hashes correctos de App, Web y Trial en sus dominios oficiales y comprobaciones de Producción vigentes. QA autenticada y ensayo de reversión permanecen pendientes.
