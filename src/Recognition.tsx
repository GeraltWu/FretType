import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SlidersHorizontal, X } from "lucide-react";
import {
  motionLabel,
  calibrate,
  defaultLevels,
  score,
  strength,
  type Hit,
  type Levels,
} from "./metrics";
export function savedLevels(key: string): Levels {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    if (
      v &&
      [v.gate, v.light, v.strong].every(Number.isInteger) &&
      v.gate >= -70 &&
      v.gate <= -20 &&
      v.gate < v.light &&
      v.light < v.strong &&
      v.strong <= 0
    )
      return v;
  } catch {}
  return defaultLevels;
}
export function Recognition({
  techniques,
  setTechniques,
  running,
  locked,
  levels,
  apply,
  note,
}: {
  techniques: number;
  setTechniques: (next: number) => Promise<void>;
  running: boolean;
  locked: boolean;
  levels: Levels;
  apply: (v: Levels) => Promise<void>;
  note: (n: number) => string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [samples, setSamples] = useState<(number | null)[]>([null, null, null]);
  const [tab, setTab] = useState(0);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [hits, setHits] = useState<Hit[]>();
  const [dead, setDead] = useState<[number, number][]>([]);
  const [chords, setChords] = useState<[number, number][]>([]);
  const [ref, setRef] = useState("");
  const [gate, setGate] = useState(levels.gate);
  async function task(label: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setMessage("");
    try {
      await work();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy("");
    }
  }
  async function save(next: Levels) {
    await apply(next);
    setGate(next.gate);
    setHits(undefined);
    setMessage("已应用到当前设备和通道。");
  }
  let report = "";
  if (hits && ref.trim()) {
    try {
      const s = score(hits, ref);
      report =
        "漏识别 " +
        s.missed +
        "/" +
        s.expected +
        " (" +
        Math.round((s.missed * 100) / s.expected) +
        "%) · 额外触发 " +
        s.extra +
        " (" +
        Math.round((s.extra * 100) / s.expected) +
        "%)" +
        " · 平均确认延迟 " +
        (s.delay === null ? "—" : s.delay + " ms");
    } catch (e) {
      report = String(e);
    }
  }
  return (
    <>
      <button
        className="labButton"
        disabled={locked}
        title={locked ? "请先暂停键盘输出" : "力度、门限与干声测试"}
        onClick={() => {
          dialog.current?.showModal();
          dialog.current?.querySelector(".recognitionContent")?.scrollTo(0, 0);
        }}
      >
        <SlidersHorizontal size={15} />
        识别设置
      </button>
      <dialog
        className="picker recognition"
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className="pickerBody">
          <div className="pickerHead">
            <h2>识别设置</h2>
            <button
              className="icon"
              aria-label="关闭识别设置"
              disabled={!!busy}
              onClick={() => dialog.current?.close()}
            >
              <X size={18} />
            </button>
          </div>
          <div className="seg">
            {["输入校准", "实时识别", "干声测试"].map((s, i) => (
              <button
                key={s}
                disabled={!!busy}
                aria-pressed={tab === i}
                onClick={() => {
                  setTab(i);
                  setMessage("");
                }}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="recognitionContent" key={tab}>
            {tab === 0 ? (
              <>
                <p>
                  {running
                    ? "每次采样 2 秒。先保持安静，再用同一根弦分别轻拨和重拨。"
                    : "启动音频后可采样校准。也可手动调整识别门限。"}
                </p>
                <div className="sampleRow">
                  {["底噪", "轻拨", "重拨"].map((s, i) => (
                    <button
                      key={s}
                      disabled={!!busy || !running}
                      onClick={() =>
                        task("采集中 · " + s + "（2 秒）", async () => {
                          const v = await invoke<number>("sample_input", {
                            record: false,
                          });
                          setSamples((prev) =>
                            prev.map((x, j) => (i === j ? v : x)),
                          );
                        })
                      }
                    >
                      {s}
                      <strong>
                        {samples[i] === null
                          ? running
                            ? "点击采样"
                            : "待启动"
                          : samples[i]!.toFixed(1) + " dB"}
                      </strong>
                    </button>
                  ))}
                </div>
                <div className="labLine">
                  <span>识别门限</span>
                  <input
                    aria-label="识别门限"
                    type="range"
                    min="-70"
                    max="-20"
                    value={gate}
                    disabled={!!busy}
                    onChange={(e) => setGate(+e.target.value)}
                  />
                  <output>{gate} dB</output>
                </div>
                <p>
                  门限越低，越容易捕捉轻拨，也越容易误触。当前力度分界为{" "}
                  {levels.light} / {levels.strong}{" "}
                  dBFS，轻、中、重显示在拨弦记录里。
                </p>
              </>
            ) : tab === 1 ? (
              <div className="techOptions">
                <p>技巧仅添加标记。开关按设备和通道保存。</p>
                {[
                  {
                    bit: 4,
                    title: "快速确认",
                    hint: "长短窗口音高一致时提前确认，否则沿用连续两帧判断。误触较多时可关闭。",
                  },
                  {
                    bit: 128,
                    title: "左手制音",
                    hint: "轻触琴弦后拨出短促的打击声，记作 ×。可能与碰弦声混淆，仍可能触发原有音高映射。",
                  },
                  {
                    bit: 2,
                    title: "掌根闷音",
                    hint: "在 G3 及以下寻找快速衰减、高频较少的短音。可能与普通短音混淆，结果标为「疑似闷音」。",
                  },
                  {
                    bit: 8,
                    title: "推弦",
                    hint: "单音平稳推高约一至两个半音，在目标音稍作停留。",
                  },
                  {
                    bit: 16,
                    title: "揉弦",
                    hint: "持续均匀地来回揉弦，至少保持两个完整周期。",
                  },
                  {
                    bit: 32,
                    title: "滑音",
                    hint: "一次拨弦后连续滑动至少三品，落点稍停。过快或中途再拨可能漏判。",
                  },
                  {
                    bit: 64,
                    title: "强力和弦",
                    hint: "根音与五度同响，可加八度。实时显示在拨弦记录旁，干声测试单独列出。",
                  },
                ].map(({ bit, title, hint }) => (
                  <label key={bit}>
                    <span>
                      <strong>{title}</strong>
                      {(bit === 2 || bit >= 8) && <small>实验性</small>}
                      <span>{hint}</span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={title}
                      checked={!!(techniques & bit)}
                      disabled={!!busy}
                      onChange={() =>
                        task("保存中", async () => {
                          await setTechniques(techniques ^ bit);
                          setHits(undefined);
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            ) : (
              <>
                <p>
                  启动音频后可录制 8 秒干声，结束后选择保存位置。离线分析仅读取
                  WAV 第一通道，最多 60 秒，不发送按键。
                </p>
                <div className="labLine">
                  <button
                    disabled={!running || !!busy}
                    onClick={() =>
                      task(
                        "正在录制 8 秒干声，随后请选择保存位置…",
                        async () => {
                          const db = await invoke<number | null>(
                            "sample_input",
                            {
                              record: true,
                            },
                          );
                          setMessage(
                            db === null
                              ? "已取消保存"
                              : "干声已保存，可选择该 WAV 进行分析。",
                          );
                        },
                      )
                    }
                  >
                    录制干声
                  </button>
                  <button
                    className="primary"
                    disabled={!!busy}
                    onClick={() =>
                      task("选择 WAV 并分析…", async () => {
                        const data = await invoke<{
                          hits: Hit[];
                          dead: [number, number][];
                          chords: [number, number][];
                        } | null>("replay_wav", {
                          gate: levels.gate,
                          techniques,
                        });
                        if (data) {
                          setHits(data.hits);
                          setChords(data.chords);
                          setDead(data.dead);
                          setRef("");
                        }
                      })
                    }
                  >
                    分析 WAV
                  </button>
                  <small>门限 {levels.gate} dB</small>
                </div>
                {hits && (
                  <>
                    {!!(techniques & 128) && (
                      <>
                        <p>左手制音 · {dead.length} 次确认</p>
                        {dead.length > 0 && (
                          <div className="hitList">
                            {dead.map(([at, db]) => (
                              <div key={at}>
                                {at} ms　
                                <span className="techLabel">× 左手制音</span>　
                                {strength(db, levels)} {db.toFixed(1)} dB
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {!!(techniques & 64) && (
                      <>
                        <p>强力和弦 · {chords.length} 次确认</p>
                        {chords.length > 0 && (
                          <div className="hitList">
                            {chords.map(([at, m]) => (
                              <div key={at}>
                                {at} ms　
                                <span className="techLabel">
                                  {note(m).slice(0, -1)}5
                                </span>
                                　根音 {note(m)}
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    <p>
                      音高确认 {hits.length} 次 · 确认时间 / 音名 / MIDI / 力度
                      {(techniques & 58) !== 0 ? " / 技巧" : ""}
                    </p>
                    <div className="hitList">
                      {hits.map((h) => (
                        <div key={h.at}>
                          {h.at} ms　{note(h.midi)}　{h.midi}　
                          {strength(h.db, levels)} {h.db.toFixed(1)} dB{" "}
                          {!!h.motion && (
                            <span className="techLabel">
                              {motionLabel(h.motion)}{" "}
                            </span>
                          )}
                          {h.palm && (
                            <span className="techLabel">疑似闷音</span>
                          )}{" "}
                        </div>
                      ))}
                    </div>
                    <p>
                      选填参考标注，每行写起音毫秒和 MIDI 编号。按同音起音后 110
                      ms 内首次确认匹配。
                    </p>
                    <textarea
                      aria-label="参考标注"
                      placeholder={"0 40\n120 40\n240 45"}
                      value={ref}
                      onChange={(e) => setRef(e.target.value)}
                    />
                    {report && (
                      <p className="report">
                        {report} · 漏识别率与额外触发率均以标注数为基准
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          {tab === 0 ? (
            <div className="labLine recognitionActions">
              <button
                disabled={!!busy}
                onClick={() => task("保存中", () => save(defaultLevels))}
              >
                恢复默认
              </button>
              <button
                disabled={!!busy || gate === levels.gate}
                onClick={() =>
                  task("保存中", () =>
                    save({
                      ...levels,
                      gate,
                      light: Math.max(gate + 1, levels.light),
                      strong: Math.max(gate + 2, levels.strong),
                    }),
                  )
                }
              >
                应用门限
              </button>
              <button
                className="primary"
                disabled={!!busy || samples.includes(null)}
                onClick={() =>
                  task("保存中", () =>
                    save(calibrate(samples[0]!, samples[1]!, samples[2]!)),
                  )
                }
              >
                应用自动校准
              </button>
            </div>
          ) : tab === 1 ? (
            <div className="labLine recognitionActions">
              <small>
                {techniques ? "从下一次拨弦开始生效" : "仅识别音高、拨弦和力度"}
              </small>
              <button
                disabled={!!busy || !techniques}
                onClick={() =>
                  task("保存中", async () => {
                    await setTechniques(0);
                    setHits(undefined);
                  })
                }
              >
                全部关闭
              </button>
            </div>
          ) : null}
          <div className="labStatus" role="status">
            {busy || message}
          </div>
        </div>
      </dialog>
    </>
  );
}
