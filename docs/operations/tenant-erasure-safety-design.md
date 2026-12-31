# Eliminación de empresas: titularidad y reconciliación

Estado: **diseño pendiente**. No habilita el borrado ni acredita QA o despliegue. Seguimiento: #205, con antecedentes #535 y #521. Los borradores #537, #538 y #539 no completan el proceso ni deben desplegarse por separado.

## Regla de seguridad

La transacción confirmada no demuestra limpieza de almacenamiento. Ante referencia de otra empresa, fuente desconocida, permisos insuficientes, inventario incompleto, operación incierta o fallo, conservar objeto y evidencia e informar revisión pendiente. Una búsqueda vacía bajo aislamiento por empresa no prueba ausencia global. Un prefijo tampoco prueba titularidad exclusiva. Una cola vacía no demuestra ausencia de objetos huérfanos.

Hasta demostrar el contrato integral de escritores, inventario y verificación transversal, mantener el flujo en pausa. No añadir parámetros para eludirla ni una verificación positiva incompleta. No eliminar marcas pendientes mediante SQL.

## Inventario inicial, no exhaustivo

La revisión b224b9eb identifica estas fuentes; contrastarlas con el esquema y la infraestructura reales:

| Fuente | Riesgo a verificar |
| --- | --- |
| file_objects.storage_key, incluidas bajas lógicas | La clave y el proveedor no acreditan ausencia de referencias de terceros. |
| worker_documents, occupational_exams, courses, worker_items y digital_signatures (s3_key) | Las claves históricas pueden pertenecer a otra empresa o seguir siendo usadas por ella, en ambas direcciones. |
| document_verifications.file_id, epp_deliveries.receipt_file_id, entity_change_history.evidence_file_id, inventory_movements.evidence_file_id y mandante_approvals.evidence_file_id | Buscar referencias por ID antes de cascadas y ON DELETE SET NULL. |
| tenant_state.state y otros JSON de configuración, módulos, historial y contratos | Pueden contener fileId, file_id, listas, URL u otros formatos; el extractor de state.js no demuestra cobertura global. |
| Intentos de carga, S3, almacenamiento local, importaciones y escritores externos | Puede existir objeto sin fila confirmada o una escritura terminar tras perder la respuesta. |
| tenant_erasure_objects y recibos históricos | Puede faltar información para comprobar propiedad e identidad; requieren investigación. |

Antes de autorizar borrados, inventariar columnas, referencias, JSON, vistas, triggers, funciones, migraciones y trabajos del ambiente; contrastar con rutas, firma, importadores y proveedores externos. Registrar cada fuente y escritor. Un esquema no cubierto, una fuente desconocida o una comprobación inaccesible bloquean la certificación.

file_objects, tenant_state y otras tablas usan FORCE ROW LEVEL SECURITY. Ni el rol de aplicación ni el dueño habitual deben suponerse capaces de observar todos los tenants. Se necesita una capacidad transversal mínima y auditada que entregue solo el resultado necesario. Probar cobertura y negativa a roles ordinarios. No conceder BYPASSRLS general a la aplicación; si se propone una función privilegiada, revisar propietario, permisos, search_path y políticas efectivas.

## Contrato de cargas y referencias

1. Persistir el intento antes de la escritura física: empresa, proveedor, identidad única, versión cuando exista y estado. Debe sobrevivir a rollback, caída y pérdida de respuesta; proteger claves y metadatos.
2. No reutilizar una identidad cuyo borrado esté en curso o sea incierto. La deduplicación solo puede reutilizar objetos confirmados y protegidos por el mismo protocolo. Sin versionado hace falta garantía equivalente; esperar un tiempo arbitrario no demuestra que terminó una operación remota.
3. Coordinar todos los escritores y referencias, incluidos importadores y procesos externos. Impedir que entre verificar y finalizar el borrado aparezca una nueva escritura o referencia. El protocolo debe sobrevivir reinicios.
4. Registrar estados idempotentes de intento, objeto, verificación, decisión, borrado y reconciliación. Timeout, caída o respuesta desconocida conservan el pendiente. Tras borrar el tenant, mantener evidencia protegida suficiente para investigar sin depender de filas eliminadas.
5. Reconciliar de forma no destructiva objetos y recibos históricos. Retener claves desconocidas o compartidas para revisión auditada y aplicar una política de retención definida.

En main previo a esta propuesta, files.js escribe el objeto antes de insertar file_objects dentro de la transacción: una caída o rollback puede dejar un objeto sin fila. El bloqueo del tenant y la deduplicación existentes no son un diario durable. Cualquier propuesta parcial de diario debe verificarse frente a todos los escritores y al inventario histórico; por sí sola no permite habilitar el borrado.

## Herramientas de revisión parciales

El borrador incorpora una consulta de solo lectura para la administración global
que lista los intentos pendientes registrados de una empresa. La respuesta omite
claves y ubicaciones físicas, y el perfil de la empresa advierte que una lista
vacía no certifica ausencia de huérfanos. La consulta no modifica, resuelve ni
elimina archivos; conserva la pausa y no sustituye un proceso auditable de
reconciliación, que todavía debe implementarse.

La ficha administrativa descarta respuestas de otras empresas o solicitudes ya
superadas y pone en cuarentena local la empresa ante cualquier error de una
mutación. Esta contención conservadora puede bloquear incluso un rechazo de
validación y solo dura mientras la pantalla permanezca montada: no coordina
otras pestañas ni confirma qué ocurrió tras una recarga. Deben implementarse
idempotencia y control de concurrencia durables en el servidor antes de
considerar resueltos esos resultados inciertos.

La revisión del perfil depende de seleccionar una empresa todavía presente en
el catálogo. Los intentos pueden sobrevivir a la eliminación definitiva, pero
esa empresa ya no aparecería para abrir su perfil; el comprobante existente no
provee a esta vista una asociación recuperable y validada con esos intentos. El
endpoint por UUID no resuelve por sí solo su descubrimiento. Por tanto, el
listado actual no acredita que soporte pueda revisar todos los pendientes de
una empresa después de borrarla.

Antes de habilitar el borrado se necesita diseñar, implementar y probar una
asociación durable y protegida entre comprobante y evidencia pendiente, creada
antes de eliminar la empresa. La asociación debe tener autorización y auditoría
específicas y una política aprobada de privacidad, minimización y retención. No
deducirla de prefijos de almacenamiento ni agregar consultas transversales o
liberar la pausa mientras esas garantías no estén definidas y verificadas.

El analizador `server/tenant-erasure-reference-inventory.js` compara metadatos
del catálogo con una referencia anterior. Sus resultados son diagnósticos y no
están conectados a la decisión de eliminar; siempre indican que no autorizan la
eliminación. Cambios de esquema, privilegios insuficientes, contenido JSON,
funciones, disparadores, escritores externos y almacenamiento requieren revisión
independiente. No evalúa contenido de clientes ni corrige referencias.

## Transición y reversión por demostrar

Infraestructura debe identificar todos los puntos de entrada, incluidos borrado, reintento, tareas, privilegios efectivos de hard_delete_tenant y acceso directo a almacenamiento. Aplicar una barrera externa a versiones antiguas, drenar solicitudes y procesos ya iniciados y tratar operaciones remotas de resultado incierto. Revocar permisos después de aceptar una solicitud no demuestra que terminó.

Ensayar migraciones y backend en orden controlado; verificar que salieron instancias antiguas, se detuvieron trabajos y los procesos nuevos son seguros. Probar fallo y reversión con versiones mixtas: no restaurar una instancia antigua capaz de borrar y conservar la barrera externa hasta demostrar seguridad. La interfaz debe explicar pausa y pendientes. Registrar versiones sin datos de clientes. Una pausa en código nuevo no demuestra que este procedimiento se aplicó en producción.

## Criterios de aceptación

- [ ] Preservar controles de administrador global, empresa suspendida, motivo, confirmación y auditoría.
- [ ] Inventario actualizado de esquema y escritores; capacidad transversal mínima probada con RLS y roles restringidos, fallando cerrado si no acredita cobertura.
- [ ] Dos empresas ficticias: referencias cruzadas en ambas direcciones, claves históricas, ID y JSON, objetos propios, compartidos, dados de baja y huérfanos. No borrar objetos de la vecina ni informar limpieza completa ante incertidumbre.
- [ ] PostgreSQL con conexiones independientes: escrituras y referencias concurrentes, rollback, interrupción y resultado remoto tardío o desconocido. Demostrar participación de todos los escritores.
- [ ] S3 de desarrollo autorizado con y sin versionado y almacenamiento local de prueba: versiones exactas, marcadores, claves vecinas, paginación, IAM insuficiente, retenciones, fallos parciales y reintentos. Nunca usar archivos o buckets de clientes.
- [ ] Reinicio y recuperación durable, comprobantes sin filtración y resolución auditada; probar indisponibilidad de base y proveedor.
- [ ] Ensayar corte, drenaje, despliegue con versiones mixtas y reversión. Una imagen compilada o CI verde no certifica despliegue funcional.
- [ ] QA final con empresa ficticia desechable y archivos expresamente autorizados; registrar evidencia sanitizada y versiones en #205. Mantenerlo abierto hasta integrar, desplegar y aprobar el retest.
