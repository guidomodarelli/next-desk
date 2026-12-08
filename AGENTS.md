# Next Desk

- Usá ReUI por defecto para componentes y bloques. Antes de crear un componente, buscá en el catálogo y el registro oficial de ReUI y en los componentes de shadcn/ui que usan sus ejemplos. Reutilizá o componé sus variantes existentes.
- Priorizá el catálogo gratuito de ReUI y conservá sus avisos MIT. Si el componente adecuado es Pro, avisale al usuario antes de incorporarlo y no construyas un sustituto. Creá una solución propia solo cuando el catálogo no cubra el caso.
- Cuando un componente de Arc UI sea adecuado por su comportamiento, integralo con la densidad y los estilos del preset Nova de ReUI. Adaptá alturas de controles, separación entre elementos, márgenes, padding y radios. Usá Inter y la escala tipográfica de ReUI para tamaños, pesos e interlineado. Conservá los colores de Next Desk y verificá el foco y las áreas de interacción en el panel angosto.
- Diseñá interfaces limpias, sutiles, modernas y minimalistas. Usá filas, listas, tipografía, espaciado y divisores simples para organizar el contenido.
- Marcá una jerarquía visual y tipográfica verificable. Distinguí título de pantalla, encabezados de sección, etiquetas de campo y texto auxiliar mediante tamaño, peso, color y espaciado. En el panel angosto, comprobá que el título y las secciones se reconozcan antes que las etiquetas y que el texto secundario siga siendo legible.
- No uses tarjetas ni contenedores visuales equivalentes. Evitá los círculos alrededor de iconos y los contenedores, bordes o fondos decorativos que se puedan eliminar. Para acciones como el menú de tres puntos, usá el icono sin contorno permanente y conservá el área de interacción, el foco visible y el nombre accesible.
- Diseñá primero para el ancho de un panel móvil. Verificá la jerarquía, los saltos de línea y las áreas táctiles en el panel angosto antes de adaptar la interfaz a pantallas amplias.
- Reservá los botones con relleno y acento para la acción principal. Para acciones secundarias como Ordenar o Ajustes, usá botones planos, sin borde ni fondo permanente, con foco visible y respuesta al interactuar.
- Agregá un contenedor visual o estructural solo si cumple una función concreta de agrupación semántica, interacción, disposición o accesibilidad.
- Escribí en español el contenido visible, la documentación y los commits. Usá inglés en los identificadores del código.
- Usá componentes compartidos para la interfaz, incluso cuando un componente nuevo tenga un solo uso por ahora. Antes de crearlo, buscá equivalentes en el proyecto y en ReUI. Al corregir un patrón compartido, hacé el cambio en su implementación reutilizable y aplicala a los demás usos equivalentes. Si hay duplicación real, extraé el patrón común.
- En las altas con editor inline, mantené un borrador hasta confirmar. La X y Escape descartan el borrador sin persistir ni ejecutar efectos externos. Al editar un elemento existente, cancelar conserva el original.
- Priorizá la creación y edición inline. Para un nombre o un dato breve, editá en su propia fila y devolvé el foco a esa fila cuando termine la edición. Reservá modales, popovers y paneles superpuestos para decisiones que necesitan confirmación, permisos o varias opciones.
- Conservá el guardado local, el modelo de una ventana por espacio y la instalación desde la carpeta `extension/`.
- Después de tocar el panel, ejecutá `pnpm check`, `pnpm build` y `pnpm test`.
