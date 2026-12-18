# #521 — Motor de clasificación y decisiones auditadas (etapa 2)

## Propósito y límites

Esta etapa **no limpia archivos** ni resuelve automáticamente intenciones de carga. Agrega eventos auditables que clasifican observaciones existentes de la migración 035 y registran decisiones administrativas **solamente de conservación o revisión pendiente**. No existe estado `eligible_for_deletion`, `resolved`, actualización del manifiesto, interfaz HTTP ni operación S3 desde el motor. La pausa `423 TENANT_ERASURE_SAFETY_HOLD` de #205 permanece.

## Diseño

- Migración `036_storage_reconciliation_events.sql`: tabla append-only para clasificación y decisión, referencia compuesta con `tenant_id` a las observaciones de 035, `FORCE ROW LEVEL SECURITY`, códigos de evidencia cerrados, actor, motivo y marca temporal. Trigger de 035 impide `UPDATE/DELETE`.
- `server/storage-reconciliation-decision-engine.js`: servicio exclusivamente interno, valida rol global, observación existente y motivo, serializa con `SELECT ... FOR UPDATE`, agrega eventos sin mutar observaciones. `eventId` es idempotente; cambios de contenido en el mismo identificador producen conflicto.
- Clasificaciones: `shared` ante evidencia positiva de #535; `known_reference` si la observación 035 había detectado una fila documental; `unverified` para el resto. Ninguna clasificación significa titularidad exclusiva; la observación puede estar desactualizada.
- El verificador #535 requiere una **conexión separada** con visibilidad global; si falla o está ausente, la clasificación queda conservadora. Sólo un hallazgo POSITIVO de referencia de tercero permite `shared`.
- Decisiones: `retain` o `review_required`. No cambian el estado de las cargas ni el estado de las revisiones `review_required`. La operación y su razón quedan auditadas como eventos adicionales.
- No se devuelven claves de objeto, bucket, tenant ID ni motivo escrito en la respuesta de la función.

## Concurrencia y datos

Las transacciones serializan eventos de una misma observación mediante bloqueo de fila PostgreSQL. **Esto no bloquea las escrituras S3, cargas concurrentes, versiones del objeto ni la creación de nuevas referencias**. Por tanto, el evento es una fotografía de investigación, NO un permiso de eliminación física o cierre de expediente.

Las consultas de observación usan RLS por empresa; la FK compuesta impide registrar eventos de una observación de otro tenant incluso con una cuenta privilegiada. **La clasificación `known_reference` no verifica identidad de bucket y no sustituye una revisión global completa**.

## Validación y pendientes

Pruebas sintéticas: aislamiento, autorización de administrador global, clasificación positiva de #535, visibilidad global ausente/fallida, eventos inmutables, reintentos idempotentes, motivos, decisiones prohibidas y respuesta sin secretos.

Pendientes de etapas siguientes: política de resolución final con doble aprobación; permisos de infraestructura IAM y DB segregados, concurrencia entre todos los escritores, identificación estable de objetos/versiones, inventario S3 exhaustivo, procedimiento de revisión humana e integración final auditada con #205. Requiere QA PostgreSQL RLS real antes de aprobación para uso operativo y despliegue controlado de migración 036. Ninguna prueba utiliza empresas reales.
