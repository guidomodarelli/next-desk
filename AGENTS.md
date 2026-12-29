<!-- BEGIN AGENT-READY MANAGED -->
<!-- Managed by agent-ready-setup: content inside this block is replaced on every sync. Add project instructions outside it. -->
## Rules

Claude Code already loads these rules from `.claude/rules/`; do not read them again. Other agents read and follow each file listed below.

Rules, skills, agents, commands, and hooks published by agent-ready-setup are managed and pinned in `.agents/agent-ready.lock.json`: do not edit them. The next apply overwrites any local edit. To add or change behavior, create a new rule under `.agents/rules/` (listed below as a project rule) or a new skill.

- Read and follow `.agents/rules/browser-before-user-questions.md`.
- Read and follow `.agents/rules/findings-become-checks.md`.
- Read and follow `.agents/rules/language-consistency.md`.
- Read and follow `.agents/rules/speculative-complexity-approval.md`.
- Read and follow `.agents/rules/task-contract.md`.
- Read and follow `.agents/rules/ui-critique.md`.
- Read and follow `.agents/rules/user-actions-first.md`.
- Read and follow `.agents/rules/verify-changes.md`.

## Centralización recursiva de instrucciones

`AGENTS.md` es fuente canónica para instrucciones de agente. Regla aplica a cada `CLAUDE.md` del proyecto, tanto en raíz como en subdirectorios.

Para cada `CLAUDE.md`, usar únicamente `AGENTS.md` hermano ubicado en mismo directorio. Nunca sustituirlo por `AGENTS.md` de raíz, directorio padre u otro nivel.

Cuando usuario solicite agregar, modificar o eliminar contenido de cualquier `CLAUDE.md`:

1. Identificar directorio exacto de `CLAUDE.md` solicitado.
2. Resolver `AGENTS.md` hermano en ese directorio.
3. Aplicar cambio en `AGENTS.md`.
4. No editar directamente `CLAUDE.md`.
5. Evitar instrucciones duplicadas o contradictorias entre ambos archivos.

La referencia `@AGENTS.md` se resuelve relativa al directorio que contiene `CLAUDE.md`.
<!-- END AGENT-READY MANAGED -->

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
