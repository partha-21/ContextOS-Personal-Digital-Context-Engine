// Removes quoted replies, reply headers and signatures so each email contributes only its own new text.
// Forwarded messages are kept on purpose: their content is new to the user's context.
const ATTRIBUTION =
  /^(on|le|el|am|il|em)\s.{5,250}?(wrote|a écrit|escribió|schrieb|ha scritto|escreveu)\s*:?\s*$/i;
const ORIGINAL = /^\s*-{2,}\s*original (message|appointment)\s*-{2,}\s*$/i;
const HDR_FROM = /^(from|de|von):\s/i,
  HDR_SENT = /^(sent|date|envoyé|enviado|gesendet):/i;
// A forwarded message carries new content for the user. Gmail, Apple Mail and Thunderbird mark it with a separator;
// Outlook marks it only by a header block whose subject starts with FW:/Fwd:.
const FORWARD = /^\s*(-{3,}\s*forwarded message\s*-{3,}|begin forwarded message:?)\s*$/i;
const FORWARD_SUBJECT = /^subject:\s*(fw|fwd|wg|tr|rv)\s*:/i;
const MOBILE =
  /^(sent from my .*|sent from (outlook|mail|yahoo mail).*|get outlook for .*|envoyé de mon .*)$/i;

export function stripQuoted(
  raw: string,
  opts: { signatures?: boolean } = {},
): { fresh: string; quoted: string } {
  const lines = raw.replace(/\r/g, "").split("\n");
  const keep: string[] = [],
    quoted: string[] = [];
  let inSig = false,
    inForward = false;
  const isQ = (l: string) => l.trim().startsWith(">");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (inForward) {
      keep.push(lines[i]); // everything after a forward marker is content, headers included
      continue;
    }
    if (FORWARD.test(t)) {
      inForward = true;
      keep.push(lines[i]);
      continue;
    }
    const two = (t + " " + (lines[i + 1] || "").trim()).trim(); // attribution lines often wrap
    const attr = ATTRIBUTION.test(t)
      ? 1
      : ATTRIBUTION.test(two) && /^(on|le|el|am|il|em)\s/i.test(t)
        ? 2
        : 0;
    const outlook =
      HDR_FROM.test(t) && lines.slice(i + 1, i + 5).some((l) => HDR_SENT.test(l.trim()));
    const rule = /^_{10,}$/.test(t) && HDR_FROM.test((lines[i + 1] || "").trim());
    const sig = (opts.signatures ?? true) && (lines[i] === "-- " || t === "--"); // GitHub markdown: pass signatures:false
    if (inSig && !(attr || outlook || rule || ORIGINAL.test(t) || isQ(lines[i]))) continue; // signature body is dropped, not treated as a quote
    inSig = false;
    if (sig) {
      inSig = true;
      continue;
    }
    if (ORIGINAL.test(t) || outlook || rule) {
      if ((outlook || rule) && lines.slice(i, i + 8).some((l) => FORWARD_SUBJECT.test(l.trim()))) {
        inForward = true; // an Outlook forward looks like a reply header; the FW: subject tells them apart
        keep.push(lines[i]);
        continue;
      }
      quoted.push(...lines.slice(i));
      break;
    }
    if (attr) {
      const rest = lines.slice(i + attr).filter((l) => l.trim());
      if (!rest.length || rest.filter(isQ).length / rest.length >= 0.6) {
        quoted.push(...lines.slice(i));
        break;
      }
      i += attr - 1;
      continue; // interleaved reply: drop only the attribution line, keep the answers
    }
    if (isQ(lines[i])) {
      quoted.push(t.replace(/^[>\s]+/, ""));
      continue;
    }
    if (MOBILE.test(t)) continue;
    keep.push(lines[i]);
  }
  return {
    fresh: keep
      .join("\n")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    quoted: quoted.join("\n").trim(),
  };
}

// A very short reply ("Yes, let's do that") is meaningless alone, so keep the nearest quoted text as background.
export function withContext(fresh: string, quoted: string): string {
  if (fresh.length >= 200 || !quoted) return fresh;
  const ctx = quoted
    .replace(/^[>\s]+/gm, "")
    .replace(/\n{2,}/g, "\n")
    .slice(0, 500)
    .trim();
  return ctx ? `${fresh}\n\n[Earlier in this thread, for context]\n${ctx}` : fresh;
}
