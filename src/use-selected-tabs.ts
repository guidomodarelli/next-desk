import { useEffect, useState } from "react";

/** Cuenta las pestañas seleccionadas en la ventana del panel. La activa siempre está incluida. */
export function useSelectedTabCount() {
  const [count, setCount] = useState(1);
  useEffect(() => {
    let version = 0;
    async function update() {
      const request = ++version;
      try {
        const tabs = await chrome.tabs.query({ currentWindow: true, highlighted: true });
        if (request === version) setCount(Math.max(1, tabs.length));
      } catch (error) {
        console.error("useSelectedTabCount:query failed", { error });
      }
    }
    const events = [chrome.tabs.onHighlighted, chrome.tabs.onRemoved, chrome.tabs.onAttached, chrome.tabs.onDetached] as const;
    for (const event of events) event.addListener(update);
    void update();
    return () => {
      version += 1;
      for (const event of events) event.removeListener(update);
    };
  }, []);
  return count;
}
