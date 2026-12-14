import assert from "node:assert/strict";
import { similar, classifyTask, ymd } from "../src/dedupe.js";
assert.ok(similar("Send the architecture document by Friday", "send architecture document"));
assert.ok(similar("Complete database migration", "Complete the database migration"));
assert.ok(!similar("Complete database migration", "Send the architecture document"));
assert.ok(!similar("Review pull request", "Review budget"));
const ex = [
  { id: 1, description: "Complete database migration", deadline: "2027-01-15", status: "pending" },
];
assert.equal(
  classifyTask(ex, {
    description: "Complete the database migration",
    deadline: new Date(2027, 0, 15, 12),
  }).action,
  "skip",
);
assert.equal(
  classifyTask(ex, { description: "Complete database migration", deadline: null }).action,
  "skip",
);
assert.equal(
  classifyTask(ex, {
    description: "Complete database migration",
    deadline: new Date(2027, 0, 22, 12),
  }).action,
  "review",
);
assert.equal(
  classifyTask(ex, { description: "Write release notes", deadline: null }).action,
  "insert",
);
assert.equal(ymd(new Date(2027, 0, 15, 0, 0)), "2027-01-15");
console.log("dedupe: all cases pass");
