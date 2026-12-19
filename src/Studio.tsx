import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  WandSparkles,
  FolderOpen,
  X,
  Download,
  Upload,
  Save,
  Trash2,
  Library,
  Check,
} from "lucide-react";
import {
  type Profile,
  type Scale,
  pitches,
  keyName,
  generate,
  buildPresets,
  scales,
} from "./profiles";
type LibraryData = { version: 1; profiles: Profile[]; selected: string | null };
const tabs = ["内置预设", "映射生成器", "我的配置", "保存与导出"];
export function Studio({
  tuning,
  presets,
  p,
  apply,
  note,
  locked,
  ready,
}: {
  tuning: number[];
  presets: ReturnType<typeof buildPresets>;
  p: Profile;
  apply: (p: Profile) => void;
  note: (m: number) => string;
  locked: boolean;
  ready: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [lib, setLib] = useState<LibraryData>({
    version: 1,
    profiles: [],
    selected: null,
  });
  const [fault, fatal] = useState("");
  const [busy, wait] = useState(false);
  const [tab, select] = useState(0),
    [pre, preset] = useState(0);
  const [sequence, seq] = useState("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
    [root, start] = useState(tuning[0]),
    [scale, rule] = useState<Scale>("半音递增"),
    [intervals, steps] = useState("2, 2, 3, 2, 3"),
    [hold, mode] = useState(false);
  useEffect(() => {
    start(tuning[0]);
    setPending(undefined);
    saveBackup(undefined);
    if (presets.some((preset) => preset.rows === p.rows)) base(p);
  }, [tuning]);
  const [name, rename] = useState(""),
    [message, info] = useState("");
  const [chosen, choose] = useState<Profile>();
  const [confirm, ask] = useState("");
  const [backup, saveBackup] = useState<Profile>();
  const [baseline, base] = useState(p);
  const dirty = JSON.stringify(p) !== JSON.stringify(baseline);
  useEffect(() => {
    invoke<LibraryData>("load_library")
      .then((data) => {
        setLib(data);
        const last = data.profiles.find((a) => a.name === data.selected);
        if (last) {
          apply(last);
          base(last);
        }
      })
      .catch((e) => fatal("配置库读取失败，已禁止覆盖。" + String(e)))
      .finally(ready);
  }, []);
  function open(i: number) {
    setPending(undefined);
    select(i);
    ask("");
    info("");
    rename(p.name);
    choose(lib.profiles[0]);
    dialog.current?.showModal();
  }
  function replace(next: Profile) {
    info("");
    setPending(undefined);
    saveBackup(p);
    apply(next);
    dialog.current?.close();
  }
  async function persist(data: LibraryData) {
    await invoke("save_library", { library: data });
    setLib(data);
  }
  async function execute(task: () => Promise<void>) {
    if (busy) return;
    info("");
    wait(true);
    try {
      await task();
    } catch (e) {
      info(String(e));
    } finally {
      wait(false);
    }
  }
  const draft: Profile = { ...p, rows: [...p.rows], name: name.trim() };
  const existing = lib.profiles.some((a) => a.name === draft.name);
  async function save() {
    if (existing && confirm !== "save") {
      ask("save");
      return;
    }
    const updated = [
      draft,
      ...lib.profiles.filter((a) => a.name !== draft.name),
    ];
    await persist({ version: 1, profiles: updated, selected: draft.name });
    apply(draft);
    base(draft);
    dialog.current?.close();
  }

  const local = lib.profiles.find((a) => a.name === p.name && a === baseline);
  const [pending, setPending] = useState<Profile>();
  async function switchProfile(next: Profile) {
    if (lib.profiles.includes(next)) {
      await persist({ ...lib, selected: next.name });
      base(next);
    } else if (presets.some((a) => a.rows === next.rows)) {
      base(next);
    }
    replace(next);
  }
  function quick(next: Profile) {
    if (dirty) {
      setPending(next);
      return;
    }
    void execute(() => switchProfile(next));
  }
  async function renameSaved() {
    if (!local || existing || !valid) return;
    const updated = lib.profiles.map((a) => (a === local ? draft : a));
    await persist({ ...lib, profiles: updated, selected: draft.name });
    apply(draft);
    base(draft);
    dialog.current?.close();
  }
  let preview: Profile | undefined,
    err = "";
  if (tab === 0)
    preview = { ...p, rows: presets[pre].rows, name: presets[pre].name };
  if (tab === 1)
    try {
      preview = {
        ...p,
        name: "自定义 · " + scale,
        rows: generate(sequence, root, scale, intervals, hold, tuning),
      };
    } catch (e) {
      err = (e as Error).message;
    }
  if (tab === 2) preview = chosen;
  if (tab === 3) preview = draft;
  const valid = draft.name.length > 0 && p.rows.length > 0;
  return (
    <>
      <div className="profileRow">
        <small>配置</small>
        <select
          aria-label="切换映射配置"
          title={p.name}
          value=""
          disabled={locked || busy}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "new") {
              quick({ ...p, name: "新建配置", rows: [] });
              return;
            }
            const index = Number(value.slice(1));
            if (value.startsWith("s")) quick(lib.profiles[index]);
            if (value.startsWith("p"))
              quick({
                ...p,
                name: presets[index].name,
                rows: presets[index].rows,
              });
          }}
        >
          <option hidden value="">
            {p.name}
            {dirty ? " · 未保存" : ""}
          </option>
          {lib.profiles.length > 0 && (
            <optgroup label="我的配置">
              {lib.profiles.map((a, i) => (
                <option key={a.name} value={"s" + i}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="内置预设">
            {presets.map((a, i) => (
              <option key={a.name} value={"p" + i}>
                {a.name}
              </option>
            ))}
          </optgroup>
          <option value="new">＋ 新建空白配置</option>
        </select>
        <button
          className="icon"
          aria-label="保存配置"
          title="保存、另存或导出"
          disabled={locked || busy}
          onClick={() => open(3)}
        >
          <Save size={16} />
        </button>
        <button
          disabled={locked || busy}
          onClick={() => open(2)}
          title="管理配置、预览与导入"
        >
          <FolderOpen size={15} />
          管理
        </button>
        <button
          className="generator"
          disabled={locked || busy}
          onClick={() => open(1)}
        >
          <WandSparkles size={15} />
          生成器
        </button>
      </div>
      {pending && !locked && (
        <div className="profileAlert">
          <span>有未保存的修改</span>
          <button disabled={busy} onClick={() => setPending(undefined)}>
            取消
          </button>
          <button
            disabled={busy}
            onClick={() => execute(() => switchProfile(pending))}
          >
            仍然切换
          </button>
        </div>
      )}
      {message && !dialog.current?.open && (
        <small className="warn">{message}</small>
      )}
      <dialog
        className="picker studio"
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className="pickerBody">
          <div className="pickerHead">
            <Library size={20} />
            <h2>映射配置</h2>
            <button
              className="icon"
              aria-label="关闭配置"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          <nav>
            {tabs.map((t, i) => (
              <button
                key={t}
                disabled={busy}
                aria-pressed={tab === i}
                onClick={() => open(i)}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="studioGrid">
            <div className="forms">
              {tab === 0 && (
                <>
                  {presets.map((a, i) => (
                    <button
                      key={a.name}
                      aria-pressed={pre === i}
                      onClick={() => preset(i)}
                    >
                      {a.name}
                      {pre === i && <Check size={15} />}
                    </button>
                  ))}
                  <small>{presets[pre].desc}</small>
                </>
              )}
              {tab === 1 && (
                <>
                  <label>
                    按键序列
                    <input
                      aria-label="按键序列"
                      maxLength={160}
                      value={sequence}
                      onChange={(e) => seq(e.target.value)}
                    />
                  </label>
                  <small>
                    可输入 ABC、!?、空格、[Ctrl]、[Alt]、[Enter] 等。逗号键用
                    [Comma]。
                  </small>
                  <label>
                    排列规则
                    <select
                      value={scale}
                      onChange={(e) => rule(e.target.value as Scale)}
                    >
                      {Object.keys(scales).map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  {scale !== "全部空弦" && (
                    <label>
                      起始音
                      <select
                        value={root}
                        onChange={(e) => start(+e.target.value)}
                      >
                        {pitches.map((m) => (
                          <option key={m} value={m}>
                            {note(m)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {scale === "自定义音程" && (
                    <label>
                      循环半音步长
                      <input
                        value={intervals}
                        onChange={(e) => steps(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    触发模式
                    <select
                      value={+hold}
                      onChange={(e) => mode(!!+e.target.value)}
                    >
                      <option value={0}>点按</option>
                      <option value={1}>按住</option>
                    </select>
                  </label>
                </>
              )}
              {tab === 2 && (
                <>
                  <button
                    className="add"
                    disabled={busy}
                    onClick={() =>
                      execute(async () => {
                        const a = await invoke<Profile | null>(
                          "import_profile",
                        );
                        if (a) {
                          ask("");
                          choose(a);
                          info("已读取 JSON，应用后可另存到本机。");
                        }
                      })
                    }
                  >
                    <Upload size={15} />
                    导入 JSON
                  </button>
                  <div className="savedList scroll">
                    {lib.profiles.length ? (
                      lib.profiles.map((a) => (
                        <button
                          key={a.name}
                          aria-pressed={a === chosen}
                          disabled={busy}
                          onClick={() => {
                            ask("");
                            info("");
                            choose(a);
                          }}
                        >
                          {a.name}
                        </button>
                      ))
                    ) : (
                      <small>暂无本地配置</small>
                    )}
                  </div>
                  {chosen && lib.profiles.includes(chosen) && (
                    <button
                      className="stop"
                      disabled={busy || !!fault}
                      onClick={() =>
                        execute(async () => {
                          if (confirm !== "delete") {
                            ask("delete");
                            return;
                          }
                          const profiles = lib.profiles.filter(
                            (a) => a !== chosen,
                          );
                          await persist({
                            ...lib,
                            profiles,
                            selected:
                              lib.selected === chosen.name
                                ? null
                                : lib.selected,
                          });
                          choose(profiles[0]);
                          ask("");
                          info("已删除保存的副本，当前映射仍保留。");
                        })
                      }
                    >
                      <Trash2 size={15} />
                      {confirm === "delete" ? "确认删除此配置" : "删除配置"}
                    </button>
                  )}
                </>
              )}
              {tab === 3 && (
                <>
                  <label>
                    配置名称
                    <input
                      maxLength={40}
                      value={name}
                      onChange={(e) => {
                        rename(e.target.value);
                        ask("");
                        info("");
                      }}
                    />
                  </label>
                  <small>
                    保存当前映射和暂停键。下次打开会恢复上次保存或加载的本地配置，键盘输出仍然关闭。
                  </small>
                  <button
                    disabled={busy || !valid}
                    onClick={() =>
                      execute(async () => {
                        if (await invoke("export_profile", { profile: draft }))
                          info("已导出 JSON 文件");
                      })
                    }
                  >
                    <Download size={15} />
                    导出 JSON
                  </button>
                  {!valid && <small>请填写名称并至少保留一个音符。</small>}

                  {local && !existing && valid && (
                    <button
                      disabled={busy || !!fault}
                      onClick={() => execute(renameSaved)}
                    >
                      重命名并保存
                    </button>
                  )}
                  {existing && (
                    <small className="warn">
                      已有同名配置。可修改名称另存。
                    </small>
                  )}
                </>
              )}
            </div>
            <div className="preview">
              <div className="summary">
                {preview?.name || "映射预览"}
                <small>
                  {preview?.rows.length ?? 0} 条 · F
                  {(preview?.hotkey ?? p.hotkey) - 111}
                </small>
              </div>
              <div
                className="scroll"
                key={tab + "-" + pre + "-" + preview?.name}
              >
                {preview?.rows.map((r) => (
                  <div key={r.midi}>
                    <strong>{note(r.midi)}</strong>
                    <span>→</span>
                    <strong>{keyName(r.key)}</strong>
                    <small>{r.hold ? "按住" : "点按"}</small>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="studioFoot">
            <small role="status" className={err || fault ? "warn" : ""}>
              {err ||
                fault ||
                message ||
                (tab === 3
                  ? "导出文件与本地保存相互独立。"
                  : "应用将替换当前映射，可撤销最近一次替换。")}
            </small>
            {backup && tab !== 3 && (
              <button
                disabled={busy}
                onClick={() => {
                  apply(backup);
                  saveBackup(undefined);
                  dialog.current?.close();
                }}
              >
                撤销替换
              </button>
            )}
            {tab === 3 ? (
              <button
                className="primary"
                disabled={busy || !!fault || !valid}
                onClick={() => execute(save)}
              >
                {confirm === "save"
                  ? "确认覆盖"
                  : local && !existing
                    ? "另存为"
                    : "保存到本机"}
              </button>
            ) : (
              <button
                className="primary"
                disabled={busy || !preview || locked}
                onClick={() =>
                  execute(async () => {
                    if (preview) {
                      await switchProfile(preview);
                    }
                  })
                }
              >
                应用映射
              </button>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
