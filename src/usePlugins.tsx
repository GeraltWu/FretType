import { useEffect, useState, useRef, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderPlus, RefreshCw, X } from "lucide-react";

type Library = {
  defaults: string[];
  custom: string[];
  unavailable: string[];
  plugins: string[];
  legacy?: string;
};
export function shortName(path: string) {
  return path
    .split(/[\\/]/)
    .pop()!
    .replace(/\.vst3$/i, "");
}
export function usePlugins(locked: boolean) {
  const [lib, set] = useState<Library>({
    defaults: [],
    custom: [],
    unavailable: [],
    plugins: [],
  });
  const [scanning, scan] = useState(true);
  const [error, fail] = useState("");
  const [selected, select] = useState(() => {
    try {
      return localStorage.getItem("last-vst3") || "";
    } catch {
      return "";
    }
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  function choose(path: string) {
    select(path);
    try {
      localStorage.setItem("last-vst3", path);
    } catch {
      fail("无法记住插件选择");
    }
  }
  async function refresh(add = false, remove: string | null = null) {
    if (pending.current || locked) return;
    pending.current = true;
    scan(true);
    fail("");
    try {
      const data = await invoke<Library>("plugins", { add, remove });
      set(data);
      if (selected && !/[\\/]/.test(selected) && data.legacy) {
        const migrated = data.plugins.find(
          (p) => p === data.legacy + "\\" + selected,
        );
        if (migrated) choose(migrated);
      }
    } catch (e) {
      fail(String(e));
    } finally {
      pending.current = false;
      scan(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of lib.plugins) {
      const n = shortName(p).toLowerCase();
      counts.set(n, (counts.get(n) || 0) + 1);
    }
    return lib.plugins.map((path) => {
      const name = shortName(path);
      return {
        path,
        label:
          counts.get(name.toLowerCase())! > 1
            ? name + " · " + path.slice(0, path.lastIndexOf("\\"))
            : name,
      };
    });
  }, [lib]);
  const missing = !!selected && !scanning && !lib.plugins.includes(selected);
  const disabled = locked || scanning;
  const panel = (
    <dialog className="picker vstFolders" ref={dialog}>
      <div className="pickerBody">
        <div className="pickerHead">
          <h2>VST3 插件目录</h2>
          <button
            className="icon"
            aria-label="关闭插件目录"
            onClick={() => dialog.current?.close()}
          >
            <X size={17} />
          </button>
        </div>
        <p>自动搜索子文件夹。只添加可信目录，启动音频时才加载选中的插件。</p>
        <div className="roots">
          {[...lib.defaults, ...lib.custom].map((path) => (
            <div key={path}>
              <span>
                <small>
                  {lib.defaults.includes(path) ? "系统默认" : "自定义"}
                  {lib.unavailable.includes(path) ? " · 目录不可用" : ""}
                </small>
                {path}
              </span>
              {lib.custom.includes(path) && (
                <button
                  disabled={disabled}
                  title="仅移除搜索目录，保留磁盘文件"
                  onClick={() => void refresh(false, path)}
                >
                  移除
                </button>
              )}
            </div>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="folderActions">
          <small>
            {scanning ? "正在扫描…" : labels.length + " 个插件候选"}
          </small>
          <button disabled={disabled} onClick={() => void refresh()}>
            <RefreshCw size={14} />
            重新扫描
          </button>
          <button
            className="primary"
            disabled={disabled}
            onClick={() => void refresh(true)}
          >
            <FolderPlus size={15} />
            添加目录
          </button>
        </div>
      </div>
    </dialog>
  );
  return {
    selected,
    choose,
    scanning,
    missing,
    error,
    labels,
    panel,
    open: () => dialog.current?.showModal(),
    refresh,
  };
}
