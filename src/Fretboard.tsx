import { frets, FretNav } from "./FretNav";
import { useRef, useState } from "react";
import { keyName, type Row } from "./profiles";
export function Fretboard({
  tuning,
  title,
  batch,
  rows,
  note,
  live,
  locked,
  choose,
}: {
  tuning: number[];
  title: string;
  batch: number[] | null;
  rows: Row[];
  note: (m: number) => string;
  live?: number | null;
  locked: boolean;
  choose: (m: number) => void;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [notes, show] = useState(false);
  const [hover, focus] = useState<number | null>(null);
  const keys = new Map(rows.map((r) => [r.midi, r]));
  const n = hover ?? live;
  return (
    <section className="panel neck">
      <div className="neckbar">
        <b>{title}</b>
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
        <FretNav board={board} />
      </div>
      <div
        className="frets"
        ref={board}
        style={{
          gridTemplateRows: "20px repeat(" + tuning.length + ",minmax(0,1fr))",
        }}
        onMouseLeave={() => focus(null)}
      >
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
