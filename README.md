# Next Desk

Extensión local para Chrome de escritorio. Cada espacio tiene su propia ventana. El panel lateral permite recuperar un espacio cerrado o enfocar su ventana si ya está abierta.

[Sitio de Next Desk](https://guidomodarelli.github.io/next-desk/) · [Privacidad](https://guidomodarelli.github.io/next-desk/privacidad/) · [Términos](https://guidomodarelli.github.io/next-desk/terminos/)

## Instalar

1. Abrí `chrome://extensions` en Chrome 116 o posterior.
2. Activá **Modo de desarrollador** y elegí **Cargar descomprimida**.
3. Seleccioná la carpeta [extension](extension/), donde está `manifest.json`.
4. Abrí **Next Desk** desde el menú de extensiones. Podés fijar su icono para tener el panel a mano.

La carpeta incluye el panel compilado. Si ya tenías Next Desk cargada, usá **Recargar** en su tarjeta de extensiones y volvé a abrir el panel. [Guía de instalación local de Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Usar

- Elegí **Nuevo espacio**. Podés abrir una ventana nueva o marcar **Usar las pestañas de esta ventana** para incorporar lo que ya tenés abierto.
- Cada ventana de un espacio tiene una pestaña fijada de Next Desk con su nombre. Chrome suele mostrar solo el icono de las pestañas fijadas. Pasá el cursor por encima para ver el nombre completo. Next Desk vuelve a fijarla al principio si la cerrás, la movés, la desfijás o abrís un sitio desde ella.
- Seleccioná un espacio en el panel para enfocarlo. Si está cerrado, se abre una ventana con sus páginas, orden, pestañas fijadas, grupos y pestaña activa.
- Desde el menú **•••** de cada fila podés renombrar un espacio, mover la pestaña activa a otro espacio o eliminar el espacio. Al eliminarlo, las pestañas abiertas siguen en Chrome y la confirmación aparece en un aviso que se cierra solo.
- Presioná **Ctrl + Mayús + Y** en Windows o Linux, o **⌘ + Mayús + Y** en macOS, para alternar entre los últimos dos espacios que usaste. Podés cambiar la combinación en `chrome://extensions/shortcuts`.
- Hacé clic derecho sobre una pestaña y elegí **Mover a Next Desk…** para abrir el selector de destinos. El menú de la barra de pestañas está disponible desde Chrome 150. En versiones anteriores, la misma acción aparece con clic derecho dentro de la página.
- En **Copia de seguridad**, exportá un JSON o agregá los espacios de una copia previa. El archivo contiene las URLs completas de tus pestañas.

El guardado es automático y local al perfil de Chrome. Los espacios se abren a demanda desde el panel después de reiniciar Chrome. Si Chrome restaura una ventana, Next Desk busca su pestaña identificadora. También puede reconocer ventanas de versiones anteriores por las URLs, el orden y las pestañas fijadas. Cuando hay una coincidencia, podés vincular la ventana existente o abrir una copia. Si coinciden varias ventanas, usá **Vincular esta ventana** desde el panel de la que quieras conservar. El atajo puede enfocar una ventana recuperada y el autoguardado se reanuda cuando confirmás el vínculo. Las pestañas web se guardan como URLs, por lo que un formulario sin guardar puede perderse al cerrar su ventana. Las pestañas internas, salvo la página de nueva pestaña, y los archivos locales quedan fuera de la copia.

## Sincronizar entre equipos

[Configuración de Google Drive](GOOGLE-DRIVE.md) explica cómo registrar el cliente OAuth, probarlo en tu perfil y preparar una distribución con el mismo ID en todos los equipos.

## Compilar y verificar

El panel usa la versión gratuita de Arc UI. El código fuente se copia desde el registro oficial y se mantiene en [src/arc](src/arc/). La distribución incluye la [licencia MIT de Arc](extension/ARC-LICENSE.txt). Los ajustes locales permiten dar nombres accesibles a las acciones, traducir mensajes de importación y desactivar la selección de archivos durante una operación.

Con Node.js 22 o posterior y pnpm 10.32.1, ejecutá estos comandos desde esta carpeta:

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm exec playwright install chromium
pnpm test
```

La compilación deja los archivos del panel en `extension/assets`. La prueba carga la extensión en un perfil temporal y comprueba la creación, la navegación por teclado, el enfoque de espacios, el traslado de pestañas, el respaldo y la revinculación de ventanas tras reiniciar.

## Referencias de la decisión

| Referencia | Qué aporta |
| --- | --- |
| Chrome | Sus grupos se pueden cerrar y reabrir. Si solo querés recuperar un conjunto de pestañas, ya cubren buena parte del uso. [Ayuda de Chrome](https://support.google.com/chrome/answer/2391819) |
| Edge | Un selector de espacios de trabajo y grupos dentro de cada espacio. Desde Edge 158 también se puede cambiar en la misma ventana. [Ayuda de Microsoft](https://support.microsoft.com/en-us/edge/getting-started-with-microsoft-edge-workspaces) · [Notas de Edge 158](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-relnote-stable-channel?ranMID=24542) |
| Workona | Autoguarda pestañas, permite conservar recursos aparte. Para cambiar en la misma ventana, su documentación describe cómo mueve pestañas inactivas a una ventana minimizada. [Gestor de pestañas de Workona](https://workona.com/help/tab-manager/) · [Guía de espacios](https://workona.com/help/spaces/) |

La ventaja frente a los grupos de Chrome sería tener **un selector único de proyectos que active el conjunto completo de pestañas de cada uno**, con varios grupos dentro del mismo espacio. El recorrido sería abrir el panel, elegir «Trabajo» y seguir desde la última pestaña activa. Desde ahí podrías saltar a «Personal» o mover una pestaña puntual a otro espacio.
