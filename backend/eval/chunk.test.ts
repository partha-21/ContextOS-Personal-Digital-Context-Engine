import assert from "node:assert/strict";
import { chunk, isMeaningfulQuote } from "../src/extract.js";

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const SIZES = [20, 50, 200, 1800];

// 1. No chunk ever exceeds the size, whatever the input looks like.
const samples: Record<string, string> = {
  paragraphs: Array.from(
    { length: 40 },
    (_, i) => `Paragraph ${i} talks about databases and decisions.`,
  ).join("\n\n"),
  oneLongSentence: "alpha beta gamma delta ".repeat(500).trim(),
  urls: ("see https://example.com/" + "a".repeat(300) + " and more words here ").repeat(10),
  code: "function f(x) {\n  return x * 2;\n}\n\n".repeat(50),
  unbroken: "x".repeat(5000),
  mixed: "Short.\n\n" + "Long sentence without end ".repeat(100) + "\n\n" + "y".repeat(400),
};
for (const [name, text] of Object.entries(samples))
  for (const size of SIZES)
    for (const c of chunk(text, size))
      assert.ok(c.length <= size, `${name}: chunk of ${c.length} exceeds ${size}`);

// 2. Ordinary words are never split: every output word is an input word (no long tokens in this sample).
const prose = Array.from({ length: 800 }, (_, i) => `word${i % 37}`).join(" ");
const inputWords = new Set(words(prose));
for (const size of [30, 100, 1800])
  for (const c of chunk(prose, size))
    for (const w of words(c)) assert.ok(inputWords.has(w), `split a word: ${w}`);

// 3. Nothing is lost: the words come back in the same order.
for (const text of [samples.paragraphs, samples.oneLongSentence, prose])
  assert.deepEqual(words(chunk(text, 90).join(" ")), words(text));
assert.equal(chunk(samples.unbroken, 1800).join(""), samples.unbroken);

// 4. Exact boundaries, separators included.
assert.equal(chunk("a".repeat(100), 100).length, 1);
assert.equal(chunk("a".repeat(48) + "\n\n" + "b".repeat(50), 100).length, 1); // 48 + 2 + 50 = 100
assert.equal(chunk("a".repeat(48) + "\n\n" + "b".repeat(51), 100).length, 2); // one over
assert.deepEqual(chunk("One.\n\nTwo.\n\nThree."), ["One.\n\nTwo.\n\nThree."]);
assert.deepEqual(chunk("   \n\n  "), []);
console.log("chunk: all cases pass");

// 5. Evidence quotes: trivial fragments are rejected, short meaningful ones accepted.
for (const bad of ["a", ".", "the", "to be", "We use it.", "ok sure", "  ??  ", "of the"])
  assert.equal(isMeaningfulQuote(bad), false, `should reject: ${bad}`);
for (const good of [
  "Use MongoDB.",
  "Asha will send the document.",
  "We decided to use PostgreSQL.",
])
  assert.equal(isMeaningfulQuote(good), true, `should accept: ${good}`);
console.log("evidence quotes: all cases pass");
