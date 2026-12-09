# KIT-R02 · OPS Preview

El [PR #219](https://github.com/pgcsoluciones/intap-link/pull/219) valida el candidato
`a7b182b0e12b98cc0d514435f46c29fe23d9e2b0` en
[GitHub Actions](https://github.com/pgcsoluciones/intap-link/actions/runs/48317904751).
El runner vive en una rama OPS separada y compila ese candidato desde un archivo Git.

| Modo | Acción | Evidencia |
| --- | --- | --- |
| `--check` | Lee HEAD de KIT, Worker activo, bindings, proyecto Pages, bundle oficial e intentos locales. | `KAWLINK_KIT_R02_PREFLIGHT_PASS` |
| `--stage` | Repite las comprobaciones, construye App y Worker, sube App al proyecto `intap-web2` en rama Preview y carga una versión de `intap-api-preview` sin asignarle tráfico. | `stage-pass.json` con SHA, versión preparada, rollback, orígenes y digests. |
| `--resume-stage` | Verifica el commit archivado y los hashes de un build local terminado. Continúa el Stage si el registro local carece de intentos de subida. | El mismo `stage-pass.json`. |
| `--resume-worker` | Valida el deployment de App `7c5703fa` con los recibos de la Mac, el registro de Pages, las rutas de acceso e inventario y los hashes. Sube únicamente la versión del Worker si todavía no hay un intento registrado. | El mismo `stage-pass.json`. |
| `--reconcile-worker RUTA_REPO VERSION` | Usa los recibos de una subida ya respondida y consulta Cloudflare por la versión exacta. Comprueba el módulo, configuración, bindings y tráfico antes de certificar. | El mismo `stage-pass.json`, únicamente si la lectura remota coincide con el build. |
| `--activate-preview RUTA_REPO VERSION` | Con autorización explícita y recibo Stage, activa esa versión al 100 % en `intap-api-preview` y comprueba los hashes en los dominios oficiales. | `activation-pass.json` con versión activa, versión de rollback y hashes. |

La carga conserva el origen Web, los recursos de Preview y las configuraciones heredadas del Worker KIT-R01.
El lote utiliza el esquema ya aplicado. La versión prevista para rollback es
`64257f2f-8a89-4b20-95ef-66de9c0675cf` y se confirma antes de subir.

El agente revisa los recibos, confirma el candidato exacto y prepara la activación oficial como operación aparte.
Si un upload tiene resultado ambiguo, se reconcilia el intento contra Cloudflare antes de emitir otro comando.
Las peticiones HTTP del runner usan curl y reportan método, destino y código en caso de fallo. Los reintentos se limitan a las lecturas.
La reconciliación de Pages usa el listado estándar del proyecto y el parámetro `page` para continuar cuando el origen inmutable está en otra página.
La versión del Worker se carga con la solicitud JSON de R01-06D3 a `/workers/workers/intap-api-preview/versions?deploy=false`.
El cuerpo incluye el módulo en base64, el origen inmutable App y los 38 bindings heredados de KIT-R01.
El recibo de intento registra el SHA-256 del cuerpo enviado.

## QA tras la activación oficial

1. Generar un lote de prueba en Super Admin. Recargar, abrir un código desde el inventario paginado y verificar los enlaces Principal, BK y RS.
2. Abrir los Excel individual y del lote completo. Confirmar que corresponden al producto y al lote original.
3. Descargar e inspeccionar los QR en PNG y PDF vectorial. Escanear Principal, BK y RS desde un dispositivo móvil.
