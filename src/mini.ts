import { getCurrentWindow, currentMonitor } from "@tauri-apps/api/window";
import {
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
} from "@tauri-apps/api/dpi";
import { useState, useRef } from "react";

type Bounds = {
  position: PhysicalPosition;
  size: PhysicalSize;
  maximized: boolean;
};
export function useMini() {
  const [mini, set] = useState(false),
    [changing, busy] = useState(false),
    [issue, error] = useState("");
  const full = useRef<Bounds | null>(null);
  const last = useRef<PhysicalPosition | null>(null);
  async function change() {
    if (changing) return;
    busy(true);
    error("");
    const w = getCurrentWindow();
    async function restore(b: Bounds) {
      await w.setAlwaysOnTop(false);
      await w.setResizable(true);
      await w.setDecorations(true);
      await w.setMinSize(new LogicalSize(760, 620));
      await w.setPosition(b.position);
      await w.setSize(b.size);
      if (b.maximized) await w.maximize();
      set(false);
      full.current = null;
    }
    try {
      if (full.current) {
        last.current = await w.outerPosition();
        await restore(full.current);
        return;
      }
      const maximized = await w.isMaximized();
      if (maximized) await w.unmaximize();
      full.current = {
        maximized,
        position: await w.outerPosition(),
        size: await w.innerSize(),
      };
      const monitor = await currentMonitor();
      await w.setMinSize(new LogicalSize(320, 160));
      await w.setDecorations(false);
      await w.setResizable(false);
      await w.setSize(new LogicalSize(344, 168));
      if (monitor) {
        const { position: p, size: s } = monitor.workArea;
        const box = await w.outerSize(),
          pad = Math.round(18 * monitor.scaleFactor);
        const x = p.x + s.width - box.width,
          y = p.y + s.height - box.height;
        const prev = last.current;
        await w.setPosition(
          prev && prev.x >= p.x && prev.x <= x && prev.y >= p.y && prev.y <= y
            ? prev
            : new PhysicalPosition(x - pad, p.y + pad),
        );
      }
      await w.setAlwaysOnTop(true);
      set(true);
    } catch (e) {
      if (!mini && full.current)
        await restore(full.current).catch(() => set(true));
      error("窗口切换失败 " + String(e));
    } finally {
      busy(false);
    }
  }
  function drag() {
    void getCurrentWindow()
      .startDragging()
      .catch((e) => error(String(e)));
  }
  return { mini, change, changing, issue, drag };
}
