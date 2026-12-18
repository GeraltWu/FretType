import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

export function useMinimized() {
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    let closed = false;
    let revision = 0;
    async function check() {
      const id = ++revision;
      const value = await win.isMinimized().catch(() => false);
      if (!closed && id === revision) setMinimized(value);
    }
    // WM_SIZE also fires for minimize/restore without a change of focus.
    const listener = win
      .onResized(check)
      .then(async (off) => {
        if (!closed) await check();
        return off;
      })
      .catch(() => undefined);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    void check();
    return () => {
      closed = true;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      void listener.then((off) => off?.());
    };
  }, []);
  return minimized;
}
