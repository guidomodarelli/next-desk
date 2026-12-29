# Next Desk

Extensión local para Chrome de escritorio. Cada espacio tiene su propia ventana. El panel lateral permite recuperar un espacio cerrado o enfocar su ventana si ya está abierta.

[Sitio de Next Desk](https://guidomodarelli.github.io/next-desk/) · [Privacidad](https://guidomodarelli.github.io/next-desk/privacidad/) · [Términos](https://guidomodarelli.github.io/next-desk/terminos/)

## Instalar

Desde la raíz del repositorio, generá el manifiesto con Node.js 22 o posterior antes de cargar la extensión por primera vez y después de actualizarla. Si ya ejecutaste `pnpm build`, este paso está incluido.

```bash
node scripts/prepare-drive.mjs --local
```

1. Abrí `chrome://extensions` en Chrome 116 o posterior.
2. Activá **Modo de desarrollador** y elegí **Cargar descomprimida**.
3. Seleccioná la carpeta [extension](extension/), donde está `manifest.json`.
4. Abrí **Next Desk** desde el menú de extensiones. Podés fijar su icono para tener el panel a mano.

La carpeta incluye el panel compilado. Si ya tenías Next Desk cargada, usá **Recargar** en `chrome://extensions` y volvé a abrir el panel. Si el panel detecta que Chrome todavía ejecuta la versión anterior, también podés pulsar **Recargar extensión** ahí mismo. Tus espacios se conservan. [Guía de instalación local de Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Usar

- Elegí **Nuevo espacio** para crear «Espacio 1», «Espacio 2» y así sucesivamente. El nombre sugerido queda seleccionado en la fila. Enter o el botón de confirmación guardan el espacio. La X, Escape o un clic afuera descartan el borrador, incluso al crear con la ventana actual. Elegí el espacio guardado cuando quieras abrir su ventana. La flecha de **Nuevo espacio** abre el menú para **Crear con esta ventana** e incorporar las pestañas actuales. Si la ventana ya pertenece a un espacio, **Nuevo espacio** crea uno vacío directamente.
- Cada ventana de un espacio muestra su nombre en la primera pestaña no fijada. Las pestañas web que decidiste fijar siguen delante. Next Desk recupera la pestaña identificadora si la cerrás, la movés, la fijás o navegás a otro sitio desde ella.
- Seleccioná un espacio en el panel para enfocarlo. Si está cerrado, se abre una ventana con sus páginas, orden, pestañas fijadas, grupos y pestaña activa.
- Hacé clic en el contador de pestañas para ver las páginas del espacio. Buscá por sitio, ruta o grupo. Si la ventana está abierta también podés buscar por título y saltar a la pestaña con un clic o con Enter cuando queda un solo resultado. Los títulos se consultan en el momento y quedan fuera de las copias.
- Desde ese detalle podés copiar un enlace o todos los resultados del filtro, uno por línea, incluso si el espacio está cerrado. El portapapeles recibe las direcciones completas, incluidos sus parámetros. Revisalas antes de compartirlas.
- Un clic en el nombre abre el espacio. Doble clic edita en la fila. Al renombrar espacios o secciones, un clic afuera guarda el texto. Si lo dejás vacío, conserva el nombre original. La X y Escape cancelan los cambios. También podés abrir con Enter y editar con ⌘ + Enter en macOS o F2 en Windows y Linux.
- Buscá por nombre o dominio de una pestaña guardada. Con **/** enfocás el buscador y seleccionás el texto anterior. Un punto lleno marca el espacio de esta ventana y un anillo, los que están abiertos en otra. Los guardados no llevan marca. El filtro **Abiertos** o **Guardados** se puede quitar sin borrar la búsqueda. Si no hay coincidencias en **Todos**, podés usar lo escrito como nombre de un espacio nuevo y confirmarlo en la fila.
- Recorré los resultados con ↑ y ↓. Desde una fila, Inicio y Fin saltan al primer y último resultado y Escape vuelve al buscador. Enter abre la fila enfocada o la única coincidencia desde el buscador. Consultá los atajos con el botón **?** junto al avatar. Abrí el menú del avatar para conectar Google Drive o entrar en **Ajustes**. Escape vuelve al panel desde Ajustes.
- Para mover varias pestañas juntas, seleccionalas en Chrome con Ctrl, Cmd o Mayús + clic y usá cualquiera de los dos menús de Next Desk. Conservan su orden. Las que no son páginas web se quedan en la ventana.
- En **Buscar destino…**, buscá el destino por nombre o dominio. Con una sola coincidencia, Enter confirma el traslado.
- Usá el icono de carpeta junto a **Tus espacios** para crear una sección, por ejemplo «Clientes». Con el **+** de esa sección podés crear un espacio por cliente. Para guardar las pestañas de una ventana libre, elegí **••• → Crear con esta ventana** en la sección. También podés arrastrar un espacio existente al encabezado o elegir **••• → Mover a → Clientes** en la fila del espacio.
- Hacé clic en la flecha o el nombre de una sección para plegarla o desplegarla al instante. Si Chrome no puede guardar el cambio, la sección vuelve a su estado anterior. Con un doble clic en el nombre podés renombrar una sección que creaste sin cambiar cómo queda plegada.
- Para eliminar o mover varios espacios a la vez, abrí **⋯** junto a **Tus espacios** y elegí **Seleccionar espacios**. La casilla superior marca todos los que muestra la búsqueda. Antes de eliminar vas a ver la lista completa y, si alguno está abierto, cuántas pestañas se cerrarán.
- El número junto al nombre indica cuántos espacios contiene la sección. Buscar o filtrar muestra las coincidencias incluso en secciones plegadas. Al limpiar la búsqueda y los filtros se recupera la vista anterior.
- Ordená los espacios de cada sección manualmente, por estado, por nombre o por fecha de apertura o modificación. Para cambiar un espacio de sección, abrí sus acciones, elegí **Mover a** y buscá el destino. Arrastrá el encabezado para mover una sección. **General** aparece primera por defecto y podés poner otras secciones delante. Si conectás Google Drive, las secciones, su orden y los espacios de cada una se sincronizan entre tus equipos. El plegado y el orden de los espacios dentro de cada sección se guardan en esta instalación.
- Consultá las fechas locales desde **Más detalles** en las acciones del espacio. Después de 30 días sin cambios, los espacios cerrados de **General** aparecen en **Sin actividad**. Los que agrupaste siguen en su sección.
- Desde el menú **•••** de cada fila podés renombrar un espacio, mover las pestañas seleccionadas a otro espacio o eliminar el espacio. Al eliminar un espacio abierto, su ventana se cierra. Si hay otras pestañas abiertas, Next Desk muestra cuántas se cerrarán y pide confirmación.
- Presioná **Ctrl + Mayús + Y** en Windows o Linux, o **⌘ + Mayús + Y** en macOS, para alternar entre los últimos dos espacios que usaste. Podés cambiar la combinación en `chrome://extensions/shortcuts`.
- Hacé clic derecho sobre una pestaña y abrí **Mover a Next Desk** para elegir el espacio de destino. Las pestañas se mueven sin abrir el panel. Con **Buscar destino…** elegís desde el panel. Si aparece **!** en el icono de Next Desk, abrí el panel para terminar el traslado. El menú de la barra de pestañas está disponible desde Chrome 150. En versiones anteriores, la misma acción aparece con clic derecho dentro de la página.
- En **Ajustes → Copia de seguridad**, exportá un JSON o agregá los espacios de una copia previa. El archivo contiene las URLs completas de tus pestañas.

El guardado es automático y local al perfil de Chrome. Al recargar Next Desk, la extensión reconoce las ventanas por sus pestañas y repone el identificador. Las referencias de Chrome se guardan solo en este perfil y quedan fuera de Drive y de las copias exportadas. Si arrastrás el identificador a otra ventana, vuelve a aparecer en la original mientras siga abierta.

Al iniciar Chrome, Next Desk espera a que el navegador restaure las ventanas. Reconoce cada espacio por su pestaña identificadora. Si falta, compara las direcciones web, su orden y las pestañas fijadas con los espacios que estaban abiertos al salir. Cuando la coincidencia es única, vincula la ventana y repone el identificador. Si Chrome no recuperó una ventana, vuelve a abrir el espacio en segundo plano desde la última copia local. Si Chrome devuelve tarde la ventana original, Next Desk puede retirar la copia automática durante el primer minuto si sigue en segundo plano y conserva las mismas pestañas. Si usaste la copia, se mantienen las dos para que decidas si fusionarlas. Si cerrás un espacio mientras otras ventanas siguen abiertas, queda guardado. Cuando hay varias coincidencias, elegí la ventana que quieras vincular.

Si dos ventanas tienen el mismo identificador, al abrir el espacio podés elegir **Fusionar ventanas**. Se trasladan las pestañas a la ventana vinculada o, si ambas están sin vincular, a la que uses para abrir el espacio. Si una dirección web aparece en ambas, se conserva la pestaña de destino. Los parámetros y fragmentos de la URL cuentan. Guardá los borradores antes de confirmar. Si preferís elegir una de varias ventanas sin vincular, usá **Vincular esta ventana**. Las pestañas web se guardan como URLs, por lo que un formulario sin guardar puede perderse al cerrar su ventana. Las pestañas internas, salvo la página de nueva pestaña, y los archivos locales quedan fuera de la copia.

## Sincronizar entre equipos

[Configuración de Google Drive](GOOGLE-DRIVE.md) explica cómo registrar el cliente OAuth, probarlo en tu perfil y preparar una distribución con el mismo ID en todos los equipos.

## Compilar y verificar

El panel usa los componentes gratuitos de [ReUI](https://reui.io/components) y las primitivas de shadcn/ui que componen sus ejemplos. Las adaptaciones están en [src/reui](src/reui/) y usan el estilo Nova con Inter. La extensión incluye las [licencias MIT de ReUI y shadcn/ui](extension/REUI-LICENSES.txt) y la [licencia SIL de Inter](extension/INTER-LICENSE.txt).

Con Node.js 22 o posterior y pnpm 10.32.1, ejecutá estos comandos desde esta carpeta:

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm exec playwright install chromium
pnpm test
```

La compilación deja los archivos del panel en `extension/assets`. En cada PR, la CI ejecuta tipos, compilación y pruebas. Chromium mide Inter, alturas, padding, radio y jerarquía en el panel real. El grafo del bundle detecta imports de primitivas de interfaz fuera de los componentes compartidos. La prueba carga la extensión en un perfil temporal y comprueba la creación, la navegación por teclado, el enfoque de espacios, el traslado de pestañas, el respaldo y la revinculación de ventanas tras reiniciar.

## Publicar en Chrome Web Store

Para publicar una actualización de [Next Desk](https://chromewebstore.google.com/detail/next-desk/oanjbcgkegjeppefnikbijciddgmfihb), aumentá `version` en `manifest.template.json` e integrá el cambio en `main`. Por ejemplo, pasá de `0.4.0` a `0.4.1`. Mantené `package.json` alineado por convención. El flujo toma la versión del manifiesto.

[Verificación de Next Desk](https://github.com/guidomodarelli/next-desk/actions/workflows/verify-ui.yml) comprueba los tipos, compila, ejecuta las pruebas y prepara el ZIP. Cada push a `main`, incluidos los merges, compara la versión con la que había antes del push. Si aumentó, el flujo sube ese paquete a la ficha existente y lo envía a revisión. Google lo publica cuando lo aprueba. Los PR y los cambios sin aumento de versión solo se verifican.

- **Comprobar el acceso.** En GitHub Actions, ejecutá el flujo manualmente sobre `main`. Prepara el mismo ZIP y consulta la versión pública con un token de solo lectura.
- **Reintentar.** Consultá primero [el panel de Chrome](https://chrome.google.com/webstore/devconsole/). Si otra versión está en revisión, esperá a que termine y reejecutá el trabajo fallido del push original. El flujo conserva el paquete siete días y omite versiones publicadas o ya en revisión. Si Google recibió el ZIP y falló el envío, comprobá el borrador y las advertencias antes de continuar desde el panel.
- **Permisos.** Solo el trabajo de la tienda solicita una identidad temporal de Google mediante OIDC. El proveedor restringe el acceso al repositorio, su propietario, `main`, el archivo `.github/workflows/verify-ui.yml` y los eventos de push o ejecución manual. Si movés el flujo, actualizá también esa condición en Google Cloud. La cuenta de servicio tiene acceso a todas las fichas del publicador.
- **Configuración.** Las variables de Actions son `CWS_WORKLOAD_IDENTITY_PROVIDER`, `CWS_SERVICE_ACCOUNT`, `CWS_PUBLISHER_ID` y `CWS_EXTENSION_ID`. El ZIP público usa la plantilla, con el cliente de Drive registrado para el ID de la tienda, y nunca el de `.env.local`. El flujo excluye `.env.local` y los archivos sin versionar, salvo el manifiesto generado.

## Referencias de la decisión

| Referencia | Qué aporta |
| --- | --- |
| Chrome | Sus grupos se pueden cerrar y reabrir. Si solo querés recuperar un conjunto de pestañas, ya cubren buena parte del uso. [Ayuda de Chrome](https://support.google.com/chrome/answer/2391819) |
| Edge | Un selector de espacios de trabajo y grupos dentro de cada espacio. Desde Edge 158 también se puede cambiar en la misma ventana. [Ayuda de Microsoft](https://support.microsoft.com/en-us/edge/getting-started-with-microsoft-edge-workspaces) · [Notas de Edge 158](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-relnote-stable-channel?ranMID=24542) |
| Workona | Autoguarda pestañas, permite conservar recursos aparte. Para cambiar en la misma ventana, su documentación describe cómo mueve pestañas inactivas a una ventana minimizada. [Gestor de pestañas de Workona](https://workona.com/help/tab-manager/) · [Guía de espacios](https://workona.com/help/spaces/) |

La ventaja frente a los grupos de Chrome sería tener **un selector único de proyectos que active el conjunto completo de pestañas de cada uno**, con varios grupos dentro del mismo espacio. El recorrido sería abrir el panel, elegir «Trabajo» y seguir desde la última pestaña activa. Desde ahí podrías saltar a «Personal» o mover una pestaña puntual a otro espacio.
