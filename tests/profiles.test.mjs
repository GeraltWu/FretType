import test from "node:test";
import assert from "node:assert/strict";
import { presets, generate, tuning, keyName } from "../src/profiles.ts";
test("all presets are valid and unique by pitch", () => {
  assert.equal(presets.length, 6);
  for (const { rows } of presets) {
    assert.equal(new Set(rows.map((x) => x.midi)).size, rows.length);
    for (const x of rows)
      assert.ok(
        x.midi >= 39 &&
          x.midi <= 89 &&
          /^[A-Z0-9]$|^空格$/.test(keyName(x.key)),
      );
  }
  const abc = presets[1].rows;
  assert.equal(abc.length, 26);
  for (const [i, r] of abc.entries()) {
    assert.equal(r.midi, 40 + i);
    assert.equal(r.key, 65 + i);
    assert.ok(tuning.some((n) => r.midi >= n && r.midi - n <= 4));
  }
  assert.deepEqual(
    presets[2].rows.slice(0, 7).map((r) => keyName(r.key)),
    [..."EFGABCD"],
  );
});
test("scales and sequence tokens", () => {
  for (const scale of ["大调", "自然小调", "大调五声", "小调五声"]) {
    const data = generate(
      scale.endsWith("五声") ? "ASDJKL" : "ABCDEFGH",
      40,
      scale,
      "",
      false,
    );
    assert.equal(data.at(-1).midi, 52);
  }
  assert.deepEqual(
    generate("a,←↑→↓ 空格", 40, "全部空弦", "", true).map((r) => [
      r.midi,
      r.key,
      r.hold,
    ]),
    tuning.map((m, i) => [m, [65, 37, 38, 39, 40, 32][i], true]),
  );
  assert.deepEqual(
    generate("01234", 40, "自定义音程", "2,3", false).map((r) => r.midi),
    [40, 42, 45, 47, 50],
  );
});
test("rejects overflow, bad keys and bad intervals", () => {
  for (const args of [
    ["AB", 89, "半音递增"],
    ["A汉", 40, "大调"],
    ["AB", 40, "自定义音程", "0"],
    ["ABCDEFG", 40, "全部空弦"],
  ])
    assert.throws(() => generate(...args));
});

import { physical, batchBind, shiftKey, keyRows } from "../src/profiles.ts";
test("physical and shifted keys", () => {
  assert.equal(physical("AltLeft"), 164);
  assert.equal(physical("ControlRight"), 163);
  assert.equal(physical("F10"), undefined);
  assert.equal(physical("NumpadEnter"), 525);
  assert.deepEqual(
    generate("[Ctrl][Alt]!?[Comma][Tab]", 40, "大调", "", false).map(
      (r) => r.key,
    ),
    [162, 164, 305, 447, 188, 9],
  );
  const keys = keyRows.flat();
  assert.equal(new Set(keys).size, keys.length);
  for (const k of keys) assert.ok(keyName(k) && keyName(shiftKey(k)));
});
test("many pitches to one key", () => {
  const a = [
    { midi: 40, key: 65, hold: true },
    { midi: 42, key: 90, hold: false },
  ];
  const b = batchBind(a, [40, 45, 45], 162, "keep");
  assert.deepEqual(b, [
    { midi: 40, key: 162, hold: true },
    a[1],
    { midi: 45, key: 162, hold: false },
  ]);
  assert.equal(a[0].key, 65);
  assert.ok(
    batchBind(a, [40, 42, 45], 164, "hold").every(
      (r) => r.key === 164 && r.hold,
    ),
  );
});

import { buildPresets, tunings, pitches } from "../src/profiles.ts";
test("all tunings and frets fit the mapper", () => {
  for (const t of Object.values(tunings)) {
    const rows = buildPresets(t);
    assert.deepEqual(
      rows[0].rows.map((r) => r.midi),
      t,
    );
    assert.equal(rows[1].rows[0].midi, t[0]);
    for (const p of rows)
      assert.equal(new Set(p.rows.map((r) => r.midi)).size, p.rows.length);
    for (const m of t)
      for (let i = 0; i <= 24; i++) assert.ok(pitches.includes(m + i));
    assert.deepEqual(
      generate("ABCDEFG".slice(0, t.length), 40, "全部空弦", "", false, t).map(
        (r) => r.midi,
      ),
      t,
    );
  }
});

import { score, calibrate, strength } from "../src/metrics.ts";
test("one pitch confirmation cannot be counted twice", () => {
  const hits = [
    { midi: 40, at: 55 },
    { midi: 45, at: 204 },
    { midi: 38, at: 375 },
  ];
  assert.deepEqual(score(hits, "0 40\n50 40\n150 45"), {
    extra: 1,
    missed: 1,
    expected: 3,
    delay: 55,
  });
  assert.throws(() => score(hits, "0 20"));
});
test("calibration requires dynamic range", () => {
  const l = calibrate(-65, -42, -18);
  assert.equal(l.gate, -55);
  assert.deepEqual(
    [-42, -30, -18].map((n) => strength(n, l)),
    ["轻", "中", "重"],
  );
  assert.throws(() => calibrate(-48, -42, -21));
  assert.throws(() => calibrate(-68, -32, -30));
});
