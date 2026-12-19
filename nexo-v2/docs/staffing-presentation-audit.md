# Revisión visual del portal privado — 19 de diciembre de 2026

Ajuste local sobre la propuesta de tabla de candidatos #575. Los cambios
propios se limitan a presentación de Gestión de trabajadores: cobertura a
todo el ancho, títulos completos, cifras alineadas, recuento visible y
espacio para habilitación, brechas, seguimiento y acciones. No cambian
cálculos, permisos, escrituras ni manejadores.

## Pruebas

- Chrome con datos ficticios y API simulada. 11 pruebas aprobadas.
- Gestión: seis anchos de 375 a 2.560 px, 8 columnas, acciones accesibles,
  textos largos, paridad documental y estado sin resultados.
- Barrido: 58 rutas privadas renderizadas a 390 y 1.440 px, sin desborde de
  la página completa ni errores de JavaScript con el perfil de administración
  simulado. Hubo filas pobladas en 16 rutas en móvil y 15 en escritorio. La
  revisión no certifica roles, todos los estados de datos ni producción.

## Desbordes por celda en otras vistas (no se modificaron)

| Ancho | Vista | Elemento |
| --- | --- | --- |
| 390 | Documentación de la empresa | Etiqueta «Faltante» |
| 390 | Incidentes y no conformidades | Encabezados «Orden de servicio» y «Prioridad» |
| 390 | Auditoría | Etiqueta «Alerta» |
| 390 | Inventario y existencias | Stock, recursos reservados, disponibilidad y etiquetas |
| 390 | Bodegas | Encabezado «Existencias» |
| 390 | Movimientos de inventario | Encabezado «Fecha efectiva» y etiqueta «Movimiento» |
| 390 | Mantenimiento | Encabezados de próxima ejecución, fuera de servicio y orden/observación |
| 390 | Administración de clientes | Encabezado «Plan y adopción» |
| 1.440 | Inventario de EPP | Encabezado «Bodega / ubicación» |

Son hallazgos de presentación con la muestra simulada; no implican que los
procesos fallen. No se ejecutaron cambios sobre datos reales ni se publicó
el ajuste privado.
