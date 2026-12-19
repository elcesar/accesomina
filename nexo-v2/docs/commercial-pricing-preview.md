# Planes y precios · previsualización comercial

En el frontend de desarrollo, iniciar Vite con
`VITE_PREVIEW_COMMERCIAL_PLANS=true pnpm dev` y abrir `/planes`.
La opción se muestra en navegación solo en esa previsualización o tras
aprobar explícitamente el go-live. La ruta, los enlaces públicos y el
sitemap permanecen cerrados por defecto.

Los montos son UF netas mensuales más IVA, tomados del Cuadro Comercial.
El selector de Ramas permite combinar una unidad por tramo de Roble;
la estimación no crea contratos ni cobros. El llamado de cotización pasa
únicamente el plan y los tramos elegidos a Contacto, donde el visitante
puede abrir un correo prellenado y decidir si lo envía.

Antes de publicar: confirmar el canal de recepción comercial y el visto bueno
sobre precios, usar un repositorio o entorno controlado para la revisión y
validar compilación y despliegue según el proceso habitual. El catálogo de
la página no activa ni modifica las ofertas del backoffice.
