# R4 UX R3 · Promoción de App y Web a Preview compartido

Candidato `5ca195412f57f8754cdad42a5b21a046b131ed6b`. [CI del candidato](https://github.com/pgcsoluciones/intap-link/actions/runs/47476379869). Stage acreditado por `R4_UX_R3_STAGE_APP_WEB_PASS` y [carga Web en Linux](https://github.com/pgcsoluciones/intap-link/actions/runs/47555955205). El propietario autorizó activar App y Web de este candidato en Preview compartido.

| Superficie | Deployment Pages | Origen candidato | Bundle |
| --- | --- | --- | --- |
| App | `9cbed209-87d0-4afa-8e31-1ad1d6be6f13` | `https://9cbed209.intap-web2.pages.dev` | `index-D_cDTOmj.js` |
| Web | `dfcb16fd-0802-4697-a0f4-7d9014835f02` | `https://dfcb16fd.intap-link.pages.dev` | `index-C_znIRET.js` y `KawvoTrial-FXVqDVGs.js` |

El Worker `intap-api-preview` parte del despliegue `cb303b3e-8b0b-458d-a9c1-91dce37eb6fa` con la versión `264fa91b-3246-4fb4-bed8-d85825b23d54` al 100 %. Esa versión es el punto de reversión. Su módulo conserva SHA-256 `ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030`.

Se reutiliza el método JSON recuperado en G7.1 y el transporte de R4, según [el contrato operativo](KAWVO_PREVIEW_APP_PROMOTION_CONTRACT_2026-11-24.md). La adaptación autorizada cambia dos bindings de origen y hereda los otros 37 de la versión activa. El script exige inventario completo, Stage exacto, orígenes vigentes comprobados, módulo y runtime idénticos, marcadores exclusivos para cada POST y verificación de la versión inactiva antes de asignarle tráfico. Los proyectos Pages y el Worker de Producción se comprueban por lectura. Una respuesta ambigua requiere reconciliar antes de cualquier acción adicional.

Criterio técnico de cierre: ID nuevo activo al 100 %, hashes correctos de App, Web y Trial en sus dominios oficiales y comprobaciones de Producción vigentes. QA autenticada y ensayo de reversión permanecen pendientes.

## Cierre de Preview · 2026-12-05

- **Activación PASS.** El recibo del operador `R4_UX_R3_PREVIEW_ACTIVE_PASS` registra la versión `6905464c-64f5-4dcd-8683-03e1f57a3421` al 100 % y el deployment `9b6ff1cf-a489-484e-b75c-0976b7ffb206`. Confirma 37 bindings heredados, módulo con el hash registrado arriba, Producción intacta y cero escrituras de base de datos durante la promoción.
- **Verificación técnica PASS.** Los hashes de App, Web y Trial obtenidos de los dominios oficiales de Preview coinciden con el candidato. La CI del SHA exacto terminó correctamente.
- **QA autenticada PASS según el operador.** Juan Luis confirmó que realizó las pruebas solicitadas y que todas pasaron. Los recorridos solicitados fueron el acceso a Contacto y el retorno al panel, la confirmación o cancelación al publicar y despublicar, y el retorno a la revisión de Trial después de guardar WhatsApp. La confirmación es global y no incluye un desglose por modalidad.
- **Producción.** La promoción a Producción requiere autorización y verificación separadas. Se conserva la versión anterior como referencia de reversión. El ensayo de reversión sigue pendiente.
