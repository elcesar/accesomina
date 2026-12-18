# #521 · Etapa 4B — generaciones conservadoras (migración 037)

## Garantía ofrecida
La migración 037 registra un contador por `(tenant_id,storage_provider,storage_key)`, incrementado mediante triggers PostgreSQL para cambios en `file_objects` y `file_upload_intents`. Estos triggers comparten el bloqueo advisory por `storage_key` que utilizan la carga y el motor del PR #562. El registro de observaciones captura el valor observado; el motor bloquea la clave y rechaza nuevos eventos cuando su valor ya no coincide (`409 RECONCILIATION_EVIDENCE_STALE`). Las instantáneas son inmutables. El contador 0 representa ausencia de registro, **no ausencia comprobada en S3**.

## Compatibilidad
Las observaciones previas a 037 no tienen snapshot: siguen siendo diagnósticas y no pueden servir para autorizar eliminación. Los eventos ya registrados son inmutables e históricos. No se retroescriben generaciones ni decisiones.

## Limitaciones y riesgos de integración
- Una generación tenant-local no prueba ausencia de referencias de otros tenants. #535 sigue siendo obligatorio, sin capacidad de borrado.
- No se capturan operaciones S3 externas, escritores de tablas documentales heredadas ni escrituras posteriores a fallos de proceso. Se requiere inventario global, coverage de escritores, identidad bucket + key + version y fencing sobre S3 en una etapa posterior.
- La migración crea triggers sobre dos tablas de alta frecuencia; validar deadlocks, latencia y bloqueos con múltiples conexiones PostgreSQL. Las rutas heredadas pueden adquirir bloqueos en distinto orden; ante deadlock una transacción fallará y deberá reintentarse de forma segura, sin reinterpretar el fallo como ausencia de objeto.
- Un registro de generación no acredita identidad de bucket ni exclusividad. Las clasificaciones continúan `diagnosticOnly=true`, `canDelete=false`, `canAuthorizeErasure=false`.
- No existe endpoint público, cambio de política de retención ni habilitación de eliminación física. El bloqueo `423 TENANT_ERASURE_SAFETY_HOLD` se mantiene.

## Despliegue
**Draft / no despliegue automático.** Ejecutar QA con PostgreSQL real: migración 037 en base de datos descartable, RLS (conexiones separadas), triggers INSERT/UPDATE/DELETE, snapshots inmutables, carreras concurrentes entre carga y decisión, deadlock injection y replay de eventos. Verificar diseño/orden de bloqueos antes de promoción en ECS. No ejecutar pruebas destructivas en empresas reales.
