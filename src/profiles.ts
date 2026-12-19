export type Row = { midi: number; key: number; hold: boolean };
export type Profile = { version: 1; name: string; hotkey: number; rows: Row[] };
export const tuning = [40, 45, 50, 55, 59, 64];
export const tunings: Record<string, number[]> = {
  标准调弦: tuning,
  降半音: [39, 44, 49, 54, 58, 63],
  降全音: [38, 43, 48, 53, 57, 62],
  "Drop D": [38, 45, 50, 55, 59, 64],
  "Drop C♯": [37, 44, 49, 54, 58, 63],
  "Drop C": [36, 43, 48, 53, 57, 62],
  "Drop B": [35, 42, 47, 52, 56, 61],
  DADGAD: [38, 45, 50, 55, 57, 62],
  "Open D": [38, 45, 50, 54, 57, 62],
  "Open G": [38, 43, 50, 55, 59, 62],
  七弦标准: [35, ...tuning],
  "七弦 Drop A": [33, ...tuning],
};
// VK values are shared with the Rust mapper and with saved v1 profiles.
const series = (n: number, len: number) =>
  Array.from({ length: len }, (_, i) => n + i);
const codes: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  CapsLock: 20,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
  NumpadMultiply: 106,
  NumpadAdd: 107,
  NumpadSubtract: 109,
  NumpadDecimal: 110,
  NumpadDivide: 111,
  NumLock: 144,
  NumpadEnter: 525,
  ShiftLeft: 160,
  ShiftRight: 161,
  ControlLeft: 162,
  ControlRight: 163,
  AltLeft: 164,
  AltRight: 165,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
};
const names: Record<number, string> = {
  8: "退格",
  9: "Tab",
  13: "回车",
  20: "Caps",
  27: "Esc",
  32: "空格",
  33: "PgUp",
  34: "PgDn",
  35: "End",
  36: "Home",
  37: "←",
  38: "↑",
  39: "→",
  40: "↓",
  45: "Ins",
  46: "Del",
  106: "Num*",
  107: "Num+",
  109: "Num-",
  110: "Num.",
  111: "Num/",
  144: "Num锁",
  525: "Num↵",
  160: "左Shift",
  161: "右Shift",
  162: "左Ctrl",
  163: "右Ctrl",
  164: "左Alt",
  165: "右Alt",
  186: ";",
  187: "=",
  188: ",",
  189: "-",
  190: ".",
  191: "/",
  192: String.fromCharCode(96),
  219: "[",
  220: "\\",
  221: "]",
  222: "'",
};
const shifted: Record<number, string> = {
  186: ":",
  187: "+",
  188: "<",
  189: "_",
  190: ">",
  191: "?",
  192: "~",
  219: "{",
  220: "|",
  221: "}",
  222: '"',
};
for (let i = 0; i < 10; i++) {
  names[96 + i] = "Num" + i;
  codes["Numpad" + i] = 96 + i;
  shifted[48 + i] = ")!@#$%^&*("[i];
}
for (let i = 1; i <= 8; i++) {
  names[111 + i] = "F" + i;
  codes["F" + i] = 111 + i;
}
export const keyName = (k: number) =>
  k >= 256 && k < 512 ? shifted[k - 256] : (names[k] ?? String.fromCharCode(k));
export const shiftKey = (k: number) => (shifted[k] ? 256 + k : k);
export function physical(code: string, shift = false): number | undefined {
  const key = /^Key[A-Z]$|^Digit[0-9]$/.test(code)
    ? code.charCodeAt(code.length - 1)
    : codes[code];
  return shift ? (shifted[key] ? key + 256 : undefined) : key;
}
const letters = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
export const keyRows = [
  [192, ...letters("1234567890"), 189, 187, 8],
  [9, ...letters("QWERTYUIOP"), 219, 221, 220],
  [20, ...letters("ASDFGHJKL"), 186, 222, 13],
  [160, ...letters("ZXCVBNM"), 188, 190, 191, 161],
  [162, 164, 32, 165, 163, 37, 38, 40, 39],
  [27, ...series(112, 8), 45, 36, 33, 46, 35, 34],
  [144, 111, 106, 109, ...series(96, 10), 110, 107, 525],
];
const byName = new Map(
  keyRows
    .flat()
    .flatMap((k) => [k, shiftKey(k)])
    .map((k) => [keyName(k).toUpperCase(), k] as const),
);
for (const [k, n] of Object.entries(codes)) byName.set(k.toUpperCase(), n);
for (const [k, n] of Object.entries({
  CTRL: 162,
  ALT: 164,
  SHIFT: 160,
  COMMA: 188,
}))
  byName.set(k, n);
function parse(seq: string) {
  const chars =
    seq.replace(/空格/g, "␣").match(/\[[a-zA-Z]+\]|[^\s,，]/gu) ?? [];
  if (!chars.length) throw Error("请输入按键序列");
  return chars.map((c) => {
    const name = c.length > 1 ? c.slice(1, -1) : c === "␣" ? "空格" : c;
    const k = byName.get(name.toUpperCase());
    if (!k) throw Error("不支持的按键 " + c + "，特殊键请用 [Ctrl] 等格式");
    return k;
  });
}
export function batchBind(
  rows: Row[],
  midis: number[],
  key: number,
  mode: string,
) {
  const pending = new Set(midis);
  const result = rows.map((r) =>
    pending.delete(r.midi)
      ? { ...r, key, hold: mode === "keep" ? r.hold : mode === "hold" }
      : r,
  );
  return result.concat(
    [...pending]
      .sort((a, b) => a - b)
      .map((midi) => ({ midi, key, hold: mode === "hold" })),
  );
}
export const pitches = Array.from({ length: 57 }, (_, i) => i + 33);
export const scales = {
  半音递增: [1],
  大调: [2, 2, 1, 2, 2, 2, 1],
  自然小调: [2, 1, 2, 2, 1, 2, 2],
  大调五声: [2, 2, 3, 2, 3],
  小调五声: [3, 2, 2, 3, 2],
  全部空弦: [],
  自定义音程: [],
};
export type Scale = keyof typeof scales;
export function generate(
  seq: string,
  start: number,
  rule: Scale,
  intervals: string,
  hold: boolean,
  strings = tuning,
): Row[] {
  const chars = parse(seq);
  const steps =
    rule === "自定义音程"
      ? intervals
          .trim()
          .split(/[ ,，]+/)
          .map(Number)
      : scales[rule];
  if (
    rule === "自定义音程" &&
    steps.some((n) => !Number.isInteger(n) || n < 1 || n > 48)
  )
    throw Error("音程请使用 1–48 的整数，以逗号分隔");
  let midi = start;
  return chars.map((ch, i) => {
    if (rule === "全部空弦") {
      if (i >= strings.length)
        throw Error("当前调弦最多绑定 " + strings.length + " 个空弦键");
      midi = strings[i];
    } else if (i) midi += steps[(i - 1) % steps.length];
    if (!pitches.includes(midi))
      throw Error("超出 A1–F6 范围，请降低起始音或缩短序列");
    return { midi, key: ch, hold };
  });
}
export function buildPresets(tuning: number[]) {
  const simple = (s: string, scale: Scale = "半音递增") =>
    generate(s, tuning[0], scale, "", false, tuning);
  return [
    {
      name: tuning.length === 7 ? "七弦默认" : "六弦默认",
      desc:
        tuning.length === 7
          ? "由粗到细对应 A S D F J K L。"
          : "由粗到细对应 A S D J K L。",
      rows: simple(tuning.length === 7 ? "ASDFJKL" : "ASDJKL", "全部空弦"),
    },
    {
      name: "字母 A–Z",
      desc: "从最低空弦开始，每升一个半音前进一个字母。",
      rows: simple("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
    },
    {
      name: "音名 A–G",
      desc: "所有八度的自然音都对应同名字母，忽略升降音。",
      rows: pitches
        .filter((n) => n >= tuning[0] && n <= tuning[tuning.length - 1] + 24)
        .filter((n) => !"C D EF G A B"[n % 12].includes(" "))
        .map((midi) => ({
          midi,
          key: "C D EF G A B".charCodeAt(midi % 12),
          hold: false,
        })),
    },
    {
      name: "游戏 WASD",
      desc: "最低弦 0–3 品依次按住 W A S D，次低弦空弦点按空格。每次只保持一个键。",
      rows: simple("WASD")
        .map((r) => ({ ...r, hold: true }))
        .concat([{ midi: tuning[1], key: 32, hold: false }]),
    },
    {
      name: "四键音游",
      desc: "五弦到二弦的空弦对应 D F J K。",
      rows: simple("DFJK", "全部空弦").map((r, i) => ({
        ...r,
        midi: tuning[tuning.length - 5 + i],
      })),
    },
    {
      name: "数字 0–9",
      desc: "从最低空弦起连续十个半音对应 0 到 9。",
      rows: simple("0123456789"),
    },
  ];
}
export const presets = buildPresets(tuning);
export const initial: Profile = {
  name: presets[0].name,
  version: 1,
  hotkey: 121,
  rows: presets[0].rows,
};
