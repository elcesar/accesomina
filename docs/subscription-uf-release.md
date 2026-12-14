# Liberación controlada del catálogo en UF

La migración 034 es aditiva y no configura ni publica importes. Preserva las versiones históricas y los contratos; sus pruebas deben ejecutarse en PostgreSQL real y en CI antes de liberar. El repositorio no contiene los importes comerciales: preparar los borradores mediante la administración autorizada, sin copiarlos a archivos públicos.

1. Aplicar la migración y desplegar el backend compatible, con la publicación pública desactivada. Confirmar que la interfaz vigente sigue operativa y que la migración conserva contratos y paquetes anteriores.
2. Desplegar y validar la interfaz compatible con UF antes de configurar ofertas UF. Una interfaz antigua puede interpretar importes no disponibles como cero.
3. Una persona con permisos globales crea los borradores completos de planes y bolsas. Validar nombres, importes, IVA y condiciones con los responsables, y retirar para nuevas contrataciones la bolsa histórica prevista para retiro. La transición requiere publicación conjunta mediante el control de publicación del catálogo: el servidor comprueba versiones, reglas y completitud en una transacción. Si alguna comprobación falla, no se publica ninguna parte.
4. Comprobar en cuentas de QA el catálogo privado, precios visibles solo donde corresponda, solicitudes, aprobación independiente, cotización manual en CLP y contratos existentes. La conversión manual no verifica automáticamente la equivalencia del importe cotizado con la UF. No iniciar una continuidad pagada del período de prueba sin el flujo de aprobación y documentación vigente.
5. Solo tras la aprobación comercial y de César, habilitar `PUBLIC_PLANS_APPROVED=true` en backend y el control correspondiente del frontend. Verificar que ambos presentan el catálogo íntegro y que las ofertas no aprobadas siguen ocultas. Antes de ello, mantener ambos controles desactivados.

La consulta pública verifica que el catálogo esté completo y no mezcle precios históricos en CLP con ofertas nuevas en UF. Después de publicar el catálogo, las ediciones individuales coherentes conservan la gobernanza existente; no se alteran snapshots ya aceptados.

Para contener un incidente, desactivar la publicación pública y preservar datos, migraciones y auditoría. **No volver automáticamente a una versión antigua del backend una vez existan contratos UF o una continuidad pagada del plan gratuito:** puede interpretar sus importes o vigencia incorrectamente. Revisar compatibilidad, respaldos y contratos activos, y preferir una corrección hacia adelante antes de cualquier reversión.
