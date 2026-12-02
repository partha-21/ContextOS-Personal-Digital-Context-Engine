import assert from "node:assert/strict"; import { chunk } from "../src/extract.js";
const big = "word ".repeat(3000);
const a = chunk(big); assert.ok(a.length > 1 && a.every(c => c.length <= 1800 + 2), "hard split keeps chunks small");
assert.equal(a.join(" ").replace(/\s+/g, " ").trim().length, big.replace(/\s+/g, " ").trim().length, "no text lost");
const sent = Array.from({ length: 300 }, (_, i) => `Sentence number ${i} says something useful.`).join(" ");
assert.ok(chunk(sent).every(c => c.length <= 1802));
assert.deepEqual(chunk("One.\n\nTwo.\n\nThree."), ["One.\n\nTwo.\n\nThree.\n\n"]);
assert.deepEqual(chunk("   \n\n  "), []);
console.log("chunk: all cases pass");
