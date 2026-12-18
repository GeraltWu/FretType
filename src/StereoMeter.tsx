import { useEffect, useRef } from "react";
type Pair = [number, number];
const db = (x: number) => 20 * Math.log10(Math.max(x, 0.00001));
const row = (x: number, h: number) =>
  Math.round(h * Math.min(1, Math.max(0, -db(x) / 60)));

function createBar(canvas: HTMLCanvasElement, output: HTMLOutputElement) {
  const ctx = canvas.getContext("2d")!;
  let gradient: CanvasGradient;
  let lastLevel = -1,
    lastPeak = -1;
  let hold = 0,
    until = 0,
    latest = 0;
  let scale = 1;
  function draw() {
    const { width, height } = canvas;
    if (!gradient || !height) return;
    const level = row(latest, height),
      peak = row(hold, height);
    if (lastLevel === level && lastPeak === peak) return;
    lastLevel = level;
    lastPeak = peak;
    ctx.fillStyle = "#343e50";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, level, width, height - level);
    ctx.fillStyle = "#19202c";
    for (let y = height - 5 * scale; y >= 0; y -= 5 * scale)
      ctx.fillRect(0, Math.round(y), width, Math.round(scale));
    if (peak < height) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, peak, width, Math.round(2 * scale));
    }
  }
  const observer = new ResizeObserver(([entry]) => {
    scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(entry.contentRect.width * scale);
    canvas.height = Math.round(entry.contentRect.height * scale);
    gradient = ctx.createLinearGradient(0, canvas.height, 0, 0);
    gradient.addColorStop(0, "#36bf9b");
    gradient.addColorStop(0.72, "#6ce4c0");
    gradient.addColorStop(0.84, "#f1c066");
    gradient.addColorStop(0.98, "#ff7468");
    lastLevel = -1;
    draw();
  });
  observer.observe(canvas);
  return {
    update(input: number) {
      latest = input;
      const now = performance.now();
      if (input > hold || now >= until) {
        hold = input;
        until = now + 700;
        const value = hold > 0.00001 ? db(hold).toFixed(1) : "−∞";
        if (output.value !== value) output.value = value;
        output.classList.toggle("clip", hold >= 1);
      }
      draw();
    },
    dispose: () => observer.disconnect(),
  };
}

function Channel({ input, side }: { input: number; side: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const output = useRef<HTMLOutputElement>(null);
  const bar = useRef<ReturnType<typeof createBar> | null>(null);
  useEffect(() => {
    const instance = createBar(canvas.current!, output.current!);
    bar.current = instance;
    return () => instance.dispose();
  }, []);
  // Use the existing audio snapshot cadence, including for peak expiry.
  useEffect(() => bar.current?.update(input));
  return (
    <div className="stripChannel">
      <output ref={output} aria-label={side + " dBFS"} />
      <div className="levelTrack">
        <canvas ref={canvas} aria-hidden="true" />
      </div>
      <span>{side}</span>
    </div>
  );
}
export function StereoMeter({
  label,
  hint,
  levels,
}: {
  label: string;
  hint: string;
  levels?: Pair;
}) {
  return (
    <div className="stereoMeter" title={hint}>
      <div className="meterTitle">{label}</div>
      <div className="pair">
        <Channel
          key={levels ? "left" : "idleL"}
          input={levels?.[0] ?? 0}
          side="L"
        />
        <Channel
          key={levels ? "right" : "idleR"}
          input={levels?.[1] ?? 0}
          side="R"
        />
      </div>
    </div>
  );
}
export function Scale() {
  return (
    <div className="levelScale">
      <small>dBFS</small>
      <div>
        {[0, -6, -12, -24, -36, -48, -60].map((v) => (
          <span key={v} style={{ top: (-100 * v) / 60 + "%" }}>
            {v}
          </span>
        ))}
      </div>
    </div>
  );
}
