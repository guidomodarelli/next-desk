# Sincronización con Google Drive

Next Desk puede sincronizar los espacios de un mismo usuario entre instalaciones de Chrome. Se transmiten nombres, URLs completas, orden, grupos y pestañas fijadas. La extensión solo solicita el permiso `drive.appdata` para su propia carpeta privada. El equipo sigue guardando sus espacios localmente si Drive deja de responder.

Antes de sincronizar enlaces de trabajo, usá el perfil y la cuenta laboral autorizados. La organización puede controlar tanto la instalación de la extensión como el acceso OAuth. La cuenta se verifica antes de cada sincronización. Para sincronizar con otra cuenta, usá un perfil de Chrome separado. [Controles de Google Workspace](https://support.google.com/accounts/answer/16668185) · [Opciones de distribución para empresas](https://developer.chrome.com/docs/webstore/cws-enterprise)

## Crear el cliente OAuth

1. En Google Cloud, elegí un proyecto y habilitá **Google Drive API**.
2. En **Google Auth Platform**, configurá la marca y la audiencia de la aplicación. Si la aplicación externa está en pruebas, agregá la cuenta que va a probarla como usuario de prueba.
3. Agregá el alcance `https://www.googleapis.com/auth/drive.appdata` en **Acceso a los datos**.
4. En **Clientes**, creá un cliente de tipo **Chrome Extension**. Usá el nombre **Next Desk** y el ID de la extensión que figura en `chrome://extensions`.
5. Copiá el ID público del cliente que termina en `.apps.googleusercontent.com`. El manifiesto solo requiere ese ID.

[OAuth para extensiones de Chrome](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth) · [Datos de aplicación en Google Drive](https://developers.google.com/workspace/drive/api/guides/appdata)

## Probar una instalación existente

En el repositorio, compilá el panel y prepará el manifiesto de la misma carpeta que Chrome ya tiene cargada. Si Chrome carga esa misma carpeta, la configuración mantiene el ID de esa instalación y sus espacios locales.

```bash
pnpm build
NEXT_DESK_DRIVE_TARGET=pilot NEXT_DESK_GOOGLE_CLIENT_ID='ID_DEL_CLIENTE' pnpm prepare:drive
```

Este comando cambia `extension/manifest.json` en el checkout para uso local. Dejá ese cambio de configuración fuera del commit. Desde `chrome://extensions`, recargá Next Desk y abrí **Sincronización con Google Drive → Conectar Google Drive**. La extensión pide permiso, carga los espacios de ese equipo y busca las copias de otros equipos.

## Preparar la misma extensión para varios equipos

Usá un ID de distribución estable en todos los dispositivos. La clave pública se obtiene de la ficha de la extensión en el panel de desarrolladores de Chrome Web Store. Registrá el cliente OAuth con el ID de esa ficha. [Clave del manifiesto e ID de extensión](https://developer.chrome.com/docs/extensions/reference/manifest/key)

```bash
pnpm build
NEXT_DESK_GOOGLE_CLIENT_ID='ID_DEL_CLIENTE' NEXT_DESK_EXTENSION_KEY='CLAVE_PÚBLICA' pnpm prepare:drive
```

La carpeta resultante es `dist/next-desk-drive/`. Podés cargarla descomprimida para hacer pruebas. Si cambia el ID respecto de una instalación anterior, exportá tus espacios desde la versión anterior e importalos antes de conectar Drive en la nueva. Para un piloto en una organización, coordiná la instalación y el alcance OAuth con su administrador.

## Qué pasa al sincronizar

- Cada instalación escribe un archivo propio en la carpeta privada de Next Desk en Drive. Los cambios simultáneos en un espacio conservan una copia con el sufijo «(conflicto)».
- Un cambio remoto espera si la ventana de ese espacio está abierta en este equipo. Las pestañas activas y los formularios siguen en su ventana.
- Al crear, renombrar o eliminar un espacio, o al abrir, cerrar, mover, reordenar o cambiar la URL de una pestaña, Next Desk sincroniza después de una pausa breve. El intervalo de unos dos minutos detecta cambios de otros equipos y vuelve a intentar cuando la conexión falla. También podés usar **Sincronizar ahora**.
- **Desconectar** detiene las escrituras y conserva tanto los espacios locales como los datos en Drive. La exportación JSON sigue disponible para un respaldo fuera de esta cuenta.
