import { useState } from "react";
import { keyName, tuning, type Row } from "./profiles";
export function Fretboard({
  batch,
  rows,
  note,
  live,
  locked,
  choose,
}: {
  batch: number[] | null;
  rows: Row[];
  note: (m: number) => string;
  live?: number | null;
  locked: boolean;
  choose: (m: number) => void;
}) {
  const [high, set] = useState(false);
  const [notes, show] = useState(false);
  const [hover, focus] = useState<number | null>(null);
  const frets = Array.from({ length: 13 }, (_, i) => i + (high ? 12 : 0));
  const keys = new Map(rows.map((r) => [r.midi, r]));
  const n = hover ?? live;
  return (
    <section className="panel neck">
      <div className="neckbar">
        <b>标准调弦</b>
        <small>
          {n != null
            ? note(n) +
              " → " +
              (keys.has(n)
                ? keyName(keys.get(n)!.key) +
                  (keys.get(n)!.hold ? " · 按住" : " · 点按")
                : "未绑定")
            : locked
              ? "暂停输出后可编辑"
              : batch
                ? "点弦位多选 · 已选 " + batch.length + " 音"
                : "点击弦位绑定按键 · 同音共用"}
        </small>
        <button className="switch" onClick={() => show(!notes)}>
          {notes ? "显示按键" : "显示音名"}
        </button>
        <div className="seg">
          {[false, true].map((h) => (
            <button key={+h} aria-pressed={high === h} onClick={() => set(h)}>
              {h ? "12–24 品" : "0–12 品"}
            </button>
          ))}
        </div>
      </div>
      <div className="frets" onMouseLeave={() => focus(null)}>
        <div className="fnums">
          <small>弦</small>
          {frets.map((f) => (
            <small
              key={f}
              className={
                [3, 5, 7, 9, 15, 17, 19, 21].includes(f)
                  ? "marker"
                  : f === 12 || f === 24
                    ? "double"
                    : ""
              }
            >
              {f}
            </small>
          ))}
        </div>
        {[...tuning].reverse().map((base, i) => (
          <div className="wire" key={base}>
            <span>
              {i + 1} <small>{note(base)}</small>
            </span>
            {frets.map((f) => {
              const m = base + f,
                r = keys.get(m),
                k = r ? keyName(r.key) : "";
              return (
                <button
                  className={
                    (batch?.includes(m) ? "picked " : "") +
                    (f === 0 ? "nut " : "") +
                    (live === m ? "sounding" : hover === m ? "over" : "")
                  }
                  key={f}
                  aria-disabled={locked}
                  aria-pressed={batch ? batch.includes(m) : undefined}
                  title={
                    i +
                    1 +
                    " 弦 " +
                    f +
                    " 品 · " +
                    note(m) +
                    (r ? " → " + k : "")
                  }
                  onMouseEnter={() => focus(m)}
                  onFocus={() => focus(m)}
                  onBlur={() => focus(null)}
                  onClick={() => {
                    if (!locked) choose(m);
                  }}
                >
                  <span className={r ? "mapped" : ""}>
                    {notes ? note(m) : k || "·"}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
