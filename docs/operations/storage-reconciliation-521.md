# #521 — Conciliación durable y no destructiva de evidencias de archivos huérfanos

**Estado:** etapa 1 del reconciliador. **No certifica ausencia de huérfanos, no resuelve intentos y no autoriza eliminar archivos o empresas.** Seguimiento: #205, #521 y #535.

## Antecedentes

- #539 / migración `034_file_upload_intents.sql`: los intentos nuevos quedan persistidos antes de tocar almacenamiento; los resultados inciertos mantienen `state='pending'`, bloqueando reutilización de esa misma clave.
- #556: diagnóstico no destructivo (incluso lista/manifiesto vacío significa verificación pendiente).
- #557: inspección transversal de las siete fuentes conocidas, sin acreditar exclusividad exhaustiva ni autorizar borrar.

## Esta etapa

`035_storage_reconciliation_evidence.sql` incorpora dos tablas:
- `storage_reconciliation_runs`: registro durable de revisión iniciada por administración global, `status='review_required'`, sin FK a `tenants` para preservar la evidencia tras un eventual borrado autorizado.
- `storage_reconciliation_observations`: observaciones de intentos pendientes, objetos externos sin vinculación comprobada y objetos que tienen una fila conocida. Las tablas fuerzan RLS por empresa y los triggers impiden UPDATE/DELETE: ninguna revisión puede convertir evidencia incierta en limpieza exitosa. Se requiere una política futura de retención y eliminación controlada de estos registros.

`server/storage-reconciliation-recorder.js` expone una función de uso **interno**, no conectada a HTTP, automatizaciones ni tareas programadas, que requiere actor `domian_admin`, UUID válido, contexto transaccional RLS por empresa y registra observaciones con un `runId` idempotente. Un reintento recupera el resultado persistido. Se rechazan inventarios demasiado grandes o registros inválidos y se aplica límite de fuentes conocidas; ningún resultado contiene claves, rutas ni nombres de bucket.

El inventario se **recibe explícitamente** de un proceso de revisión autorizado. `server/storage-reconciliation-s3-discovery.js` incluye una herramienta independiente para consultar **solo lectura** mediante `ListObjectsV2` un prefijo de empresa en un bucket explícito, con paginación acotada, comprobación de alcance y sin credenciales propias. No se invoca automáticamente, no está conectada a rutas de cliente ni ejecuta borrados. El prefijo usado para descubrir candidatos **no prueba titularidad**, y este listado no incluye versiones históricas ni delete markers. Un objeto observado que coincida con `file_objects` **no demuestra propiedad exclusiva**: se registra como referencia conocida y se mantiene bajo revisión. Un objeto externo sin fila se guarda como `external_object_unattributed`, nunca como archivo seguro de eliminar. Con cero objetos o cero intentos el resultado es también `review_required`.

## Límites críticos para #205

1. La información de `file_upload_intents` no demuestra qué objetos físicos existen ni cuándo terminaron las solicitudes remotas. No cerrar automáticamente intentos.
2. Aunque se incorporó un enumerador S3 básico de solo lectura, faltan IAM restringido y pruebas de su alcance real, inventario local, versiones, delete markers, identidad de bucket y operaciones simultáneas. El listado básico nunca equivale a certificación de almacenamiento. No inferir propiedad desde prefijos.
3. Una enumeración histórica puede estar incompleta: registrar cobertura por fuente, versión, ventanas de análisis y verificar que todos los productores y escritores estén coordinados y drenados.
4. Faltan la correlación durable con comprobante de eliminación cuando la empresa ya no existe; procedimiento de investigación, autorización de resolución, privacidad/retención; y protocolo de no reutilización mientras existan resultados inciertos.
5. Nunca usar las tablas nuevas ni el comprobante para desbloquear `TENANT_ERASURE_SAFETY_HOLD`. #535 y #521 deben completarse y probarse conjuntamente antes de habilitar #205.

## Validación y despliegue

Las pruebas sintéticas usan PGlite, empresas ficticias, historial de intentos pendiente, observaciones de huérfanos, replay, RLS y restricciones append-only, además de páginas S3 simuladas y comprobaciones de paginación sin comandos destructivos. CI corre `node --test server/test/storage-reconciliation-recorder.test.js`. Se necesitan todavía pruebas sobre PostgreSQL 16 con roles restringidos y conexiones independientes, S3 de desarrollo autorizado con y sin versionado, interrupciones durante escrituras, cambios concurrentes, reversión y observabilidad.

Si se aprueba este PR, el **backend no debe usar todavía este módulo como reconciliación automática**. La migración 035 debe tratarse como cambio de esquema que requiere procedimiento y aprobación DBA/infraestructura; **no ejecutar contra producción sólo por tener CI verde**.
