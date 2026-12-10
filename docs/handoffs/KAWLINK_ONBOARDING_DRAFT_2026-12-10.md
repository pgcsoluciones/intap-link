# Kawlink: continuidad del borrador físico

Base: `aa38c06af941439253ef182648b838de2aa73782` en `feature/kaw-kit-r06-universal-inventory`.

El onboarding físico conserva la marca de avance de tres pasos. Al completar el flujo, AdminGuard evita la recuperación del constructor Free anterior, que podía materializar datos de ejemplo sobre la información ingresada. Los perfiles con flujo físico interrumpido regresan al paso guardado. Esto no reconstruye datos que ya hayan sido reemplazados antes de esta corrección.

El primer paso usa los módulos Free existentes de ubicación y botones de contacto, y el normalizador de teléfono del panel. Los recortes de avatar, portada y portafolio usan ImageCropModal. Antes de actualizar el progreso, el cliente vuelve a leer la plantilla del perfil para conservar campos modificados por otros módulos; la escritura final no publica el perfil.

La multicuenta `intapcard@gmail.com` conserva sus controles. El selector bloquea un segundo perfil Free/Link existente; el backend selecciona perfiles por `user_id` y la migración 0012 define un índice único de usuario para profiles. Retirar solo ese bloqueo permitiría lecturas o escrituras en el perfil equivocado. La creación de múltiples perfiles Free/Link bajo el mismo correo queda pendiente de diseño de identidad y alcance de datos por cuenta activa, migración y QA específico. No se modifica esa autoridad en este lote.

QA autenticado pendiente: nuevo usuario y retorno al proceso por escaneo; persistencia de cada paso después de recargar; mapa y geolocalización; Instagram/TikTok, teléfono y WhatsApp; recorte y subida de tres imágenes; panel privado sin pantalla de revisión anterior; usuario con perfil existente; selección de cuenta intapcard; ausencia de publicaciones automáticas. Verificar también perfiles que fueron afectados por el constructor anterior, sin asumir que sus datos se recuperaron.
