// Cleaning text as Semantic Scholar sends it. Most is plain already. Some
// journal names carry HTML entities ("Food &amp; Function"), and a few
// abstracts carry the publisher's JATS and MathML markup. Everything here is pure.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", thinsp: " ", ensp: " ", emsp: " ", minus: "−", times: "×",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

// Markup by name, because "a < b and c > d" is text and computer science is full of it
const TAG_NAMES = "(?:jats|mml|xlink):[a-z-]+|p|div|br|title|sec|i|b|u|em|strong|sub|sup|scp|sc|italic|bold|underline|monospace|span|inline-formula|disp-formula|inline-graphic|alternatives|tex-math|math|mrow|mi|mn|mo|msub|msup|msubsup|mfrac|mtext|mspace|mstyle";
const TAG = new RegExp(`</?(${TAG_NAMES})(?:\\s[^<>]*=[^<>]*)?\\s*/?>`, "gi");
const CLOSING = new RegExp(`</(${TAG_NAMES})\\s*>`, "gi");
const BLOCK = /^(?:(?:jats:)?(?:p|div|title|sec)|br)$/i;
// A formula given twice, as TeX and as MathML: the MathML is the one that reads as text
const TEX_TWIN = /<tex-math\b[^<>]*>[^<]*<\/tex-math>(?=\s*<alternatives>\s*<mml:math\b)/gi;

/**
 * Text without markup. A tag goes only when the text also closes it (or it
 * closes itself), so "a<b>c" stays as written.
 */
export function stripMarkup(text: string): string {
  if (!text.includes("<")) return text;
  const closed = new Set([...text.matchAll(CLOSING)].map(m => m[1].toLowerCase()));
  return text.replace(TEX_TWIN, "").replace(TAG, (tag, name: string) => {
    if (!tag.endsWith("/>") && !closed.has(name.toLowerCase()) && !/^br$/i.test(name)) return tag;
    return BLOCK.test(name) ? " " : "";
  });
}

/** One line of plain text: markup gone, entities decoded, white space collapsed. */
export function plainText(value: string | null | undefined): string {
  return decodeEntities(stripMarkup(value ?? "")).replace(/\s+/g, " ").trim();
}
