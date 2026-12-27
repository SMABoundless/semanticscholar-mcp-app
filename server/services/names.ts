// Authors' names, turned into the forms reference managers read.
//
// Semantic Scholar gives one display string per author, not a given and a family
// name: "Heather Piwowar", "Groth P", "van Vuuren, Mark" and whole group names
// all occur. RIS and BibTeX want the family name first, and a group kept whole.
// Splitting a name is a judgement, and it is wrong for some names: a family
// name of two words with no comma ("Federico García Lorca"), and a group whose
// name has none of the words below.

export interface NameParts {
  /** Family name; or the whole name of a group, or of someone with one name. */
  family: string;
  given: string;
  suffix?: string;
}

// Words that mark a group. Whole words only: "Studyvin" is a person.
const GROUP_WORDS = /(?<![\p{L}\p{N}])(?:groups?|grp|consorti(?:um|a)|collaborat(?:ions?|ives?|ors)|investigators|network|committee|council|teams?|task ?force|working party|initiative|alliance|societ(?:y|ies)|association|foundation|federation|organi[sz]ations?|commission|agency|ministry|department|division|institut(?:e|es|ion)?|universit(?:y|ies)|hospitals?|cent(?:er|re|ers|res)|program(?:me)?|project|registry|library|libraries|research|declaration|inc|ltd|llc|gmbh)(?![\p{L}\p{N}])|[&@]|\d{2}|\)$/iu;
// "Declaration on Open Science": no person's name has these words in lower
// case. "in" is left to the Dutch: "Jan in 't Veld" is a person.
const GROUP_LINK = /\s(?:of|on|for|the|and)\s|\sin\s(?!['’]t\s|de[nr]?\s|het\s)|^(?:[Oo]n [Bb]ehalf [Oo]f|[Ff]or [Tt]he)\s/;

const SUFFIX = "Jr\\.?|Sr\\.?|2nd|3rd|4th|II|III|IV";
const SUFFIX_LAST = new RegExp(`^(.+ .+?),? (${SUFFIX})$`, "u");
const SUFFIX_ONLY = new RegExp(`^(?:${SUFFIX})$`, "u");

/** Words that belong with the family name that follows them: "van Gogh", "De La Cruz", "Al Rawahi" */
const PARTICLES = new Set(["van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "ter", "ten", "ibn", "al", "el", "st", "st."]);
// Particles only in lower case. With a capital they are as often a name: "Wen Bin Wei", "Jong Do Seo".
const LOWER_PARTICLES = new Set(["bin", "do", "das"]);
// "Ortega y Gasset", "Costa e Silva", "Puig i Cadafalch": two family names joined
const JOINS = new Set(["y", "e", "i"]);
// In a Vietnamese name "Van" and "Le" are names, not particles: "Hung Van Nguyen"
const VIETNAMESE = new Set(["nguyen", "tran", "le", "pham", "hoang", "huynh", "phan", "vu", "vo", "dang", "bui", "do", "ho", "ngo", "duong", "ly", "dinh", "truong", "trinh", "doan", "luong", "dao", "cao", "lai", "lam", "mai", "thai", "chu", "luu", "phung", "quach", "kieu", "trieu", "giang", "vuong", "chau", "thi"]);
// Family names of two letters that are often written in capitals: "Xiaopeng LI"
const SHORT_FAMILY = /^(?:AI|AN|AO|BA|BI|BO|BU|DO|DU|FU|GE|GO|GU|HA|HE|HO|HU|IM|JI|JO|JU|KE|KI|KO|KU|LA|LE|LI|LO|LU|LV|LY|MA|MI|MO|MU|NA|NG|NI|NO|OH|OU|PI|PU|QI|QU|RA|RI|RO|RU|SO|SU|TA|TO|TU|UM|VO|VU|WI|WU|XI|XU|YE|YI|YO|YU|ZU)$/;

const fold = (word: string): string => word.normalize("NFKD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

/** "P", "P.T." or "P.-T." as the first word of a name. */
const isInitials = (word: string): boolean => /^\p{Lu}{1,3}$/u.test(word.replace(/[.-]/g, ""));

/** "K" or "K." */
const isOneInitial = (word: string): boolean => /^\p{Lu}\.?$/u.test(word);

/**
 * Initials as the last word: "P" in "Groth P", "JA" in "Smith JA", "E.A.".
 * Three capitals with no dots are read as a family name ("Eun Young LEE"),
 * and so are two that make a common one ("Xiaopeng LI").
 */
function isLastInitials(word: string): boolean {
  if (word.includes(".")) return isInitials(word);
  return /^\p{Lu}$/u.test(word) || (/^\p{Lu}{2}$/u.test(word) && !SHORT_FAMILY.test(word));
}

/** Whether the word at `index` is a particle of the family name after it. */
function isParticle(words: string[], index: number): boolean {
  const word = words[index];
  if (LOWER_PARTICLES.has(word)) return true;
  if (!PARTICLES.has(word.toLowerCase())) return false;
  return word === word.toLowerCase() || !words.some((other, i) => i !== index && VIETNAMESE.has(fold(other)));
}

export const isEtAl = (name: string): boolean => /^et\.? al\.?$/i.test(name.trim());

/** A name as written, in parts. "Ludwig van Beethoven" is van Beethoven, Ludwig. */
export function splitName(name: string): NameParts {
  let rest = name.trim().replace(/\s+/g, " ");
  if (GROUP_WORDS.test(rest) || GROUP_LINK.test(rest)) return { family: rest, given: "" };
  const parts = (family: string, given: string, suffix = ""): NameParts => ({ family, given, ...(suffix ? { suffix } : {}) });

  let suffix = "";
  const jr = rest.match(SUFFIX_LAST);
  if (jr) [, rest, suffix] = jr;
  if (rest.includes(",")) {
    const [family, ...others] = rest.split(",").map(s => s.trim()).filter(Boolean);
    // BibTeX's order: "Jack, Jr., Clifford"
    if (others.length > 1 && SUFFIX_ONLY.test(others[0])) suffix = others.shift()!;
    return parts(family ?? "", others.join(" "), suffix);
  }
  const words = rest.split(" ");
  if (words.length === 1) return parts(rest, "");
  // "Groth P" is family name first; in "J. K. LEE" the initials already came first
  if (isLastInitials(words[words.length - 1]) && !isInitials(words[0])) {
    // "Lakshmi K R": every initial at the end goes with the given names
    let first = words.length - 1;
    while (first > 1 && isOneInitial(words[first - 1])) first--;
    return parts(words.slice(0, first).join(" "), words.slice(first).join(" "), suffix);
  }
  let start = words.length - 1;
  while (start > 1) {
    if (isParticle(words, start - 1)) start--;
    else if (start > 2 && JOINS.has(words[start - 1])) start -= 2;
    else break;
  }
  return parts(words.slice(start).join(" "), words.slice(0, start).join(" "), suffix);
}

/** "Piwowar, Heather" or "Jack, Clifford, Jr.": the order RIS asks for. A group stays as it is. */
export function surnameFirst(name: string): string {
  const { family, given, suffix } = splitName(name);
  return [family, given, suffix].filter(Boolean).join(", ");
}

/**
 * "Jack, Jr., Clifford": the order BibTeX asks for. A group is braced: BibTeX
 * would otherwise split its name into first and last names, and into two
 * authors at any "and". `escape` makes the text safe for LaTeX.
 */
export function bibtexName(name: string, escape: (text: string) => string): string {
  if (isEtAl(name)) return "others"; // BibTeX's own word for "et al."
  const { family, given, suffix } = splitName(name);
  if (!given) return /[\s,]/.test(family) ? `{${escape(family)}}` : escape(family);
  return [family, suffix, given].filter((p): p is string => Boolean(p)).map(escape).join(", ");
}
