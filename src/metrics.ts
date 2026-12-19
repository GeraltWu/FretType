export function motionLabel(flags: number) {
  return [
    flags & 8 ? "推弦" : "",
    flags & 32 ? "滑音" : "",
    flags & 16 ? "揉弦" : "",
  ]
    .filter(Boolean)
    .join("·");
}
export type Hit = {
  motion: number;
  palm: boolean;
  midi: number;
  at: number;
  db: number;
};
export type Levels = { gate: number; light: number; strong: number };
export const defaultLevels: Levels = { gate: -48, light: -35, strong: -21 };
export function strength(db: number, l: Levels) {
  return db < l.light ? "轻" : db >= l.strong ? "重" : "中";
}
export function calibrate(noise: number, soft: number, loud: number): Levels {
  if (soft - noise < 10 || soft < -64)
    throw Error("轻拨与底噪太接近，请检查增益后重测。");
  if (loud - soft < 5) throw Error("轻拨和重拨至少相差 5 dB，请重新采样。");
  const gate = Math.max(
    -70,
    Math.min(-20, Math.round(Math.min(soft - 5, noise + 10))),
  );
  if (gate < noise + 5) throw Error("底噪过高，请先检查输入增益。");
  return {
    gate,
    light: Math.round((soft * 2 + loud) / 3),
    strong: Math.round((soft + loud * 2) / 3),
  };
}
export function score(hits: Hit[], text: string) {
  const reference = text
    .trim()
    .split(/\n/)
    .map((line) =>
      line
        .trim()
        .split(/[,\s，]+/)
        .map(Number),
    );
  if (
    !text.trim() ||
    reference.some(
      ([at, m, ...rest], i) =>
        !Number.isInteger(at) ||
        at < 0 ||
        !Number.isInteger(m) ||
        m < 33 ||
        m > 89 ||
        rest.length ||
        (i > 0 && at <= reference[i - 1][0]),
    )
  )
    throw Error("每行写起音毫秒和 MIDI 音高，时间须递增，音高范围 33–89。");
  const remaining = new Set(hits);
  const delays: number[] = [];
  for (const [at, m] of reference) {
    const match = hits.find(
      (h) => remaining.has(h) && h.midi === m && h.at >= at && h.at - at <= 110,
    );
    if (match) {
      remaining.delete(match);
      delays.push(match.at - at);
    }
  }
  const missed = reference.length - delays.length;
  return {
    missed,
    extra: remaining.size,
    expected: reference.length,
    delay: delays.length
      ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length)
      : null,
  };
}
