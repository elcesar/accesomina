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

## Segunda intervención: nueve vistas

Se corrigieron los hallazgos anteriores con ajustes únicamente de
presentación. Las tablas afectadas tienen espacio mínimo, texto que puede
envolver y desplazamiento horizontal local accesible por teclado. Los
botones conservan sus acciones. En EPP se corrigió el reparto de ancho
entre las siete columnas.

El barrido actualizado abrió las 58 rutas a 390 y 1.440 px con 19 rutas
pobladas por ancho y detectó solo el encabezado de EPP antes del ajuste
final. Después, la repetición dirigida a Gestión y las otras nueve
pantallas, todas con filas ficticias, terminó sin solapamientos ni
desbordes de celda en ambos tamaños. El lote de regresión de 25 pruebas
de Gestión y tablas relacionadas pasó; la prueba dirigida de dos
tamaños aprobó el último cambio de EPP. No se desplegó a producción.
