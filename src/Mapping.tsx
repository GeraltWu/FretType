import {
  physical,
  keyRows,
  shiftKey,
  batchBind,
  tuning,
  type Profile,
  type Row,
  keyName as label,
} from "./profiles";
import { useState, useRef, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Keyboard, Plus, X, Power, ArrowRight } from "lucide-react";
export type Status = {
  enabled: boolean;
  message: string;
  sent: number;
  held: number | null;
};
const range = (n: number, len: number) =>
  Array.from({ length: len }, (_, i) => i + n);
export function Mapping({
  mini,
  batch,
  setBatch,
  profile,
  updateProfile,
  request,
  clear,
  loaded,
  running,
  status,
  note,
  current,
}: {
  mini?: { listen: React.ReactNode; issue: string };
  batch: number[] | null;
  setBatch: (batch: number[] | null) => void;
  profile: Profile;
  updateProfile: (p: Profile) => void;
  request: { midi: number } | null;
  clear: () => void;
  loaded: boolean;
  running: boolean;
  status?: Status;
  note: (n: number) => string;
  current?: number | null;
}) {
  const [openPitch, expandPitch] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { rows, hotkey } = profile;
  function edit(next: Row[] | ((r: Row[]) => Row[])) {
    updateProfile({
      ...profile,
      rows: typeof next === "function" ? next(rows) : next,
    });
  }
  function setKey(hotkey: number) {
    updateProfile({ ...profile, hotkey });
  }
  const [mode, setMode] = useState("keep");
  const [shifted, shift] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const held = useRef("");
  const multi = batch !== null;
  function select(m: number) {
    if (batch)
      setBatch(
        batch.includes(m) ? batch.filter((n) => n !== m) : [...batch, m],
      );
  }
  function choose(key: number) {
    if (multi) {
      setTarget(key);
      notify("");
    } else assign(key);
  }
  const [pending, setPending] = useState<number | null>(null);
  const [index, pick] = useState<number | null>(null);
  const [notice, notify] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const selected =
    index === null
      ? undefined
      : (rows[index] ??
        (pending !== null
          ? { midi: pending, key: 0, hold: false }
          : undefined));

  const [working, wait] = useState(false);
  const busy = working || !loaded;
  const [error, fail] = useState("");
  const [problem, alternative] = error.split("|");
  const suggested = [120, 121, 122].includes(Number(alternative))
    ? Number(alternative)
    : 0;
  const enabled = running && !!status?.enabled;
  const bound = rows.find((r) => r.midi === current);
  const unused = range(39, 51).find((n) => !rows.some((r) => r.midi === n));
  function cancel() {
    dialog.current?.close();
    setPending(null);
    setTarget(null);
    shift(false);
    held.current = "";
    pick(null);
    notify("");
  }
  function assign(key: number) {
    if (enabled || busy || index === null) return;
    if (batch) {
      edit(batchBind(rows, batch, key, mode));
      setBatch(null);
    } else if (pending !== null)
      edit([...rows, { midi: pending, key, hold: false }]);
    else
      edit((prev) =>
        prev.map((row, i) => (i === index ? { ...row, key } : row)),
      );
    cancel();
  }
  useEffect(() => {
    if (index === null) return;
    if (enabled || busy) {
      cancel();
      return;
    }
    dialog.current?.showModal();
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [index, enabled, busy]);
  useEffect(() => {
    if (!request) return;
    if (!enabled && !busy) {
      if (batch) {
        select(request.midi);
        clear();
        return;
      }
      const i = rows.findIndex((r) => r.midi === request.midi);
      if (i === -1) setPending(request.midi);
      pick(i === -1 ? rows.length : i);
    }
    clear();
  }, [request]);
  function cap(key: number) {
    const linked = rows
      .filter(
        (r, i) =>
          r.key === key && (batch ? !batch.includes(r.midi) : i !== index),
      )
      .map((r) => note(r.midi));
    return (
      <button
        key={key}
        type="button"
        className={
          key === (batch ? target : selected?.key)
            ? "chosen"
            : linked.length
              ? "linked"
              : ""
        }
        aria-pressed={key === (batch ? target : selected?.key)}
        aria-label={"绑定 " + label(key)}
        title={linked.length ? "同时绑定 " + linked.join("、") : label(key)}
        onClick={() => choose(key)}
      >
        {label(key)}
        {linked.length > 0 && (
          <small>
            {linked.length === 1 ? linked[0] : linked.length + " 音"}
          </small>
        )}
      </button>
    );
  }
  async function toggle() {
    wait(true);
    fail("");
    try {
      await invoke("configure", { bindings: enabled ? [] : rows, hotkey });
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  if (mini) {
    const hint =
      mini.issue ||
      (multi
        ? "请返回主窗口完成批量绑定"
        : !rows.length
          ? "请返回主窗口添加映射"
          : !running
            ? "先启动音频，再开启键盘输出"
            : problem || status?.message || "运行中 · 键盘输出已关闭");
    return (
      <>
        <div className="floatButtons">
          {mini.listen}
          <button
            key={String(enabled)}
            className={enabled ? "armed" : running ? "primary" : ""}
            disabled={!running || busy || multi || (!enabled && !rows.length)}
            onClick={toggle}
          >
            <Keyboard size={16} />
            {enabled ? "暂停输出" : "开启键盘输出"}
          </button>
        </div>
        <div className="floatHint">
          <span
            title={hint}
            className={mini.issue || problem ? "warn" : enabled ? "live" : ""}
          >
            {hint}
          </span>
          <small>暂停 F{hotkey - 111}</small>
        </div>
      </>
    );
  }
  return (
    <section className="panel mapping">
      <div className="label">
        <Keyboard />
        键位映射 <em>{rows.length}</em>
        <small className={enabled ? "live" : "mapState"}>
          {enabled ? "输出中" : "输出关闭"}
        </small>
        <button
          className="add"
          style={{ marginLeft: "auto" }}
          disabled={enabled || busy}
          onClick={() => {
            setBatch(multi ? null : []);
            setMode("keep");
          }}
        >
          {multi ? "取消" : "批量绑定"}
        </button>
        {batch ? (
          <button
            className="primary"
            disabled={!batch.length}
            onClick={() => pick(-1)}
          >
            选键 · {batch.length}
          </button>
        ) : (
          <button
            className="add"
            disabled={enabled || busy || unused === undefined}
            onClick={() => {
              edit([...rows, { midi: unused!, key: 65, hold: false }]);
              requestAnimationFrame(() => {
                const el = scroller.current;
                if (el) el.scrollTop = el.scrollHeight;
              });
            }}
          >
            <Plus size={15} />
            添加
          </button>
        )}
      </div>
      {batch ? (
        <div className="batchTools">
          <button onClick={() => setBatch(rows.map((r) => r.midi))}>
            全选已绑定
          </button>
          <button onClick={() => setBatch([...tuning])}>六根空弦</button>
          <button onClick={() => setBatch([])}>清空</button>
          <small>已选 {batch.length}</small>
        </div>
      ) : (
        <div className="binding columns">
          <span>音高</span>
          <span />
          <span>按键</span>
          <span>模式</span>
        </div>
      )}
      <div className="bindings scroll" ref={scroller}>
        {batch ? (
          <div className="pitchList">
            {range(39, 51).map((m) => {
              const r = rows.find((row) => row.midi === m);
              return (
                <button
                  aria-pressed={batch.includes(m)}
                  key={m}
                  aria-label={"选择 " + note(m)}
                  onClick={() => select(m)}
                >
                  {note(m)}
                  <small>{r ? label(r.key) : "—"}</small>
                </button>
              );
            })}
          </div>
        ) : rows.length ? (
          <>
            {rows.map((r, i) => {
              const update = (change: Partial<typeof r>) =>
                edit(rows.map((x, j) => (j === i ? { ...x, ...change } : x)));
              return (
                <fieldset
                  key={i}
                  disabled={enabled || busy}
                  className={current === r.midi ? "matched" : ""}
                >
                  <select
                    aria-label="音高"
                    onPointerDown={() => expandPitch(i)}
                    onFocus={() => expandPitch(i)}
                    onBlur={() => expandPitch(null)}
                    value={r.midi}
                    onChange={(e) => update({ midi: +e.target.value })}
                  >
                    {(openPitch === i ? range(39, 51) : [r.midi]).map((m) => (
                      <option
                        key={m}
                        value={m}
                        disabled={rows.some((x) => x !== r && x.midi === m)}
                      >
                        {note(m)}
                      </option>
                    ))}
                  </select>
                  <ArrowRight size={14} />
                  <button
                    className="keyField"
                    aria-haspopup="dialog"
                    aria-label={note(r.midi) + " 绑定 " + label(r.key)}
                    title="点击后按实体键或选择屏幕按键"
                    onClick={() => pick(i)}
                  >
                    {label(r.key)}
                    <Keyboard size={14} />
                  </button>
                  <select
                    aria-label="模式"
                    value={+r.hold}
                    onChange={(e) => update({ hold: !!+e.target.value })}
                  >
                    <option value={0}>点按</option>
                    <option value={1}>按住</option>
                  </select>
                  <button
                    className="icon remove"
                    title="删除映射"
                    onClick={() => edit(rows.filter((x) => x !== r))}
                  >
                    <X size={14} />
                  </button>
                </fieldset>
              );
            })}
          </>
        ) : (
          <div className="empty">添加音符，设置对应的按键</div>
        )}
      </div>
      <div className="output">
        <label>
          暂停键
          <select
            value={hotkey}
            disabled={enabled || busy}
            onChange={(e) => {
              setKey(+e.target.value);
              fail("");
            }}
          >
            {[120, 121, 122].map((k) => (
              <option key={k} value={k}>
                F{k - 111}
              </option>
            ))}
          </select>
        </label>
        <small>
          {status?.held
            ? "按住 " + label(status.held)
            : "已发送 " + (status?.sent ?? 0) + " 次"}
        </small>
        <button
          key={String(enabled)}
          className={enabled ? "stop" : "primary"}
          disabled={!running || busy || multi || (!enabled && !rows.length)}
          onClick={toggle}
        >
          <Power size={15} />
          {enabled ? "暂停输出" : "开启键盘输出"}
        </button>
      </div>
      <div
        className={"hint " + (error ? "warn" : enabled ? "live" : "")}
        title={problem || status?.message}
      >
        {multi
          ? "可在音高列表或指板多选，再点「选键」。"
          : problem ||
            status?.message ||
            (running
              ? "开启后切换到目标窗口，切走自动暂停"
              : "先启动音频，再开启键盘输出")}
        {suggested && !multi ? (
          <button
            className="suggest"
            onClick={() => {
              setKey(suggested);
              fail("");
            }}
          >
            改用 F{suggested - 111}
          </button>
        ) : null}
        {bound ? "　" + note(bound.midi) + " → " + label(bound.key) : ""}
      </div>
      <dialog
        ref={dialog}
        className="picker fullKeys"
        aria-labelledby="pick-title"
        onCancel={cancel}
        onClick={(e) => {
          if (e.target === e.currentTarget) cancel();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            cancel();
            return;
          }
          if (e.target instanceof HTMLSelectElement) return;
          if (e.key === "Tab" && e.shiftKey) {
            held.current = "";
            return;
          }
          e.preventDefault();
          if (e.repeat) return;
          if (e.metaKey) {
            held.current = "";
            notify("不支持系统键");
            return;
          }
          if (/^(Control|Shift|Alt)(Left|Right)$/.test(e.code)) {
            held.current = held.current ? "blocked" : e.code;
            notify("松开修饰键即可选择，Esc 取消");
            return;
          }
          held.current = "";
          if (e.ctrlKey || e.altKey) {
            notify("请单独按下并松开 Ctrl 或 Alt");
            return;
          }
          const key = physical(e.code, e.shiftKey);
          if (key) choose(key);
          else notify("保留系统键及 F9–F12。Esc 可在屏幕键盘上选择。");
        }}
        onKeyUp={(e) => {
          if (e.code === held.current && held.current) {
            e.preventDefault();
            held.current = "";
            const key = physical(e.code);
            if (key) choose(key);
          }
        }}
      >
        {(selected || (batch && index === -1)) && (
          <div className="pickerBody">
            <div className="pickerHead">
              <Keyboard size={20} />
              <h2 id="pick-title">
                为{" "}
                <span>
                  {batch ? batch.length + " 个音高" : note(selected!.midi)}
                </span>{" "}
                选择按键
              </h2>
              <button
                className="icon"
                title="取消"
                aria-label="取消"
                onClick={cancel}
              >
                <X size={17} />
              </button>
            </div>
            <p role="status" className={notice ? "warn" : ""}>
              {notice ||
                "按实体键或点击键帽。单独按下并松开修饰键可绑定，Esc 取消。"}
            </p>
            <div className="keyOptions">
              <button aria-pressed={shifted} onClick={() => shift(!shifted)}>
                Shift 符号
              </button>
              <small>符号按美式键盘布局显示</small>
            </div>
            <div className="keybed">
              {keyRows.map((row, i) => (
                <div className={"keyRow line" + i} key={i}>
                  {row.map((k) => cap(shifted ? shiftKey(k) : k))}
                </div>
              ))}
            </div>
            {batch && (
              <div className="batchApply">
                <div>
                  <strong>{target ? label(target) : "等待选键"}</strong>
                  <small>
                    覆盖 {rows.filter((r) => batch.includes(r.midi)).length} ·
                    新增{" "}
                    {
                      batch.filter((m) => !rows.some((r) => r.midi === m))
                        .length
                    }
                  </small>
                </div>
                <select
                  aria-label="批量模式"
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option value="keep">保留模式，新增点按</option>
                  <option value="tap">全部点按</option>
                  <option value="hold">全部按住</option>
                </select>
                <button
                  className="primary"
                  disabled={!target}
                  onClick={() => target && assign(target)}
                >
                  应用到 {batch.length} 个音高
                </button>
              </div>
            )}
            <div className="legend">
              <span>当前键位</span>
              <span>已绑定其他音符</span>
              <small>多个音符可共用一个按键</small>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
