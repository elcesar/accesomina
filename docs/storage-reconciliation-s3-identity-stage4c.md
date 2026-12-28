# #521 — Etapa 4C: identidad física S3 (migración 038)

## Alcance
- `HeadObject` exclusivamente del bucket configurado por el backend; sin listar, escribir ni eliminar objetos.
- Persistencia inmutable en `storage_reconciliation_generation_snapshots` de `VersionId` (si existe), `ETag`, tamaño, fecha de modificación y hora de lectura, junto a la generación PostgreSQL (etapa 4B).
- Antes de registrar **un nuevo** evento de clasificación o decisión, un segundo `HeadObject` debe coincidir con la identidad física observada. Si falla, desaparece el objeto o cambia el valor, el motor rechaza la operación con `409 RECONCILIATION_S3_IDENTITY_STALE`.
- Snapshots históricos quedan `unverified`. Los permisos insuficientes o errores de red nunca equivalen a inexistencia comprobada. Las decisiones siguen siendo exclusivamente `retain` o `review_required`.

## Advertencias
- El ETag no siempre es MD5 y no certifica por sí solo la integridad del contenido. `VersionId` sólo es estable si S3 Versioning está disponible/habilitado; `null` se trata como no versionado.
- HEAD compara la versión actual en dos instantes, **no bloquea S3** ni detecta escrituras posteriores. Para una futura eliminación física, exigir fencing adicional, inventario global y cobertura de todos los escritores.
- No se afirma que la ausencia de un HEAD indique ausencia del objeto; tampoco se afirma exclusividad de tenant o completitud de inventario.
- Sin endpoint público ni autorización de eliminación. El bloqueo `423 TENANT_ERASURE_SAFETY_HOLD` se mantiene.
- La migración 038 amplía una tabla RLS ya protegida; no genera nuevas tablas de tenant, no retroescribe evidencia ni altera el significado de observaciones antiguas.

## Verificación previa al merge
- CI de tests del motor y del recorder, normalizador HEAD, historial inmutable, RLS/QA de borrado y QA general.
- Validar lectura de metadatos de un objeto **sintético y desechable**, sin alterar bucket productivo; permisos `s3:GetObject` necesarios para HEAD. Comprobar límites IAM, errores 403/404, versionado suspendido y cambio de ETag.
- Confirmar que ninguna ejecución real use el motor como autorización de borrado; no cambiar flags del proceso #205.
