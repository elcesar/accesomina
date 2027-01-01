# Compatibilidad CSV de vehículos y alojamientos

Las descargas históricas de `/api/data-transfer/export/:type` y `/api/data-transfer/template/:type` conservan por defecto la versión 1, con las columnas `mineras` y, en vehículos, `autorizacion_minera`.

**Impacto en los valores de la versión 1:** cuando el nombre de un cliente sea ambiguo, contenga coma o punto y coma, o coincida con el identificador de otro cliente, la celda contiene su identificador único en lugar del nombre. Los integradores que interpreten esas celdas únicamente como nombres deben adaptarse para aceptar identificadores. Ambas versiones rechazan la exportación con 409 si la relación apunta a un cliente inexistente o no se puede representar de forma reversible; no se genera un archivo incompleto y no se revelan los identificadores afectados en el mensaje.

La versión 2 se solicita con `?version=2` y utiliza `clientes` y `autorizacion_cliente`; la interfaz usa esta versión para vehículos y alojamientos. El servidor acepta ambos nombres al importar y conserva las mismas referencias y fechas. Si un archivo incluye simultáneamente los dos nombres de una columna o repite una cabecera, se rechaza sin guardar. Cuando un nombre de cliente está duplicado o contiene separadores, la exportación usa su identificador único; la importación rechaza nombres ambiguos. Otras exportaciones no cambian. Una versión desconocida recibe respuesta 400.

El despliegue debe actualizar servidor e interfaz de forma coordinada. El issue #103 comprende otros residuos de vocabulario y no debe cerrarse solo por este ajuste.
