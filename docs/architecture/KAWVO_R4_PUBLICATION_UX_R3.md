# Kawvo R4 UX R3 · Contacto y publicación

Base funcional de Preview `508be45988a8daa5bd4a3c27fd23f6ad01a5db28`. Rama de QA `qa/kawvo-r4-publication-ux-r3-2026-12-05`.

| Modalidad | Recorrido |
| --- | --- |
| Patrocinado y Master Kawlink | Comparten el recorrido de publicación validado en Preview. La acción de completar datos abre el campo pendiente y respeta los requisitos de cada rol. |
| Free y Team | La preparación para publicar consulta la respuesta de `/me`. Contacto tiene un acceso directo cuando el permiso y la disponibilidad del módulo lo permiten. Guardar o volver desde contacto devuelve al panel de origen. Publicar y despublicar requieren confirmación. |
| Paid | La publicación requiere confirmación y muestra el resultado junto a la acción. El editor de contacto tiene entrada y vuelta desde el panel. |
| Trial | La revisión cede el espacio al editor y vuelve al cerrarlo. Un WhatsApp real habilita el paso de contacto aunque el teléfono siga siendo el de ejemplo. La publicación guarda el borrador y muestra el resultado. |
| KawMed y Master KawMed | Cuando falta contacto, el acceso lleva al teléfono del perfil profesional. La confirmación existente conserva los requisitos médicos. |

El cambio abarca App y la pantalla Trial de Web. Las llamadas de guardado y publicación usan los endpoints existentes. La API, los permisos, los requisitos de publicación en el servidor y el esquema permanecen iguales.

## Verificación local

Compilaciones App y Web en modos Preview y Producción. Chromium con respuestas simuladas comprobó en Free a 320 px la entrada a contacto, el guardado y retorno, la cancelación sin escritura, el rechazo, el reintento, la publicación y la despublicación. En Trial a 1280 px comprobó el retorno a la revisión tras completar WhatsApp y un único envío de publicación.

Pasaron los contratos de continuidad R4, preparación patrocinada con Worker local, cuenta activa, Multicuenta y Free Demo. Los contratos históricos de agenda Free, expiración Trial, navegación KawMed y alcance G3.4 reproducen sus fallos en el commit previo de la misma rama `c77f3adde4fe9ff0bb9c6dc0c8e76c2e6b82a105`.

Quedan pendientes CI del SHA candidato y QA autenticada en Preview con las modalidades afectadas. Para verificar el candidato en Preview hace falta servir ambos bundles, App y Web. La rama conserva el código anterior como punto de recuperación.
