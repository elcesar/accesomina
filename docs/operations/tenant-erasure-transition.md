# Issue 205: pausa preventiva durante la transición

**Borrador incompleto. No fusionar ni desplegar esta propuesta.** La barrera
propuesta en el servicio rechaza con `423 TENANT_ERASURE_SAFETY_HOLD` la
eliminación definitiva y el reintento de limpieza antes de abrir una transacción
o llamar al almacenamiento. La lectura de pendientes permanece disponible. La
interfaz informa la pausa; la baja lógica ordinaria es una operación diferente.

Esta barrera afecta deliberadamente a **todas** las empresas y a los reintentos
de limpieza, por lo que no resuelve una solicitud de eliminación ni garantiza
plazos de retención. No incorpora un mecanismo de habilitación operativa: no debe
retirarse hasta que exista una solución integral verificada y revisada.

## La barrera no garantiza un despliegue gradual seguro

Los procesos y tareas anteriores no conocen este código. Una instancia antigua
puede aceptar una solicitud durante el despliegue, y una operación de borrado o
carga remota ya iniciada podría concluir después de que el nuevo servicio esté
disponible. Reiniciar ECS, bloquear la interfaz o modificar solamente una variable
de entorno no demuestra que todos esos procesos y solicitudes hayan terminado.

Antes de una publicación futura se necesita una barrera externa y verificable que
impida **todas** las nuevas solicitudes de eliminación y reintentos, incluso
llamadas directas; drene las instancias antiguas y sus solicitudes, detenga
trabajos y operaciones de almacenamiento en curso y valide que no quedan tareas
antiguas con acceso. Los detalles dependen del entorno real y sus políticas de
IAM, almacenamiento local, balanceador, tiempos de espera y observabilidad. Una
revocación de permisos no demuestra por sí sola que una operación remota ya
aceptada no se completará después. Si no puede demostrarse el corte, no liberar.

El procedimiento debe probar la coexistencia temporal de versiones, fallos,
reinicio y reversión con datos y recursos exclusivamente ficticios. Una reversión
no debe volver a permitir tráfico de eliminación hacia código sin la barrera.

## Trabajo pendiente para completar el issue

- Verificador de titularidad transversal que tenga en cuenta todas las
  referencias históricas, permisos RLS y escrituras concurrentes; no basta un
  prefijo de almacenamiento ni una consulta limitada a una sola empresa.
- Inventario durable previo a cada carga y reconciliación de objetos antiguos,
  huérfanos y operaciones de resultado incierto, con resolución auditable.
- Política de retención y manejo de referencias antiguas cuya empresa no pueda
  identificarse, definida antes de habilitar la limpieza física.
- Pruebas con PostgreSQL 16 y un rol restringido, HTTP, fallos y concurrencia;
  después S3 y permisos reales en desarrollo, con empresa y archivos ficticios
  autorizados. Ninguna de las pruebas simuladas certifica AWS o producción.

La prueba histórica en [CI](https://github.com/elcesar/accesomina/actions/runs/49038919243)
reprodujo con PostgreSQL y RLS que el servicio anterior podía eliminar un objeto
simulado que otra empresa seguía referenciando. Los borradores #537 y #538 son
antecedentes y no deben fusionarse por separado; el #205 permanece abierto.
