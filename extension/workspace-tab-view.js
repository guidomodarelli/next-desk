import { STORAGE_KEY } from "./workspace-model.js";
import { workspaceIdFromTabUrl } from "./workspace-tab.js";

const workspaceId = workspaceIdFromTabUrl(location.href);
const heading = document.getElementById("workspace-title");
const status = document.getElementById("workspace-status");
const scheme = window.matchMedia("(prefers-color-scheme: dark)");
let receivedUpdate = false;

function applyTheme() {
  document.documentElement.dataset.theme = scheme.matches ? "dark" : "light";
}

function showWorkspace(workspaces) {
  const workspace = workspaces.find((entry) => entry.id === workspaceId);
  document.title = workspace?.name ?? "Espacio no disponible · Next Desk";
  heading.textContent = workspace?.name ?? "Espacio no disponible";
  status.textContent = workspace
    ? "Abrí el panel lateral para administrar este espacio."
    : "Abrí el panel lateral para ver tus espacios.";
}

applyTheme();
scheme.addEventListener("change", applyTheme);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[STORAGE_KEY]) return;
  receivedUpdate = true;
  showWorkspace(changes[STORAGE_KEY].newValue ?? []);
});

try {
  const state = await chrome.storage.local.get(STORAGE_KEY);
  if (!receivedUpdate) showWorkspace(state[STORAGE_KEY] ?? []);
} catch {
  if (!receivedUpdate) {
    status.textContent = "No se pudo leer el espacio. Volvé a cargar esta pestaña.";
  }
}
