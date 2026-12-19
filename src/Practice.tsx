import { frets, FretNav } from "./FretNav";
import {
  useLayoutEffect,
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { ZoomIn, ZoomOut, Volume2 } from "lucide-react";
import {
  previewNotes,
  tones,
  keys,
  pretty,
  shapes,
  shapeFor,
  transpose,
  voicings,
  scaleTypes,
  chordTypes,
} from "./theory";

function Practice({
  tuning,
  active,
  live,
  running,
}: {
  tuning: number[];
  active: boolean;
  live?: number | null;
  running: boolean;
}) {
  const voice = useRef<GainNode | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const [root, setRoot] = useState(0),
    [isChord, mode] = useState(false),
    [scale, setScale] = useState("major"),
    [chord, setChord] = useState("M"),
    [scaleView, setScaleView] = useState("C"),
    [chordView, setChordView] = useState("v0"),
    [labels, setLabels] = useState("音名"),
    [zoom, setZoom] = useState(false),
    [error, warning] = useState(false);
  const view = isChord ? chordView : scaleView;
  const setView = isChord ? setChordView : setScaleView;
  const [chosen, select] = useState<{
    m: number;
    f: number;
    string: number;
  } | null>(null);
  useEffect(() => {
    return () => {
      void audio.current?.close();
      audio.current = null;
      voice.current = null;
    };
  }, [active]);
  useEffect(() => {
    select(null);
    if (chordView.startsWith("v")) setChordView("v0");
  }, [tuning, root]);
  const kind = isChord ? chord : scale;
  const list = useMemo(() => tones(root, kind, isChord), [root, kind, isChord]);
  const grips = useMemo(
    () => voicings(root, chord, tuning),
    [root, chord, tuning],
  );
  const shift = transpose(tuning);
  const relative = ["minor", "minor pentatonic", "minor blues"].includes(scale);
  const canShape =
    shift !== null &&
    (isChord
      ? chord === "M"
      : [
          "major",
          "major pentatonic",
          "minor",
          "minor pentatonic",
          "minor blues",
        ].includes(scale));
  const anchor = (root + (!isChord && relative ? 3 : 0)) % 12;
  const idx = shapes.indexOf(view);
  const shape = canShape && idx >= 0 ? shapeFor(anchor, idx, shift!) : null;
  const grip =
    isChord && view.startsWith("v") ? grips[Number(view.slice(1))] : null;
  const fingering = grip?.frets ?? (isChord ? shape?.grip : null);
  const board = useRef<HTMLDivElement>(null);
  const zoomTarget = useRef<number | null>(null);
  function toggleZoom() {
    zoomTarget.current = chosen?.f ?? null;
    setZoom(!zoom);
  }
  const position = shape
    ? (shape.lo + shape.hi) / 2
    : grip
      ? Math.max(...grip.frets) - 1
      : null;
  useLayoutEffect(() => {
    const el = board.current!;
    if (!zoom) {
      el.scrollLeft = 0;
      return;
    }
    const row = el.firstElementChild!;
    const label = row.firstElementChild!.clientWidth;
    const center = zoomTarget.current ?? position ?? 12;
    zoomTarget.current = null;
    el.scrollLeft =
      ((center + 0.5) * (row.clientWidth - label)) / frets.length -
      (el.clientWidth - label) / 2;
  }, [zoom, position, view, root]);
  const pc = (m: number) => list.find((t) => t.pc === m % 12);
  const name = (m: number) => pc(m)?.name ?? pretty(keys[m % 12]);
  const repeat = shape && shape.hi <= 12;
  function inArea(f: number, i: number) {
    if (grip) return grip.frets[i] === f;
    if (!shape) return true;
    if (i < 0) return false;
    if (isChord) {
      const pos = shape.grip[i];
      return pos >= 0 && (pos === f || (repeat && pos + 12 === f));
    }
    return (
      (f >= shape.lo && f <= shape.hi) ||
      (repeat && f >= shape.upperLo && f <= shape.hi + 12)
    );
  }
  const clear = () => select(null);
  function change(v: string) {
    setView(v);
    clear();
  }
  const tonesMidi = useMemo(
    () => previewNotes(root, list, tuning),
    [root, list, tuning],
  );
  function play(notes: number[]) {
    if (!notes.length) return;
    try {
      const a = (audio.current ??= new AudioContext());
      warning(false);
      void a.resume().catch(() => warning(true));
      const now = a.currentTime;
      if (voice.current) {
        voice.current.gain.cancelAndHoldAtTime(now);
        voice.current.gain.setTargetAtTime(0, now, 0.006);
      }
      const bus = a.createGain();
      voice.current = bus;
      const length = notes.length > 1 ? 1.8 : 0.76;
      bus.gain.setValueAtTime(0, now);
      bus.gain.linearRampToValueAtTime(
        0.12 / Math.sqrt(notes.length),
        now + 0.009,
      );
      bus.gain.exponentialRampToValueAtTime(0.0001, now + length);
      bus.connect(a.destination);
      for (const midi of notes) {
        const o = a.createOscillator();
        o.type = "triangle";
        o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
        o.connect(bus);
        o.start(now);
        o.stop(now + length + 0.02);
      }
    } catch {
      warning(true);
    }
  }
  const reference =
    pretty(keys[root]) + (isChord && chord !== "M" ? chord : "");
  const hint =
    shift === null
      ? "此调弦按实际音高标注，固定指形仅用于标准弦间距。"
      : grip
        ? "按低音弦到高音弦读指法。× 不弹，0 空弦，手指 1–4 对应食指至小指。"
        : shape
          ? isChord
            ? "金色为根音，按图弹奏同一和弦的不同转位与排列。"
            : (relative
                ? "按关系大调 " + pretty(keys[anchor]) + " 的把位分区。"
                : "") + "从金色根音开始，先弹和弦音，再加入其余音阶音。"
          : isChord
            ? "显示全部和弦音的位置，可选择常用指法查看实际按法。"
            : "从根音开始，按下方音级依次上行，再反向下行。";
  const liveTone = live == null ? null : pc(live);
  return (
    <div className="practice panel" role="region" aria-label="乐理练习">
      <div className="prBody">
        <div className="prControls">
          <div className="seg">
            {["音阶", "和弦"].map((v, i) => (
              <button
                key={v}
                aria-pressed={isChord === !!i}
                onClick={() => {
                  if (isChord === !!i) return;
                  mode(!!i);
                  clear();
                }}
              >
                {v}
              </button>
            ))}
          </div>
          <select
            aria-label="主音或根音"
            value={root}
            onChange={(e) => {
              setRoot(+e.target.value);
              clear();
            }}
          >
            {keys.map((k, i) => (
              <option value={i} key={k}>
                {pretty(k)}
              </option>
            ))}
          </select>
          <select
            aria-label={isChord ? "和弦类型" : "音阶类型"}
            value={kind}
            onChange={(e) => {
              const v = e.target.value;
              if (isChord) {
                setChord(v);
                change("v0");
              } else {
                setScale(v);
                change(idx >= 0 ? view : "all");
              }
            }}
          >
            {Object.entries(isChord ? chordTypes : scaleTypes).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
                {isChord
                  ? " · " + pretty(keys[root]) + (v === "M" ? "" : v)
                  : ""}
              </option>
            ))}
          </select>
          {isChord && (
            <button
              className="hearChord"
              title={
                fingering
                  ? "按当前指形试听，跳过不弹的弦"
                  : "同时播放和弦组成音"
              }
              onClick={() => {
                const upper = !!(
                  repeat &&
                  shape &&
                  chosen &&
                  chosen.f >= shape.upperLo &&
                  inArea(chosen.f, 6 - chosen.string)
                );
                play(previewNotes(root, list, tuning, fingering, upper));
              }}
            >
              <Volume2 size={16} />
              试听和弦
            </button>
          )}
          <div className="seg">
            {["音名", "音级", ...(grip ? ["指法"] : [])].map((s) => (
              <button
                key={s}
                aria-pressed={
                  (labels === "指法" && !grip ? "音名" : labels) === s
                }
                onClick={() => setLabels(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="prRow">
          <button aria-pressed={!shape && !grip} onClick={() => change("all")}>
            全部音位
          </button>
          {canShape && (
            <>
              <small>CAGED</small>
              {shapes.map((s) => (
                <button
                  className="prForm"
                  key={s}
                  aria-label={s + " 形"}
                  aria-pressed={view === s}
                  onClick={() => change(s)}
                >
                  {s}
                </button>
              ))}
            </>
          )}
          {isChord && grips.length > 0 && (
            <select
              aria-label="常用指法"
              value={grip ? view : ""}
              onChange={(e) => change(e.target.value)}
            >
              <option value="" disabled>
                常用指法
              </option>
              {grips.map((g, i) => (
                <option key={i} value={"v" + i}>
                  指法 {i + 1} ·{" "}
                  {g.frets.map((f) => (f < 0 ? "×" : f)).join(" ")}
                </option>
              ))}
            </select>
          )}
          <div className="prRange">
            {shape && (
              <small>
                {shape.lo}–{shape.hi}
                {repeat ? " / " + shape.upperLo + "–" + (shape.hi + 12) : ""} 品
              </small>
            )}
            <FretNav board={board} />
            <button onClick={toggleZoom}>
              {zoom ? (
                <>
                  <ZoomOut size={15} />
                  全指板
                </>
              ) : (
                <>
                  <ZoomIn size={15} />
                  放大
                </>
              )}
            </button>
          </div>
        </div>
        <div ref={board} className={zoom ? "prBoard zoomed" : "prBoard"}>
          <div className="prWire prNums">
            <span>弦</span>
            {frets.map((f) => (
              <span key={f}>{f}</span>
            ))}
          </div>
          {tuning
            .slice()
            .reverse()
            .map((base, r) => {
              const i = 5 - r,
                muted = !!fingering && (i < 0 || fingering[i] < 0);
              return (
                <div className="prWire" key={r}>
                  <span>
                    {r + 1} <em>{muted ? "×" : pretty(keys[base % 12])}</em>
                  </span>
                  {frets.map((f) => {
                    const m = base + f,
                      t = pc(m),
                      on = t && inArea(f, i),
                      triad =
                        t &&
                        ["1", "3", "♭3", "5", "♭5", "♯5"].includes(t.degree),
                      selected = chosen?.f === f && chosen.string === r + 1,
                      active = live === m;
                    const text =
                      labels === "指法" && grip && on
                        ? grip.fingers[i] || "0"
                        : labels === "音级"
                          ? t?.degree
                          : name(m);
                    const desc =
                      r +
                      1 +
                      " 弦 " +
                      f +
                      " 品 · " +
                      name(m) +
                      " · MIDI " +
                      m +
                      (t ? " · " + t.degree + " 级" : " · 调外音");
                    return (
                      <button
                        key={f}
                        aria-label={desc}
                        title={desc}
                        className={[
                          f === 0 ? "prNut" : "",
                          on
                            ? t.degree === "1"
                              ? "prRoot"
                              : triad || isChord
                                ? "prTone"
                                : "prScale"
                            : "",
                          selected ? "prSelected" : "",
                          active ? "prLive" : "",
                        ].join(" ")}
                        onClick={() => {
                          select({ m, f, string: r + 1 });
                          play([m]);
                        }}
                      >
                        <span>
                          {on ? text : active || selected ? name(m) : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          <div className="prWire prDots">
            <span />
            {frets.map((f) => (
              <span key={f}>
                {f === 12 || f === 24
                  ? "● ●"
                  : [3, 5, 7, 9].includes(f % 12)
                    ? "●"
                    : ""}
              </span>
            ))}
          </div>
        </div>
        <div className="prLegend">
          <span>根音</span>
          <span>{isChord ? "其余和弦音" : "三、五级"}</span>
          {!isChord && <span>其余音阶音</span>}
          <small>
            {live != null
              ? "输入 " +
                name(live) +
                (liveTone ? " · " + liveTone.degree + " 级" : " · 调外音")
              : running
                ? "等待拨弦"
                : "启动音频后可跟弹"}
          </small>
        </div>
        <div className="practiceInfo">
          <div className="prStructure">
            <div className="prInfoTitle">
              {isChord ? "和弦组成" : "音阶构成"}
              <small>点击音名试听</small>
            </div>
            <div className="prNotes">
              <strong>{reference}</strong>
              {list.map((t, i) => (
                <button
                  key={t.degree}
                  className={liveTone === t ? "heard" : ""}
                  onClick={() => play([tonesMidi[i]])}
                >
                  <span>{t.name}</span>
                  <small>{t.degree}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="prGuidance">
            <div className="prInfoTitle">
              {grip
                ? "指法 " + (Number(view.slice(1)) + 1)
                : shape
                  ? "CAGED · " + view + " 形"
                  : "全部音位"}
              <small>{isChord ? chordTypes[kind] : scaleTypes[kind]}</small>
            </div>
            <p className="prHint">{hint}</p>
          </div>
          <div className="prFeedback">
            <div className="prInfoTitle">实时演奏</div>
            <strong>{live != null ? name(live) : "—"}</strong>
            <span>
              {live != null
                ? liveTone
                  ? liveTone.degree + " 级"
                  : "调外音"
                : running
                  ? "等待拨弦"
                  : "启动音频后可跟弹"}
            </span>
          </div>
        </div>
      </div>
      <div className="prFoot">
        <Volume2 size={15} />
        {error
          ? "系统音频预览不可用"
          : chosen
            ? chosen.string +
              " 弦 " +
              chosen.f +
              " 品 · " +
              name(chosen.m) +
              " · MIDI " +
              chosen.m +
              " · " +
              (pc(chosen.m)?.degree ? pc(chosen.m)?.degree + " 级" : "调外音")
            : "点击弦位或音名试听"}
        <small>同音位置同步亮起</small>
      </div>
    </div>
  );
}

export default memo(Practice);
