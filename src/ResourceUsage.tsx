import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cpu, MemoryStick } from "lucide-react";
type Usage = { cpu: number | null; memory: number; processes: number };
export function ResourceUsage() {
  const [latest, update] = useState<Usage>();
  useEffect(() => {
    let closed = false,
      timer = 0;
    async function poll() {
      try {
        const value = await invoke<Usage>("usage");
        if (!closed) update(value);
      } catch {
        if (!closed) update(undefined);
      }
      if (!closed) timer = window.setTimeout(poll, 1000);
    }
    timer = window.setTimeout(poll, 350);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, []);
  const mb = latest ? Math.round(latest.memory / 1048576) : null;
  return (
    <span
      className="usage"
      title={
        "FretType 进程树（" +
        (latest?.processes ?? "—") +
        " 个进程），包括界面与插件。CPU 为整机占比，内存为工作集合计，共享页可能重复计算。"
      }
    >
      <Cpu size={14} /> CPU{" "}
      <strong>{latest?.cpu == null ? "—" : latest.cpu.toFixed(1) + "%"}</strong>
      <MemoryStick size={15} /> 内存{" "}
      <strong>{mb == null ? "—" : mb + " MiB"}</strong>
    </span>
  );
}
