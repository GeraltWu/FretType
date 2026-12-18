import { usePlugins, shortName } from "./usePlugins";
import { FolderOpen } from "lucide-react";
import { useMinimized } from "./useMinimized";
import { memo, useCallback, useMemo } from "react";
import { ResourceUsage } from "./ResourceUsage";
import { StereoMeter, Scale } from "./StereoMeter";
import { Headphones, VolumeX } from "lucide-react";
import { useMini } from "./mini";
import { PictureInPicture2, Maximize2, GripVertical } from "lucide-react";
import { keyName } from "./profiles";
import { Studio } from "./Studio";
import { Fretboard } from "./Fretboard";
import { initial, type Profile } from "./profiles";

import { Mapping, type Status } from "./Mapping";
import { createRoot } from "react-dom/client";
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AudioLines,
  RefreshCw,
  Play,
  Square,
  Activity,
  SlidersHorizontal,
  ListMusic,
  Cable,
} from "lucide-react";
import "./style.css";
import "./studio.css";
import "./layout.css";
import {
  Settings2,
  X,
  ChevronDown,
  PanelsTopLeft,
  Guitar,
  SlidersVertical,
} from "lucide-react";
import { useRef } from "react";

type Input = { name: string; channels: number; rate: number };
type Frame = {
  out_peak: [number, number];
  wet_peak: [number, number];
  fx?: {
    tone: string;
    processed: number;
    missed: number;
    latency: number;
    editor: boolean;
    editor_error: boolean;
  };
  buffer: number;
  output: Status;
  count: number;
  active: number | null;
  pending: boolean;
  entries: { at: number; kind: string; midi: number | null }[];
  rate: number;
  db: number;
  peak: number;
  wave: number[];
  midi: number | null;
  hz: number;
  cents: number;
  quality: number;
};
const names = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const note = (n: number) => names[n % 12] + (Math.floor(n / 12) - 1);
function Dial({ frame: f }: { frame?: Frame }) {
  const cents = f?.cents ?? 0;
  const active = f?.midi != null;
  const good = active && Math.abs(cents) <= 5;
  return (
    <section className="dial panel">
      <div className="label">
        <AudioLines />
        实时音高 <small>A4 · 440 Hz</small>
      </div>
      <div className="tuning">
        <svg viewBox="0 0 440 230" className="gauge">
          {Array.from({ length: 51 }, (_, i) => (
            <line
              key={i}
              x1="220"
              x2="220"
              y1="22"
              y2={i % 5 === 0 ? 44 : 32}
              stroke={
                i === 25 ? "#65e0b2" : i % 5 === 0 ? "#b1bbd0" : "#52617e"
              }
              strokeWidth={i === 25 ? 4 : 2}
              transform={"rotate(" + (i - 25) * 3.2 + " 220 212)"}
            />
          ))}
          {active && (
            <path
              d="M213 13 L227 13 L220 35Z"
              fill={good ? "#65e0b2" : "#ffbc73"}
              transform={"rotate(" + cents * 1.6 + " 220 212)"}
            />
          )}
          <g fill="#b2bcd1" fontSize="12" textAnchor="middle">
            <text x="220" y="61">
              0
            </text>
            <text x="50" y="206">
              −50
            </text>
            <text x="390" y="206">
              +50
            </text>
          </g>
          <text
            x="220"
            y="165"
            textAnchor="middle"
            fontSize="98"
            fontWeight="600"
            fill={good ? "#65e0b2" : "#f7f8fc"}
          >
            {active ? note(f!.midi!) : "—"}
          </text>
          <text
            x="220"
            y="208"
            textAnchor="middle"
            fontSize="20"
            fill="#c4cbdb"
          >
            {active ? f!.hz.toFixed(2) : "—"} Hz
          </text>
        </svg>
        <div className={"reading " + (good ? "live" : "")}>
          {active
            ? (good ? "音准居中" : cents > 0 ? "偏高" : "偏低") +
              "  " +
              (cents > 0 ? "+" : "") +
              cents.toFixed(1) +
              " 音分"
            : f
              ? "等待拨弦"
              : "等待启动"}
        </div>
      </div>
      <div className="strings">
        <span>标准调弦</span>
        {[40, 45, 50, 55, 59, 64].map((n, i) => (
          <div className={f?.midi === n ? "selected" : ""} key={n}>
            <small>{6 - i}</small>
            {note(n)}
          </div>
        ))}
      </div>
    </section>
  );
}
function Signal({ frame: f }: { frame?: Frame }) {
  const db = f?.db ?? -100;
  const scale = 49 / Math.max(f?.peak ?? 0, 0.02);
  return (
    <section className="panel signal">
      <div className="label">
        <Activity />
        输入信号 <small className="scopeCaption">波形自动缩放</small>
      </div>
      <svg className="scope" viewBox="0 0 512 112" preserveAspectRatio="none">
        <path
          stroke="#6cdeb8"
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          fill="none"
          d={
            f?.wave.length
              ? f.wave
                  .map(
                    (v, i) =>
                      (i ? "L" : "M") +
                      (i * 512) / 255 +
                      " " +
                      (56 - v * scale),
                  )
                  .join(" ")
              : "M0 56H512"
          }
        />
      </svg>
      <div className="row">
        输入电平{" "}
        <strong className={(f?.peak ?? 0) >= 0.99 ? "warn" : ""}>
          {(f?.peak ?? 0) >= 0.99 ? "削波风险  " : ""}
          {db <= -100 ? "−∞" : db.toFixed(1)} dBFS
        </strong>
      </div>
      <div className="meter">
        <i
          style={{
            clipPath:
              "inset(0 " +
              Math.min(100, Math.max(0, (-db * 100) / 60)) +
              "% 0 0)",
          }}
        />
      </div>
      <div className="ticks">
        {[-60, -48, -36, -24, -12, 0].map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      <div className="row bottom">
        检测质量{" "}
        <strong>
          {f?.midi != null ? (100 * f.quality).toFixed(1) + "%" : "—"}
        </strong>
      </div>
    </section>
  );
}
function Events({ f, running }: { f?: Frame; running: boolean }) {
  const entries = f?.entries.slice().reverse() ?? [];
  return (
    <section className="events panel">
      <div className="label">
        <ListMusic />
        拨弦事件 <em>{f?.count ?? 0} 次</em>
        <small>
          {!running
            ? "已停止"
            : f?.pending
              ? "确认中"
              : f?.active != null
                ? note(f.active) + " 延音中"
                : "等待拨弦"}
        </small>
      </div>
      <div className="columns">
        <span>时间 / 秒</span>
        <span>音名</span>
        <span>事件</span>
      </div>
      <div className="history scroll" tabIndex={0} aria-label="最近拨弦事件">
        {entries.length ? (
          entries.map((e) => (
            <div
              key={e.at}
              className={
                "entry " +
                (e.kind === "结束" || e.kind === "未确认" ? "quiet" : "")
              }
            >
              <time>{(e.at / 1000).toFixed(3)}</time>
              <strong>{e.midi == null ? "—" : note(e.midi)}</strong>
              <span>{e.kind}</span>
            </div>
          ))
        ) : (
          <div className="empty">
            <AudioLines size={35} strokeWidth={1.4} />
            <strong>{running ? "等待拨弦" : "暂无拨弦记录"}</strong>
            {running
              ? "请拨响一根琴弦"
              : "启动音频后，在这里查看拨弦和制音事件"}
          </div>
        )}
      </div>
      <div className="caption">保留最近 12 条记录 · 最新在上</div>
    </section>
  );
}

function useDisplaySetting(key: string, initial: boolean) {
  const [flag, setFlag] = useState(() => {
    try {
      return (
        (localStorage.getItem("display-" + key) ?? String(initial)) === "true"
      );
    } catch {
      return initial;
    }
  });
  return [
    flag,
    (next: boolean) => {
      setFlag(next);
      try {
        localStorage.setItem("display-" + key, String(next));
      } catch {}
    },
  ] as const;
}

function recall(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
const ProfileControls = memo(Studio);
const MapControls = memo(Mapping);
function App() {
  const { mini, change, changing, issue, drag } = useMini();
  const [profile, updateProfile] = useState<Profile>(initial);
  const [board, setBoard] = useState(false),
    [loaded, ready] = useState(false);
  const clearRequest = useCallback(() => selectFret(null), []);
  const libraryReady = useCallback(() => ready(true), []);
  const [request, selectFret] = useState<{ midi: number } | null>(null);

  const [saved, save] = useState<Frame>();
  const [inputs, setInputs] = useState<Input[]>([]);
  const [name, setName] = useState(""),
    [channel, setChannel] = useState(0);
  const [running, run] = useState(false),
    [busy, wait] = useState(false);
  const [error, fail] = useState(""),
    [frame, show] = useState<Frame>();
  const [batch, setBatch] = useState<number[] | null>(null);
  const locked = !!frame?.output.enabled || !loaded;
  const input = inputs.find((d) => d.name === name);

  const asio = input?.rate === 0;
  const [audible, hear] = useState(false),
    [volume, level] = useState(() => {
      const v = Number(recall("monitor-db", "-18"));
      return Number.isInteger(v) && v >= -60 && v <= 0 ? v : -18;
    });

  const vst = usePlugins(busy || running);
  const { selected } = vst;
  const [bypass, bypassSet] = useState(false);
  const plugin = asio ? selected : "";
  const fx = frame?.fx;
  const wet = !!plugin && !bypass;
  const mode = wet ? "效果" : "干声";

  const settings = useRef<HTMLDialogElement>(null);
  const [playOnly, setPlay] = useState(false);
  const [events, setEvents] = useState(false);
  const [wave, setWave] = useDisplaySetting("wave", true);
  const [dense, setDense] = useDisplaySetting("compact", false);
  const [meter, showMeter] = useDisplaySetting("meter", true);
  const perform = playOnly && !locked && batch === null;
  useEffect(() => {
    if (frame?.output.enabled) setPlay(false);
  }, [frame?.output.enabled]);

  async function effect(value: boolean | null) {
    try {
      await invoke("effect", { bypass: value });
      if (value !== null) bypassSet(value);
    } catch (e) {
      fail(String(e));
    }
  }
  async function changeSound(on: boolean, value: number) {
    if (!running || !asio || busy) return;
    try {
      await invoke("monitor", { db: on ? value : null });
      hear(on);
    } catch (e) {
      fail(String(e));
    }
  }
  const sound = asio && (
    <button
      className={"returnSound " + (audible ? "open" : "")}
      disabled={!running || busy || !frame?.buffer}
      title={
        audible
          ? "静音" + mode + "返听"
          : "开启" + mode + "返听 · 请调低耳机音量并关闭 Direct Monitor"
      }
      aria-label={audible ? "静音" + mode + "返听" : "开启" + mode + "返听"}
      aria-pressed={audible}
      onClick={() => changeSound(!audible, volume)}
    >
      {audible ? <Headphones size={16} /> : <VolumeX size={16} />}
      {!mini && (audible ? mode + "播放中" : mode + "返听")}
    </button>
  );
  function remember(device: string, ch: number) {
    try {
      localStorage.setItem("input-v2", JSON.stringify({ device, ch }));
    } catch {
      fail("当前设备选择无法保存");
    }
  }
  const refreshing = useRef(0);
  async function refresh() {
    const token = ++refreshing.current;
    wait(true);
    fail("");
    let last = { device: "", ch: 0 };
    try {
      last = JSON.parse(localStorage.getItem("input-v2") || "null") ?? last;
    } catch {}
    const savedName = name || last.device;
    const wanted =
      savedName === "Focusrite USB ASIO" ? "ASIO · " + savedName : savedName;
    const ch = name ? channel : last.ch;
    const ready = (ds: Input[]) => {
      if (ch >= 2 && ch < 256)
        ds = ds.map((d) =>
          d.rate === 0 && d.name === wanted ? { ...d, channels: ch + 1 } : d,
        );
      setInputs(ds);
      const found = ds.find((d) => d.name === wanted);
      const choice = found ?? ds[0];
      setName(choice?.name ?? "");
      setChannel(
        found && Number.isInteger(ch) && ch >= 0 && ch < found.channels
          ? ch
          : 0,
      );
      if (wanted && !found) fail("上次输入设备不可用，请确认设备和通道。");
      if (!ds.length) fail("未发现录音设备，请检查连接和 Windows 麦克风权限。");
    };
    try {
      const all = invoke<Input[]>("devices").then(
        (items) => ({ items, error: "" }),
        (e) => ({ items: [] as Input[], error: String(e) }),
      );

      const fast = await invoke<Input[]>("asio_devices");
      if (token !== refreshing.current) return;
      if (fast.length && (!wanted || fast.some((d) => d.name === wanted))) {
        ready(fast);
        void all.then(({ items }) => {
          if (token === refreshing.current)
            setInputs((previous) => [
              ...previous.filter((d) => !d.rate),
              ...items,
            ]);
        });
      } else {
        const full = await all;
        if (token !== refreshing.current) return;
        if (!fast.length && full.error) throw Error(full.error);
        ready([...fast, ...full.items]);
      }
    } catch (e) {
      if (token === refreshing.current) fail(String(e));
    } finally {
      if (token === refreshing.current) wait(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function probe() {
    wait(true);
    fail("");
    try {
      const count = await invoke<number>("asio_channels", { name });
      setInputs((prev) =>
        prev.map((d) => (d.name === name ? { ...d, channels: count } : d)),
      );
      if (channel >= count) {
        setChannel(0);
        remember(name, 0);
      }
    } catch (e) {
      fail("无法读取通道，请检查驱动和声卡连接 · " + String(e));
    } finally {
      wait(false);
    }
  }
  async function toggle() {
    wait(true);
    fail("");
    hear(false);
    show(undefined);
    try {
      if (running) {
        save(frame);
        run(false);
        await invoke("stop");
      } else {
        bypassSet(false);
        await invoke("start", { name, channel, plugin: plugin || null });
        save(undefined);
        run(true);
      }
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const minimized = useMinimized();
  const drainPeaks = useRef(false);
  useEffect(() => {
    if (minimized) {
      drainPeaks.current = running;
      return;
    }
    if (!running) return;
    let alive = true,
      timer = 0;
    async function poll() {
      try {
        const f = await invoke<Frame>("snapshot");
        if (alive) {
          // The first snapshot after restore drains peaks accumulated while hidden.
          if (drainPeaks.current) {
            f.wet_peak = [0, 0];
            f.out_peak = [0, 0];
            drainPeaks.current = false;
          }
          if (f.rate) show(f);
          timer = window.setTimeout(poll, 32);
        }
      } catch (e) {
        if (alive) {
          hear(false);
          run(false);
          show(undefined);
          fail(String(e));
          void invoke("stop");
        }
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [running, minimized]);

  const status = frame?.output;
  const stableStatus = useMemo(
    () => status,
    [status?.enabled, status?.held, status?.message, status?.sent],
  );
  const pitch = frame?.active ?? frame?.midi;
  const mapped = profile.rows.find((r) => r.midi === pitch);
  const listen = (
    <button
      className={running ? "stop" : "primary"}
      disabled={
        busy ||
        (!running && (!input || (!!plugin && (vst.scanning || vst.missing))))
      }
      onClick={toggle}
    >
      {running ? <Square size={15} /> : <Play size={15} fill="currentColor" />}
      {running ? "停止音频" : busy && plugin ? "正在加载…" : "启动音频"}
    </button>
  );
  return (
    <main
      className={
        mini
          ? "miniMode"
          : "desk" +
            (perform ? " perform" : "") +
            (dense ? " dense" : "") +
            (wave ? "" : " noWave")
      }
    >
      {mini && (
        <>
          <div className="floatBar">
            <div
              className="floatDrag"
              onMouseDown={(e) => {
                if (e.button === 0) drag();
              }}
              title="拖动置顶悬浮窗"
            >
              <GripVertical size={15} />
              <Activity size={18} /> FretType{" "}
              <small>{plugin ? shortName(plugin) : profile.name}</small>
            </div>
            {fx && (
              <button title="打开插件编辑器" onClick={() => effect(null)}>
                FX
              </button>
            )}
            {sound}
            <button
              title="还原主窗口"
              aria-label="还原主窗口"
              disabled={changing}
              onClick={change}
            >
              <Maximize2 size={15} />
            </button>
          </div>
          <div className="floatData">
            <strong className={"floatNote " + (pitch != null ? "live" : "")}>
              {pitch == null ? "—" : note(pitch)}
            </strong>
            <div className="floatLevel" title={name}>
              <small>
                IN {channel + 1}　
                {running
                  ? frame && frame.db > -100
                    ? frame.db.toFixed(1) + " dBFS"
                    : "等待信号"
                  : "未启动"}
              </small>
              <div className="meter">
                <i
                  style={{
                    clipPath:
                      "inset(0 " +
                      Math.min(
                        100,
                        Math.max(0, (-(frame?.db ?? -100) * 100) / 60),
                      ) +
                      "% 0 0)",
                  }}
                />
              </div>
            </div>
            <kbd className={frame?.output.held ? "live" : ""} title="对应按键">
              {frame?.output.held
                ? keyName(frame.output.held)
                : mapped
                  ? keyName(mapped.key)
                  : pitch == null
                    ? "—"
                    : "未绑定"}
            </kbd>
          </div>
        </>
      )}
      <header>
        <b>
          <span className="logo">
            <Activity />
          </span>
          FretType
        </b>

        <div className="seg modeSelect">
          <button aria-pressed={!perform} onClick={() => setPlay(false)}>
            <PanelsTopLeft size={15} />
            完整模式
          </button>
          <button
            aria-pressed={perform}
            disabled={locked || batch !== null}
            title={
              batch
                ? "请先完成批量绑定"
                : locked
                  ? "请先暂停键盘输出"
                  : "收起键位映射"
            }
            onClick={() => setPlay(true)}
          >
            <Guitar size={15} />
            演奏模式
          </button>
        </div>
        <span className={"status " + (running ? "live" : "")}>
          <i />
          {running ? "运行中" : "已停止"}
        </span>
        <button
          className="miniBtn"
          title="置顶悬浮窗"
          aria-label="置顶悬浮窗"
          disabled={changing}
          onClick={change}
        >
          <PictureInPicture2 size={17} />
          <span className="floatLabel">悬浮窗</span>
        </button>

        <button
          className="icon"
          aria-label="显示设置"
          title="显示设置 · FretType 0.8.0"
          onClick={() => settings.current?.showModal()}
        >
          <Settings2 size={17} />
        </button>
        {!mini && listen}
      </header>
      <dialog className="picker preferences" ref={settings}>
        <div className="pickerBody">
          <div className="pickerHead">
            <Settings2 size={18} />
            <h2>显示设置</h2>
            <button
              className="icon"
              aria-label="关闭设置"
              onClick={() => settings.current?.close()}
            >
              <X size={18} />
            </button>
          </div>
          <label>
            显示输入波形
            <input
              type="checkbox"
              checked={wave}
              onChange={(e) => setWave(e.target.checked)}
            />
          </label>
          <label>
            显示软效与返听电平
            <input
              type="checkbox"
              checked={meter}
              onChange={(e) => showMeter(e.target.checked)}
            />
          </label>
          <label>
            紧凑映射列表
            <input
              type="checkbox"
              checked={dense}
              onChange={(e) => setDense(e.target.checked)}
            />
          </label>
        </div>
      </dialog>
      {vst.panel}
      <div className="controls panel">
        <SlidersHorizontal size={18} />
        <label>
          输入设备
          <select
            title={name}
            disabled={busy || running}
            value={name}
            onChange={(e) => {
              remember(e.target.value, 0);
              setName(e.target.value);
              setChannel(0);
            }}
          >
            {inputs.map((d) => (
              <option key={d.name} value={d.name}>
                {d.rate === 0 ? d.name : "WASAPI · " + d.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="icon"
          title="刷新输入设备"
          disabled={busy || running}
          onClick={() => {
            void refresh();
            void vst.refresh();
          }}
        >
          <RefreshCw size={16} />
        </button>
        <label>
          通道
          <select
            disabled={busy || running}
            value={channel}
            onChange={(e) => {
              if (e.target.value === "probe") {
                void probe();
                return;
              }
              remember(name, +e.target.value);
              setChannel(+e.target.value);
            }}
          >
            {Array.from({ length: input?.channels ?? 0 }, (_, i) => (
              <option value={i} key={i}>
                IN {i + 1}
              </option>
            ))}
            {asio && <option value="probe">读取全部输入…</option>}
          </select>
        </label>

        <div className="driverReadout">
          {asio ? (
            frame?.buffer ? (
              <>
                <strong>{frame.rate / 1000} kHz</strong>
                <span>{frame.buffer} samples</span>
                <span>OUT 1 + 2</span>
              </>
            ) : (
              "采样率与缓冲跟随 ASIO 驱动"
            )
          ) : (
            "WASAPI · 仅识别"
          )}
        </div>
      </div>

      {asio && !mini && (
        <div className="fxbar">
          <span className={"fxbadge " + (fx && !bypass ? "active" : "")}>
            <SlidersVertical size={16} />
            VST3
          </span>
          <select
            aria-label="选择效果器"
            value={selected}
            title={selected || "选择效果器"}
            disabled={busy || running || vst.scanning}
            onChange={(e) => {
              vst.choose(e.target.value);
              bypassSet(false);
              fail("");
            }}
          >
            <option value="">干声 · 不加载插件</option>
            {(vst.missing || (selected && vst.scanning)) && (
              <option value={selected}>
                {shortName(selected)} · {vst.scanning ? "扫描中" : "未找到"}
              </option>
            )}
            {vst.labels.map(({ path, label }) => (
              <option key={path} value={path}>
                {label}
              </option>
            ))}
          </select>
          <button
            className="icon vstManage"
            disabled={busy || running}
            aria-label="VST3 插件目录"
            title="管理 VST3 目录和重新扫描"
            onClick={vst.open}
          >
            <FolderOpen size={16} />
          </button>

          <button
            disabled={!fx || busy}
            title="打开插件原生窗口，自动暂停键盘输出"
            onClick={() => effect(null)}
          >
            {fx?.editor ? "显示编辑器" : "编辑音色"}
          </button>
          <button
            disabled={!fx || busy}
            className={fx && bypass ? "stop" : ""}
            onClick={() => effect(!bypass)}
          >
            {fx && bypass ? "恢复效果" : "旁通"}
          </button>
          <div className="soundGroup">
            <div className="returnStrip">
              {sound}
              <input
                aria-label="返听音量"
                type="range"
                min="-60"
                max="0"
                step="1"
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  level(v);
                  try {
                    localStorage.setItem("monitor-db", String(v));
                  } catch {
                    fail("无法记住返听音量");
                  }
                  if (audible) void changeSound(true, v);
                }}
              />
              <output>{volume} dB</output>
            </div>
          </div>
        </div>
      )}

      {(error || issue) && (
        <p role="alert" className="warn">
          {issue || error}
        </p>
      )}
      <div className="workspace">
        {!mini && (
          <div className={"monitorStack" + (events ? " expanded" : "")}>
            <div className="monitorHead">
              <div className="seg switchView">
                <button aria-pressed={!board} onClick={() => setBoard(false)}>
                  演奏监视
                </button>
                <button aria-pressed={board} onClick={() => setBoard(true)}>
                  吉他指板
                </button>
              </div>
              <small>
                {pitch != null
                  ? note(pitch) +
                    (mapped ? " → " + keyName(mapped.key) : " · 未绑定")
                  : running
                    ? "等待拨弦"
                    : "音频未启动"}
              </small>
            </div>
            <div className="instruments">
              {board ? (
                <Fretboard
                  batch={batch}
                  rows={profile.rows}
                  note={note}
                  live={frame?.midi}
                  locked={locked}
                  choose={(midi) => {
                    setPlay(false);
                    selectFret({ midi });
                  }}
                />
              ) : (
                <Dial frame={frame} />
              )}
              <div className="monitorDetail">
                {events ? (
                  <Events f={frame ?? saved} running={running} />
                ) : (
                  <Signal frame={frame} />
                )}
                {asio && meter && !mini && !minimized && (
                  <div className="levelRack">
                    {plugin ? (
                      <StereoMeter
                        label="软效输出"
                        hint="插件输出 · 返听音量之前，静音或旁通时仍显示"
                        levels={frame?.wet_peak}
                      />
                    ) : null}
                    <Scale />
                    <StereoMeter
                      key={audible ? "on" : "off"}
                      label={audible ? "返听输出" : "返听静音"}
                      hint="音量和旁通处理之后，发送给声卡的峰值"
                      levels={audible ? frame?.out_peak : undefined}
                    />
                  </div>
                )}
              </div>
            </div>
            <button
              className="eventToggle"
              aria-expanded={events}
              onClick={() => setEvents(!events)}
            >
              <ListMusic size={16} />
              {events ? "返回输入信号" : "拨弦记录"}
              <em>{(frame ?? saved)?.count ?? 0}</em>
              <ChevronDown size={15} />
            </button>
          </div>
        )}
        <div className="lower panel">
          <div className="studioDock">
            <ProfileControls
              p={profile}
              apply={updateProfile}
              note={note}
              locked={locked || batch !== null}
              ready={libraryReady}
            />
          </div>
          <MapControls
            mini={mini ? { listen, issue: issue || error } : undefined}
            batch={batch}
            setBatch={setBatch}
            profile={profile}
            updateProfile={updateProfile}
            request={request}
            clear={clearRequest}
            loaded={loaded}
            running={running}
            status={stableStatus}
            note={note}
            current={frame?.active}
          />
        </div>
      </div>
      <footer>
        <span className="device">
          <Cable size={14} />
          {asio ? "ASIO" : "WASAPI"} · {running ? "运行中" : "待机"}
        </span>
        {asio && (
          <span
            className={
              "fxstatus " +
              (fx?.editor_error || fx?.tone?.includes("失败") ? "warn" : "")
            }
            title={
              fx
                ? "处理 " +
                  fx.processed +
                  " 块，错过 " +
                  fx.missed +
                  " 块，插件链延迟 " +
                  fx.latency +
                  " 帧"
                : ""
            }
          >
            {fx
              ? fx.editor_error
                ? "编辑器打开失败"
                : (bypass ? "干声旁通" : "效果运行中") +
                  " · " +
                  fx.tone +
                  " · " +
                  ((1000 * fx.latency) / frame!.rate).toFixed(1) +
                  " ms" +
                  (fx.missed ? " · 漏 " + fx.missed + " 块" : "")
              : busy && plugin
                ? "正在载入插件…"
                : running
                  ? "停止音频后可更换插件"
                  : vst.scanning
                    ? "正在扫描 VST3…"
                    : vst.error
                      ? "扫描失败，请检查插件目录"
                      : vst.missing
                        ? "插件未找到，请检查目录或选择干声"
                        : plugin
                          ? "启动音频后可编辑音色"
                          : vst.labels.length
                            ? "可选 VST3 · 默认干声"
                            : "点文件夹图标添加 VST3 目录"}
          </span>
        )}
        {!mini && !minimized && <ResourceUsage />}
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
