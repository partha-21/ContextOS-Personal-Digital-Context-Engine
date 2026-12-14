import assert from "node:assert/strict";
import { stripQuoted } from "../src/email-clean.js";
const f = (s: string) => stripQuoted(s).fresh;
// 1. Gmail-style top reply
assert.equal(
  f(
    "We will use PostgreSQL.\n\nOn Mon, Nov 20, 2026 at 9:00 AM Asha <a@x.com> wrote:\n> Should we use MongoDB?\n> Thoughts?",
  ),
  "We will use PostgreSQL.",
);
// 2. wrapped attribution line
assert.equal(
  f("Agreed.\n\nOn Mon, Nov 20, 2026 at 9:00 AM Asha Kumar\n<asha@example.com> wrote:\n> old text"),
  "Agreed.",
);
// 3. Outlook header block
assert.equal(
  f(
    "Ship it Friday.\n\nFrom: Ravi\nSent: Monday, November 20, 2026\nTo: Asha\nSubject: Release\n\nold body",
  ),
  "Ship it Friday.",
);
// 4. interleaved answers are kept, quotes are dropped
assert.equal(
  f("On Mon, Asha wrote:\n> Q1: database?\nPostgreSQL.\n> Q2: deadline?\nJanuary 15."),
  "PostgreSQL.\nJanuary 15.",
);
// 5. signature and mobile footer
assert.equal(f("Done.\n\nSent from my iPhone\n-- \nRavi\nCTO"), "Done.");
// 6. forwarded content is preserved
assert.match(
  f("FYI\n\n---------- Forwarded message ---------\nWe decided to move to PostgreSQL."),
  /decided to move/,
);
console.log("email-clean: all 6 cases pass");

import { withContext } from "../src/email-clean.js";
// 7. signature followed by a quote: signature dropped, quote kept as context source
const r = stripQuoted("Yes.\n-- \nRavi\nCTO\n\nOn Mon, Asha wrote:\n> Should we use PostgreSQL?");
assert.equal(r.fresh, "Yes.");
assert.match(r.quoted, /PostgreSQL/);
assert.doesNotMatch(r.quoted, /CTO/);
// 8. short reply gets context; long reply and signature-only do not
assert.match(
  withContext("Yes.", r.quoted),
  /\[Earlier in this thread, for context\]\nOn Mon, Asha wrote:\nShould we use PostgreSQL\?/,
);
assert.equal(withContext("x".repeat(250), r.quoted), "x".repeat(250));
assert.equal(withContext("Done.", stripQuoted("Done.\n-- \nRavi").quoted), "Done.");
console.log("email-clean: context cases pass");
assert.match(
  stripQuoted("Fix applied.\n--\nmore detail", { signatures: false }).fresh,
  /more detail/,
);
console.log("email-clean: github option passes");

// forwarded messages are content, not quoted replies (CTX-INT-02)
const gmailForward = stripQuoted(
  "FYI, see below.\n\n---------- Forwarded message ---------\nFrom: Asha <a@x.com>\nDate: Mon, Nov 20, 2026 at 9:00 AM\nSubject: Database decision\nTo: Ravi <r@x.com>\n\nWe decided to move to PostgreSQL.",
);
assert.match(gmailForward.fresh, /We decided to move to PostgreSQL/);
assert.match(gmailForward.fresh, /From: Asha/);
assert.equal(gmailForward.quoted, "");
const outlookForward = stripQuoted(
  "Please see below.\n\nFrom: Asha\nSent: Monday, November 20, 2026 9:00 AM\nTo: Ravi\nSubject: FW: Database decision\n\nWe decided to move to PostgreSQL.",
);
assert.match(outlookForward.fresh, /decided to move to PostgreSQL/);
const appleForward = stripQuoted(
  "Look at this\n\nBegin forwarded message:\n\nFrom: Asha\nDate: 20 November 2026\nSubject: Plan\n\nShip it Friday.",
);
assert.match(appleForward.fresh, /Ship it Friday/);
const outlookReply = stripQuoted(
  "Agreed.\n\nFrom: Asha\nSent: Monday, November 20, 2026\nTo: Ravi\nSubject: RE: Plan\n\nold text",
);
assert.equal(outlookReply.fresh, "Agreed."); // an ordinary reply header is still cut
console.log("email-clean: forwarded messages are kept");
