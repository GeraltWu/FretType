import { get as scale } from "@tonaljs/scale";
import { get as chord } from "@tonaljs/chord";
import { chroma } from "@tonaljs/note";
import db from "@tombatossals/chords-db/lib/guitar.json" with { type: "json" };

export const keys = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
export const pretty = (s: string) =>
  s.replaceAll("#", "♯").replaceAll("b", "♭");
export const scaleTypes: Record<string, string> = {
  major: "大调",
  minor: "自然小调",
  "major pentatonic": "大调五声音阶",
  "minor pentatonic": "小调五声音阶",
  "minor blues": "小调布鲁斯",
  "harmonic minor": "和声小调",
  "melodic minor": "旋律小调（上行）",
  dorian: "多利亚",
  phrygian: "弗里几亚",
  lydian: "利底亚",
  mixolydian: "混合利底亚",
  locrian: "洛克里亚",
};
export const chordTypes: Record<string, string> = {
  M: "大三和弦",
  m: "小三和弦",
  "5": "强力和弦",
  dim: "减三和弦",
  aug: "增三和弦",
  sus2: "挂二",
  sus4: "挂四",
  "6": "大六",
  m6: "小六",
  "7": "属七",
  maj7: "大七",
  m7: "小七",
  m7b5: "半减七",
  dim7: "减七",
  "7sus4": "属七挂四",
  add9: "加九",
  "9": "属九",
  maj9: "大九",
  m9: "小九",
};
export function tones(key: number, kind: string, isChord: boolean) {
  const result = isChord
    ? chord(keys[key] + kind)
    : scale(keys[key] + " " + kind);
  return result.notes.map((n, i) => {
    const iv = result.intervals[i],
      num = iv.slice(0, -1),
      q = iv.at(-1);
    const alt =
      q === "m"
        ? "♭"
        : q === "d"
          ? num === "7"
            ? "♭♭"
            : "♭"
          : q === "A"
            ? "♯"
            : "";
    return { pc: chroma(n)!, name: pretty(n), degree: alt + num };
  });
}
export const shapes = ["C", "A", "G", "E", "D"];
// Low to high strings. Negative frets denote muted strings.
const forms = [
  [-1, 3, 2, 0, 1, 0],
  [-1, 0, 2, 2, 2, 0],
  [3, 2, 0, 0, 0, 3],
  [0, 2, 2, 1, 0, 0],
  [-1, -1, 0, 2, 3, 2],
];
const mod = (x: number) => ((x % 12) + 12) % 12;
export function transpose(t: number[]) {
  const six = t.slice(-6),
    delta = six[0] - 40;
  return [40, 45, 50, 55, 59, 64].every((m, i) => six[i] === m + delta)
    ? delta
    : null;
}
export function shapeFor(tonic: number, index: number, shift: number) {
  const offset = mod(tonic - [0, 9, 7, 4, 2][index] - shift);
  const grip = forms[index].map((x) => (x < 0 ? -1 : x + offset));
  // Overlapping scale windows around each movable major chord.
  const lo = offset + [0, -1, 0, -1, -1][index];
  return {
    grip,
    upperLo: lo + 12,
    lo: Math.max(0, lo),
    hi: offset + [3, 2, 3, 2, 3][index],
  };
}
export type Grip = { frets: number[]; fingers: number[] };
export function voicings(key: number, kind: string, tuning: number[]): Grip[] {
  const delta = transpose(tuning);
  if (delta === null) return [];
  const six = tuning.slice(-6),
    physical = mod(key - delta);
  if (kind === "5") {
    return [0, 1, 2]
      .flatMap((i) => {
        const fret = mod(key - six[i]);
        const frets = Array(6).fill(-1),
          fingers = Array(6).fill(0);
        frets[i] = fret;
        frets[i + 1] = fret + 2;
        frets[i + 2] = fret + (i === 2 ? 3 : 2);
        fingers[i] = fret ? 1 : 0;
        fingers[i + 1] = 3;
        fingers[i + 2] = 4;
        const pair = { frets: frets.slice(), fingers: fingers.slice() };
        pair.frets[i + 2] = -1;
        pair.fingers[i + 2] = 0;
        return [pair, { frets, fingers }];
      })
      .sort((a, b) => Math.max(...a.frets) - Math.max(...b.frets));
  }
  const groups = Object.values(db.chords)[physical];
  const suffix = kind === "M" ? "major" : kind === "m" ? "minor" : kind;
  const positions = groups.find((c) => c.suffix === suffix)?.positions ?? [];
  const wanted = tones(key, kind, true).map((t) => t.pc);
  return positions
    .map((p) => ({
      frets: p.frets.map((f) => (f > 0 ? f + p.baseFret - 1 : f)),
      fingers: p.fingers,
    }))
    .filter((g) => {
      if (
        g.frets.some((f, i) => f > 0 && !g.fingers[i]) ||
        (g.frets.includes(0) && Math.max(...g.frets) > 12)
      )
        return false;
      const actual = g.frets.flatMap((f, i) =>
        f < 0 ? [] : [mod(six[i] + f)],
      );
      return (
        actual.every((pc) => wanted.includes(pc)) &&
        wanted.every((pc) => actual.includes(pc))
      );
    });
}

export function previewNotes(
  root: number,
  notes: ReturnType<typeof tones>,
  tuning: number[],
  fingering?: number[] | null,
  octave = false,
) {
  if (fingering) {
    const strings = tuning.slice(-fingering.length);
    return fingering.flatMap((f, i) =>
      f < 0 ? [] : [strings[i] + f + (octave ? 12 : 0)],
    );
  }
  return notes.map(
    (t) =>
      48 +
      root +
      mod(t.pc - root) +
      (Number(t.degree.replace(/[♭♯]/g, "")) > 7 ? 12 : 0),
  );
}
