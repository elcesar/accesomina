# #521 — Etapa 4D: referencias S3 heredadas y generaciones de reconciliación

## Cobertura de escritura en PostgreSQL
La migración `039_legacy_s3_reference_generations.sql` instrumenta estas cinco fuentes heredadas usadas por el verificador #535:

| Tabla | Campo | Proveedor conservador |
| --- | --- | --- |
| `worker_documents` | `s3_key` | `s3` |
| `occupational_exams` | `s3_key` | `s3` |
| `courses` | `s3_key` | `s3` |
| `worker_items` | `s3_key` | `s3` |
| `digital_signatures` | `s3_key` | `s3` |

Los triggers `AFTER INSERT/UPDATE OF tenant_id,s3_key/DELETE` usan la función `bump_storage_object_generation` existente (037), que coopera con el advisory lock transaccional sobre `storage_key`. Toda referencia creada o retirada invalida la generación de ese objeto **para el tenant afectado**. Si cambia `tenant_id` o `s3_key`, ambas identidades —anterior y nueva— se actualizan. Las ediciones de metadatos que no cambian la referencia no afectan la generación. La migración no modifica rutas ni acceso a S3.

## Limitaciones de seguridad
- **No es aún una garantía transversal global:** el contador es por `(tenant_id,provider,key)`; la creación de una referencia por *otro tenant* no incrementa el contador del tenant observado. Tampoco cubre cambios S3 fuera del backend, escrituras a referencias almacenadas en otras columnas/tablas, procesos externos, ni la cobertura completa de `namespace/bucket` para claves heredadas.
- Las rutinas de decisión (#561/#562/#563/#564) continúan en modo diagnóstico, sin autoridad de borrado, sin prueba de inventario completo y con posible evidencia obsoleta inter-tenant.
- La función de generación toma locks desde triggers y puede interactuar con locks de filas adquiridos por escritores preexistentes. Ejecutar QA de deadlocks con conexiones PostgreSQL independientes (4E). No inferir ausencia de referencias en caso de timeout/deadlock.
- El algoritmo de generación y su tabla permanecen con RLS; no conceder `BYPASSRLS` a los roles HTTP de tenant.
- **No modificar la protección #205:** `423 TENANT_ERASURE_SAFETY_HOLD` permanece, sin nuevas funciones destructivas.

## Criterios antes de integrar
1. CI de erasure/RLS, role access y regressions existente, más nuevo conjunto `storage-reconciliation-legacy-writers.test.js`.
2. Pruebas PostgreSQL real: dos escrituras de claves idénticas, cambio simultáneo de referencias, evidencias tomadas antes de cambios, rollbacks y detección de deadlock.
3. Inspección adicional de código y esquema para identificar referencias fuera de estas cinco tablas y prevenir un certificado de cobertura falsamente completo.
