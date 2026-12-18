# Consolidación no destructiva #205 / #535 / #521

**Estado: implementación parcial en Draft. NO autoriza eliminación definitiva, limpieza física, merge ni despliegue.**

## Fuentes conciliadas

- **#536 (fusionado):** pruebas históricas con PostgreSQL 16 aislado, migraciones y concurrencia. Se reutiliza su cobertura desde `main`; no se duplica ni revierte.
- **#537 (Draft):** prevención de borrado de claves que puedan tener referencias de otras empresas, en ambas direcciones; se conservan objetos ante incertidumbre. No trasladar su antigua modificación del servicio directamente, pues el servicio actual tiene la pausa `423`.
- **#538 (Draft):** cola y reconciliación incompletas aunque el manifiesto esté vacío. **No introducir su marca sintética en `tenant_erasure_objects`**: el código antiguo podría tratarla como archivo físico y eliminarla.
- **#539 (fusionado):** la pausa `TENANT_ERASURE_SAFETY_HOLD`, migración `034_file_upload_intents.sql` y lista parcial de intentos quedan intactas.

## Implementación de esta rama

`server/tenant-erasure-storage-review.js` agrega un **evaluador diagnóstico, no destructivo**, con pruebas para referencias entre empresas, manifestación vacía, huérfanos y visibilidad restringida. Por diseño `canDelete` y `canClaimStorageComplete` son siempre falsos. Este evaluador no se conecta al servicio productivo de eliminación y no expone claves físicas en resultados. Es una base de validación, **no** un verificador global ni evidencia de que las fuentes sean completas.

## Diseño faltante antes de una integración operativa

1. **Barrera de transición ECS:** comprobar corte externo, drenaje de versiones antiguas y solicitudes en vuelo, y reversión sin reactivar rutas peligrosas.
2. **Verificador de titularidad global:** inventario exhaustivo de DB, archivos, referencias históricas, JSON y escritores. Capacidad administrativa mínima, auditada y probada bajo RLS (sin BYPASSRLS general).
3. **Reconciliación real:** registro durable separado del manifiesto de objetos, correlación con comprobante incluso después del borrado del tenant, estados idempotentes de revisión, fallos e intentos recuperables. Cero filas no prueba ausencia de huérfanos.
4. **Concurrencia:** proteger desde antes de verificar hasta finalizar o cancelar cada operación, incluyendo cargas tardías y fuentes externas.
5. **QA autorizado:** PostgreSQL con conexiones restringidas, S3 real en entorno descartable con/sin versionado, IAM, reinicios, retención, rollback y reversión.

**Política:** no permitir una opción de bypass productivo de la pausa `423`; no declarar los issues #205, #535 o #521 resueltos. Todo seguimiento en #205.
