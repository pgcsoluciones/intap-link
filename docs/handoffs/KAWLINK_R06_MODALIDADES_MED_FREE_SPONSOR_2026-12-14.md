# R06 — protección parcial entre Free, KawMed y Patrocinado

Base `7d69af74163375553e8f3755bd73976271ee757a`. Team: el correo de contacto no es identidad de acceso y no se modifica en este lote.

Se impide activar Free desde una sesión ordinaria con perfil médico existente, en prevalidación y al escribir el perfil/dispositivo. Se impide activar Patrocinado desde una sesión ordinaria con perfil médico existente, en autoridad y al insertar el perfil en el lote D1. La excepción multicuenta autorizada sigue su lógica existente. Las restricciones existentes contra Link y Patrocinado se conservan.

Pruebas locales: Worker y SQLite con datos sintéticos, incluido conflicto médico concurrente en Free y SQL real de inserción patrocinada, selección Intapcard, TypeScript y dry-run del Worker. No hay migraciones. No se cambiaron Team ni datos remotos. No hay QA autenticado ni despliegue.

Limitaciones: no se certifica exclusividad global. El flujo KawMed realiza comprobación y escritura en pasos separados; una activación simultánea puede competir. Auditar y corregir concurrencia de KawMed y otras rutas de creación/cambio de identidad antes de cerrar el requisito. La excepción de producción, verificación OTP real, integridad y datos históricos requieren QA específico. La prueba SQLite de patrocinio no reemplaza D1 remoto ni prueba toda la ruta HTTP.
