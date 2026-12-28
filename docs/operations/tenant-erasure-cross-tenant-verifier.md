# #535 — Verificador transversal de referencias (etapa 1)

**Estado:** implementación técnica de inspección de referencias conocidas; **no habilita el borrado ni cierra #535/#205**.

## Qué implementa

`server/tenant-erasure-cross-tenant-verifier.js` realiza una inspección **solo de lectura** sobre siete fuentes explícitas del esquema PostgreSQL:

1. `file_objects.storage_key` (proveedor almacenado).
2. `worker_documents.s3_key`.
3. `occupational_exams.s3_key`.
4. `courses.s3_key`.
5. `worker_items.s3_key`.
6. `digital_signatures.s3_key`.
7. `file_upload_intents.storage_key` (proveedor almacenado).

Para una o varias claves candidatas, inspecciona en ambas direcciones si hay una referencia de **cualquier otra empresa**. La clave puede estar bajo el prefijo de A o de B; nunca usa prefijos como acreditación de propiedad. Los campos dinámicos están limitados a una lista cerrada de identificadores del código, y las claves/UUID llegan como parámetros SQL.

La inspección exige una **conexión independiente y dedicada** que garantice visibilidad global RLS: rol con `BYPASSRLS` o superusuario; comienza transacción `REPEATABLE READ READ ONLY`, comprueba el rol efectivo y las columnas esperadas y la termina con `ROLLBACK`. Si faltan permisos, tablas o hay errores, devuelve únicamente `unverified`. Solo retorna índice y diagnóstico; **no expone identificadores de empresas, claves, buckets ni nombres de tablas**.

## Acceso e infraestructura pendientes

Este módulo **no** está conectado a ninguna ruta HTTP ni al servicio productivo de eliminación. No asigna `BYPASSRLS` al rol de aplicación, no crea credenciales y no modifica permisos de RDS. Para operar en un futuro proceso administrativo, la infraestructura debe crear y supervisar una **identidad de base separada de mínimos privilegios**, con capacidad RLS transversal y lectura exclusivamente de columnas necesarias, uso auditado, secretos separados y conexión no accesible por rutas de clientes. No usar el rol superusuario para producción.

## Limitaciones que impiden autorización

- Un resultado sin referencias cruzadas **no demuestra** exclusividad: pueden existir campos JSON, relaciones por ID, almacenamiento histórico, versiones S3, claves de proveedores diferentes, objetos huérfanos y fuentes no registradas.
- `REPEATABLE READ` proporciona una fotografía consistente **pero no bloquea nuevas escrituras**: se necesita coordinación de todos los productores y un protocolo durable de exclusión durante verificación y borrado.
- No inspecciona físicamente S3 ni local, no reconcilia borrados o escrituras inciertas y no implementa resolución operativa.
- No existe un criterio de cobertura exhaustiva para todos los esquemas o un permiso de borrado: `canDelete=false` y `canAuthorizeErasure=false` **siempre**.
- No se permite usar la salida como prueba de que puede finalizarse la limpieza; la pausa `423 TENANT_ERASURE_SAFETY_HOLD` permanece.

## Validación

Pruebas sintéticas con referencias cruzadas en ambas direcciones, rol restringido, cambios de esquema, consultas fallidas, múltiples fuentes, SQL parametrizado y respuesta sin claves. Se requiere adicionalmente PostgreSQL desechable con `FORCE RLS`, rol global de solo lectura, rol de aplicación restringido, concurrencia, y luego ensayo de S3/IAM en desarrollo antes de dar por completa la funcionalidad.

Seguimiento centralizado: [#205](https://github.com/elcesar/accesomina/issues/205). Riesgo específico: [#535](https://github.com/elcesar/accesomina/issues/535). Reconciliación: [#521](https://github.com/elcesar/accesomina/issues/521).
