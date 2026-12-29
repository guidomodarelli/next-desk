# Sincronización con Google Drive

Next Desk puede sincronizar los espacios de un mismo usuario entre instalaciones de Chrome. Se transmiten nombres, URLs completas, orden, grupos y pestañas fijadas, junto con las secciones y los espacios de cada una. La extensión solo solicita el permiso `drive.appdata` para su propia carpeta privada. El equipo sigue guardando sus espacios localmente si Drive deja de responder.

Antes de sincronizar enlaces de trabajo, usá el perfil y la cuenta laboral autorizados. La organización puede controlar tanto la instalación de la extensión como el acceso OAuth. La cuenta se verifica antes de cada sincronización. Para sincronizar con otra cuenta, usá un perfil de Chrome separado. [Controles de Google Workspace](https://support.google.com/accounts/answer/16668185) · [Opciones de distribución para empresas](https://developer.chrome.com/docs/webstore/cws-enterprise)

## Usar la versión de Chrome Web Store

La extensión de [Chrome Web Store](https://chromewebstore.google.com/detail/next-desk/oanjbcgkegjeppefnikbijciddgmfihb) ya incluye su cliente OAuth desde la 0.6.1. Hacé clic en el avatar y elegí **Conectar Google Drive**. Los pasos siguientes son para una instalación desde la carpeta `extension/`, que tiene otro ID y necesita un cliente propio.

## Crear el cliente OAuth

1. En Google Cloud, elegí un proyecto y habilitá **Google Drive API**.
2. En **Google Auth Platform**, configurá la marca y la audiencia de la aplicación. Si la aplicación externa está en pruebas, agregá la cuenta que va a probarla como usuario de prueba.
3. Agregá el alcance `https://www.googleapis.com/auth/drive.appdata` en **Acceso a los datos**.
4. En **Clientes**, creá un cliente de tipo **Chrome Extension**. Usá el nombre **Next Desk** y el ID de la extensión que figura en `chrome://extensions`.
5. Copiá el ID público del cliente que termina en `.apps.googleusercontent.com`. El manifiesto solo requiere ese ID.

[OAuth para extensiones de Chrome](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth) · [Datos de aplicación en Google Drive](https://developers.google.com/workspace/drive/api/guides/appdata)

## Configurar esta instalación

En la raíz del repositorio, creá `.env.local` y reemplazá el ejemplo por el ID del cliente de esta instalación.

```dotenv
NEXT_DESK_GOOGLE_CLIENT_ID=ID_DEL_CLIENTE.apps.googleusercontent.com
```

Ejecutá `pnpm build` o, si ya tenés el panel compilado, `node scripts/prepare-drive.mjs --local`. Ambos generan `extension/manifest.json` desde `manifest.template.json`. Git ignora tanto el resultado como `.env.local`. Para cambiar el manifiesto base, editá la plantilla.

En `chrome://extensions`, recargá Next Desk desde la misma carpeta `extension/` para conservar el ID y los espacios locales. Hacé clic en el avatar del extremo superior derecho y elegí **Conectar Google Drive**. La extensión pide permiso, carga los espacios de ese equipo y busca las copias de otros equipos.

Si antes usabas `NEXT_DESK_DRIVE_TARGET=pilot`, guardá tu ID en `.env.local` antes de actualizar el repositorio. El modo piloto sigue disponible para una prueba puntual y la siguiente compilación vuelve a usar la configuración local. Para dejar de sincronizar, desconectá la cuenta desde el panel. Sin esa variable, la compilación usa el cliente de la tienda y Google rechaza la conexión desde una instalación con otro ID.

## Preparar la misma extensión para varios equipos

Usá un ID de distribución estable en todos los dispositivos. La clave pública se obtiene de la ficha de la extensión en el panel de desarrolladores de Chrome Web Store. Registrá el cliente OAuth con el ID de esa ficha. [Clave del manifiesto e ID de extensión](https://developer.chrome.com/docs/extensions/reference/manifest/key)

```bash
pnpm build
NEXT_DESK_GOOGLE_CLIENT_ID='ID_DEL_CLIENTE' NEXT_DESK_EXTENSION_KEY='CLAVE_PÚBLICA' pnpm prepare:drive
```

La carpeta resultante es `dist/next-desk-drive/`. Podés cargarla descomprimida para hacer pruebas. Si cambia el ID respecto de una instalación anterior, exportá tus espacios desde la versión anterior e importalos antes de conectar Drive en la nueva. Para un piloto en una organización, coordiná la instalación y el alcance OAuth con su administrador.

## Qué pasa al sincronizar

- Cada instalación escribe un archivo propio en la carpeta privada de Next Desk en Drive. Si dos equipos cambian el mismo espacio a la vez, se conserva una copia con el sufijo «(conflicto)» solo cuando la otra versión tiene otro nombre o páginas que se perderían. Mientras un espacio está abierto, sus pestañas no cambian.
- Las secciones, su orden y la ubicación de cada espacio se sincronizan desde la 0.6.2. Actualizá Next Desk en todos los equipos. Si dos cambian lo mismo a la vez, ambos conservan una de las dos versiones. El plegado y el orden de los espacios dentro de cada sección quedan en cada instalación.
- Un cambio remoto espera si la ventana de ese espacio está abierta en este equipo. Las pestañas activas y los formularios siguen en su ventana.
- Al crear, renombrar o eliminar un espacio, o al abrir, cerrar, mover, reordenar o cambiar la URL de una pestaña, Next Desk sincroniza después de una pausa breve. El intervalo de unos dos minutos detecta cambios de otros equipos y vuelve a intentar cuando la conexión falla. También podés usar **Sincronizar ahora**.
- Al eliminar un espacio queda una marca en Drive, sin su nombre ni sus páginas, para que los demás equipos también lo eliminen. La marca se borra después de una semana, cuando todos los equipos activos la aplicaron.
- Un equipo que pasa más de una semana sin sincronizar deja de contar como activo. Otro equipo conserva sus espacios y retira su archivo de Drive. Cuando vuelve, reemplaza sus datos por lo último que haya en Drive y conserva los espacios abiertos y lo que se creó o cambió ahí sin sincronizar. El archivo de un equipo que quedó en la 0.7.0 o una versión anterior no se retira, y mientras exista se conservan las marcas.
- **Desconectar** detiene las escrituras y conserva tanto los espacios locales como los datos en Drive. La exportación JSON sigue disponible para un respaldo fuera de esta cuenta.
