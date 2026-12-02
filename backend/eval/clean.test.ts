import assert from "node:assert/strict"; import { stripQuoted } from "../src/email-clean.js";
const f = (s: string) => stripQuoted(s).fresh;
assert.equal(f("We will use PostgreSQL.\n\nOn Mon, Nov 20, 2026 at 9:00 AM Asha <a@x.com> wrote:\n> Should we use MongoDB?\n> Thoughts?"), "We will use PostgreSQL.");
assert.equal(f("Agreed.\n\nOn Mon, Nov 20, 2026 at 9:00 AM Asha Kumar\n<asha@example.com> wrote:\n> old text"), "Agreed.");
assert.equal(f("Ship it Friday.\n\nFrom: Ravi\nSent: Monday, November 20, 2026\nTo: Asha\nSubject: Release\n\nold body"), "Ship it Friday.");
assert.equal(f("On Mon, Asha wrote:\n> Q1: database?\nPostgreSQL.\n> Q2: deadline?\nJanuary 15."), "PostgreSQL.\nJanuary 15.");
assert.equal(f("Done.\n\nSent from my iPhone\n-- \nRavi\nCTO"), "Done.");
assert.match(f("FYI\n\n---------- Forwarded message ---------\nWe decided to move to PostgreSQL."), /decided to move/);
console.log("email-clean: all 6 cases pass");

import { withContext } from "../src/email-clean.js";
const r = stripQuoted("Yes.\n-- \nRavi\nCTO\n\nOn Mon, Asha wrote:\n> Should we use PostgreSQL?");
assert.equal(r.fresh, "Yes."); assert.match(r.quoted, /PostgreSQL/); assert.doesNotMatch(r.quoted, /CTO/);
assert.match(withContext("Yes.", r.quoted), /\[Earlier in this thread, for context\]\nOn Mon, Asha wrote:\nShould we use PostgreSQL\?/);
assert.equal(withContext("x".repeat(250), r.quoted), "x".repeat(250));
assert.equal(withContext("Done.", stripQuoted("Done.\n-- \nRavi").quoted), "Done.");
console.log("email-clean: context cases pass");
