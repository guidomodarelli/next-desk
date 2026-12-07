# Next Desk

- Buscá exhaustivamente en el catálogo y el registro oficial de Arc UI, tanto Free como Pro, antes de diseñar un componente nuevo. Priorizá reutilizar o componer componentes existentes. Si el componente adecuado es Pro, avisale al usuario antes de incorporarlo y no construyas un sustituto. El usuario cuenta con una licencia Pro de por vida.
- Usá Arc UI para los componentes de interfaz. Los tooltips usan ReUI por preferencia del usuario. Conservá la licencia MIT del código Free. Creá un componente propio solo cuando el catálogo de Arc UI no cubra el caso.
- Diseñá interfaces limpias, sutiles, modernas y minimalistas. Usá filas, listas, tipografía, espaciado y divisores simples para organizar el contenido.
- No uses tarjetas ni contenedores visuales equivalentes. Evitá los círculos alrededor de iconos y los contenedores, bordes o fondos decorativos que se puedan eliminar. Para acciones como el menú de tres puntos, usá el icono sin contorno permanente y conservá el área de interacción, el foco visible y el nombre accesible.
- Diseñá primero para el ancho de un panel móvil. Verificá la jerarquía, los saltos de línea y las áreas táctiles en el panel angosto antes de adaptar la interfaz a pantallas amplias.
- Reservá los botones con relleno y acento para la acción principal. Para acciones secundarias como Ordenar o Ajustes, usá botones planos, sin borde ni fondo permanente, con foco visible y respuesta al interactuar.
- Agregá un contenedor visual o estructural solo si cumple una función concreta de agrupación semántica, interacción, disposición o accesibilidad.
- Escribí en español el contenido visible, la documentación y los commits. Usá inglés en los identificadores del código.
- Priorizá la creación y edición inline. Para un nombre o un dato breve, editá en su propia fila y devolvé el foco a esa fila cuando termine la edición. Reservá modales, popovers y paneles superpuestos para decisiones que necesitan confirmación, permisos o varias opciones.
- Conservá el guardado local, el modelo de una ventana por espacio y la instalación desde la carpeta `extension/`.
- Después de tocar el panel, ejecutá `pnpm check`, `pnpm build` y `pnpm test`.
