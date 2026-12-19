import test from "node:test";
import assert from "node:assert/strict";
import { tuning, tunings } from "../src/profiles.ts";
import {
  keys,
  previewNotes,
  tones,
  shapeFor,
  scaleTypes,
  chordTypes,
  voicings,
  transpose,
} from "../src/theory.ts";
test("theory spells notes and degrees in key", () => {
  assert.deepEqual(
    tones(9, "minor pentatonic", false).map((n) => n.name),
    ["A", "C", "D", "E", "G"],
  );
  assert.deepEqual(
    tones(5, "major", false).map((n) => n.name),
    ["F", "G", "A", "B♭", "C", "D", "E"],
  );
  assert.deepEqual(
    tones(0, "m7b5", true).map((n) => n.degree),
    ["1", "♭3", "♭5", "♭7"],
  );
  assert.deepEqual(
    tones(4, "5", true).map((n) => n.pc),
    [4, 11],
  );
  for (const key of keys.keys())
    for (const kind of Object.keys(scaleTypes)) {
      const notes = tones(key, kind, false);
      assert.ok(notes.length >= 5);
      assert.equal(notes[0].pc, key);
    }
});
test("movable major forms cover all chord tones in the correct position", () => {
  for (const strings of Object.values(tunings)) {
    const delta = transpose(strings);
    if (delta === null) {
      assert.deepEqual(voicings(0, "M", strings), []);
      continue;
    }
    for (const key of keys.keys()) {
      const major = tones(key, "M", true).map((n) => n.pc);
      for (let i = 0; i < 5; i++) {
        const { grip, lo, hi } = shapeFor(key, i, delta);
        const actual = grip.flatMap((f, j) => {
          if (f < 0) return [];
          assert.ok(f >= lo && f <= hi);
          return [(strings.slice(-6)[j] + f) % 12];
        });
        assert.deepEqual(new Set(actual), new Set(major));
      }
    }
  }
  assert.equal(transpose(tunings["Drop D"]), null);
});
test("each standard chord has a playable voicing without extra pitches", () => {
  for (const key of keys.keys())
    for (const kind of Object.keys(chordTypes)) {
      const expected = new Set(tones(key, kind, true).map((n) => n.pc));
      const grips = voicings(key, kind, tuning);
      assert.ok(grips.length > 0, kind);
      for (const g of grips) {
        assert.deepEqual(
          new Set(
            g.frets.flatMap((f, i) => (f < 0 ? [] : [(f + tuning[i]) % 12])),
          ),
          expected,
        );
        assert.equal(g.fingers.length, 6);
        assert.ok(g.frets.every((f, i) => f <= 0 || g.fingers[i] > 0));
        assert.ok(
          Math.max(...g.frets) - Math.min(...g.frets.filter((f) => f >= 0)) <=
            12,
        );
        assert.ok(g.frets.every((f) => f >= -1 && f <= 24));
      }
    }
});
test("C major pentatonic positions each provide two notes per string", () => {
  const pcs = tones(0, "major pentatonic", false).map((n) => n.pc);
  for (let i = 0; i < 5; i++) {
    const { lo, hi } = shapeFor(0, i, 0);
    for (const m of tuning)
      assert.equal(
        Array.from({ length: hi - lo + 1 }, (_, k) => m + lo + k).filter((v) =>
          pcs.includes(v % 12),
        ).length,
        2,
      );
  }
});

test("preview uses string pitches, muted strings, alternate tuning and CAGED octave", () => {
  const c = tones(0, "M", true);
  const strings = [40, 45, 50, 55, 59, 64];
  const grip = shapeFor(0, 0, 0).grip;
  assert.deepEqual(previewNotes(0, c, strings, grip), [48, 52, 55, 60, 64]);
  assert.deepEqual(
    previewNotes(0, c, [35, ...strings], grip, true),
    [60, 64, 67, 72, 76],
  );
  assert.deepEqual(
    previewNotes(
      0,
      c,
      strings.map((n) => n - 2),
      [0, 2, 2, -1, -1, -1],
    ),
    [38, 45, 50],
  );
  assert.deepEqual(
    previewNotes(0, tones(0, "maj9", true), strings),
    [48, 52, 55, 59, 62],
  );
  for (const root of keys.keys())
    for (const kind of Object.keys(chordTypes)) {
      const notes = tones(root, kind, true);
      assert.deepEqual(
        previewNotes(root, notes, strings).map((n) => n % 12),
        notes.map((n) => n.pc),
      );
    }
});
