// Reading citations and judging matches: the pure half of the reference check.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestCandidate, firstSurname, judgeIdentifiedPaper, judgeSearchCandidate, parseReference, titleCandidates, titleSaysRetracted,
  titleSimilarity, titleWithoutNotes, yearsIn,
} from "../server/services/references.js";
import { toPaper } from "../server/services/papers.js";
import type { CheckedReference, PaperOutput } from "../server/output-types.js";
import { confidentPaperIds, mergeChecked, summaryOf } from "../ui/shared/utils/references.js";
import { paper, sha } from "./helpers/harness.js";

const SCAFFOLDS: PaperOutput = toPaper(paper(1, {
  title: "Structural Scaffolds for Citation Intent Classification in Scientific Publications", year: 2019,
  authors: [{ authorId: "1", name: "Arman Cohan" }, { authorId: "2", name: "Waleed Ammar" }, { authorId: "3", name: "Madeleine van Zuylen" }],
}));
const APA = "Cohan, A., Ammar, W., van Zuylen, M., & Cady, F. (2019). Structural scaffolds for citation intent classification in scientific publications. In Proceedings of NAACL-HLT (pp. 3586–3596).";
const VANCOUVER = "Vaswani A, Shazeer N, Parmar N, et al. Attention is all you need. Adv Neural Inf Process Syst. 2017;30:5998-6008.";
const MLA = "Devlin, Jacob, et al. “BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding.” Proceedings of NAACL-HLT, 2019, pp. 4171–86.";

test("an identifier is found wherever it sits in a reference", () => {
  const id = (raw: string) => parseReference(raw).id;
  assert.deepEqual(id("10.18653/v1/N19-1361"), { kind: "doi", id: "DOI:10.18653/v1/N19-1361", value: "10.18653/v1/N19-1361" });
  assert.equal(id("https://doi.org/10.18653/v1/N19-1361.")!.id, "DOI:10.18653/v1/N19-1361", "a full stop after a DOI is not part of it");
  assert.equal(id(`${APA} https://doi.org/10.18653/v1/N19-1361`)!.id, "DOI:10.18653/v1/N19-1361");
  assert.equal(id("doi:10.1016/S0140-6736(97)11096-0")!.id, "DOI:10.1016/S0140-6736(97)11096-0", "brackets inside a DOI are kept");
  assert.deepEqual(id("arXiv:1904.01608v2"), { kind: "arxiv", id: "ARXIV:1904.01608", value: "1904.01608" });
  assert.equal(id("https://arxiv.org/pdf/1706.03762.pdf")!.id, "ARXIV:1706.03762");
  assert.equal(id("Maldacena J. The large N limit. arXiv:hep-th/9711200")!.id, "ARXIV:hep-th/9711200");
  assert.equal(id("Vaswani et al. Attention is all you need. arXiv preprint arXiv:1706.03762 (2017)")!.id, "ARXIV:1706.03762");
  assert.deepEqual(id("PMC2323736"), { kind: "pmcid", id: "PMCID:2323736", value: "PMC2323736" });
  assert.equal(id("PMID: 9500320")!.id, "PMID:9500320");
  assert.equal(id("9500320")!.id, "PMID:9500320");
  assert.equal(id("https://pubmed.ncbi.nlm.nih.gov/9500320/")!.id, "PMID:9500320");
  assert.equal(id(`https://www.semanticscholar.org/paper/Structural-Scaffolds/${sha(1)}`)!.id, sha(1));
  assert.equal(id(sha(1).toUpperCase())!.kind, "s2_id");
  assert.equal(id("CorpusId: 102483154")!.id, "CorpusId:102483154");
  assert.equal(id(APA), null);
  assert.equal(id("Smith (2019). A study of 12345678 patients."), null, "a number inside a citation is not a PMID");
});

test("a reference that is more than its identifier has text to compare", () => {
  assert.equal(parseReference("10.18653/v1/N19-1361").hasText, false);
  assert.equal(parseReference("doi: https://doi.org/10.18653/v1/N19-1361").hasText, false);
  assert.equal(parseReference("arXiv preprint arXiv:1706.03762").hasText, false);
  assert.equal(parseReference(`${APA} doi:10.18653/v1/N19-1361`).hasText, true);
  assert.equal(parseReference("Attention is all you need. arXiv:1706.03762").hasText, true);
  assert.equal(parseReference(APA).hasText, true);
});

test("the title is picked out of a citation, whatever its style", () => {
  assert.equal(titleCandidates(APA)[0], "Structural scaffolds for citation intent classification in scientific publications");
  assert.equal(titleCandidates(VANCOUVER)[0], "Attention is all you need");
  assert.equal(titleCandidates(MLA)[0], "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding");
  assert.equal(titleCandidates("A. Cohan, W. Ammar, M. van Zuylen, and F. Cady, \"Structural scaffolds for citation intent classification in scientific publications,\" in Proc. NAACL, 2019.")[0],
    "Structural scaffolds for citation intent classification in scientific publications");
  // Vancouver style runs the title on from the last author's initial
  assert.equal(titleCandidates("LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444.")[0], "Deep learning");
  assert.equal(titleCandidates("Hinton GE, Salakhutdinov RR. Reducing the dimensionality of data with neural networks. Science. 2006;313(5786):504-7.")[0],
    "Reducing the dimensionality of data with neural networks");
  assert.equal(titleCandidates("Smith J. The U.S. Policy on trade after the war. J Econ Hist. 1990;50:1-20.")[0], "The U.S. Policy on trade after the war",
    "an abbreviation inside a title is not taken for an author's initial");
  assert.equal(titleCandidates("Escherichia coli O157:H7 outbreaks in the U.S. Midwest and their causes. Lancet. 2001.")[0],
    "Escherichia coli O157:H7 outbreaks in the U.S. Midwest and their causes");
  assert.deepEqual(titleCandidates("Smith 2019"), []);
});

test("the first author's family name is read from the start of a citation", () => {
  assert.equal(firstSurname(APA), "Cohan");
  assert.equal(firstSurname(VANCOUVER), "Vaswani");
  assert.equal(firstSurname("[12] van Zuylen, M. (2020). A title of some length."), "Zuylen");
  assert.equal(firstSurname("3. LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015."), "LeCun");
  assert.equal(firstSurname("A. Cohan and W. Ammar, “A title of some length,” 2019."), "Cohan");
  assert.equal(firstSurname("structural scaffolds for citation intent"), null, "a title on its own gives no name");
});

test("titles are compared by their meaningful words", () => {
  assert.equal(titleSimilarity(SCAFFOLDS.title, APA), 1);
  assert.equal(titleSimilarity("Étude de la classification", "Etude de la classification des citations"), 1, "accents do not matter");
  assert.ok(titleSimilarity(SCAFFOLDS.title, "Structural scaffolds for intent detection in dialogue") < 0.6);
  assert.equal(titleWithoutNotes("RETRACTED: A study of things"), "A study of things");
  assert.equal(titleWithoutNotes("A study of things (Retracted article. See vol 375, pg 445, 2010)"), "A study of things");
  assert.equal(titleSaysRetracted("RETRACTED: A study of things"), true);
  assert.equal(titleSaysRetracted("Withdrawn: A study of things"), true);
  assert.equal(titleSaysRetracted("Retracted papers and their citations"), false, "a paper about retraction is not a retracted paper");
  assert.deepEqual(yearsIn("Vol. 30 (2017), pp. 5998-6008, accessed 2024"), [2017, 2024], "page numbers are not years");
});

test("a paper found by title is likely only when title, an author and the year agree", () => {
  assert.deepEqual(judgeSearchCandidate(SCAFFOLDS, APA), { status: "likely", similarity: 1, notes: [] });

  const wrongYear = judgeSearchCandidate(SCAFFOLDS, APA.replace("2019", "2012"));
  assert.equal(wrongYear.status, "possible");
  assert.match(wrongYear.notes.join(" "), /year differs from the paper's \(2019\)/);

  const wrongAuthors = judgeSearchCandidate(SCAFFOLDS, "Henderson, T., & Okafor, L. (2019). Structural scaffolds for citation intent classification in scientific publications.");
  assert.equal(wrongAuthors.status, "possible");
  assert.match(wrongAuthors.notes.join(" "), /None of the paper's authors/);

  const partTitle = judgeSearchCandidate(SCAFFOLDS, "Cohan, A. (2019). Structural scaffolds for citation classification in publications.");
  assert.equal(partTitle.status, "possible");
  assert.match(partTitle.notes[0], /only partly matches/);

  assert.equal(judgeSearchCandidate(SCAFFOLDS, VANCOUVER).status, "not_found");

  const short = toPaper(paper(2, { title: "Deep learning", year: 2015, authors: [{ authorId: "9", name: "Yann LeCun" }] }));
  const judged = judgeSearchCandidate(short, "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444.");
  assert.equal(judged.status, "possible", "a two-word title is not enough to call a match likely");
  assert.match(judged.notes.join(" "), /very short/);

  const namesake = toPaper(paper(5, { title: "Deep Learning", year: 2026, authors: [{ authorId: "8", name: "Someone Else" }] }));
  const turnedDown = judgeSearchCandidate(namesake, "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444.");
  assert.equal(turnedDown.status, "not_found", "a short title with other authors and another year is a different paper");
  assert.match(turnedDown.notes[0], /short title/);
  assert.equal(judgeSearchCandidate({ ...SCAFFOLDS, year: 2012 }, "Henderson, T. (2021). Structural scaffolds for citation intent classification in scientific publications.").status, "possible",
    "a long title is still offered when authors and year differ: a real title with invented details is worth seeing");

  const noYear = judgeSearchCandidate(SCAFFOLDS, "Cohan et al., Structural scaffolds for citation intent classification in scientific publications");
  assert.equal(noYear.status, "likely", "a citation without a year is not held against the paper");
});

test("a paper found by identifier is checked against the citation's title", () => {
  assert.equal(judgeIdentifiedPaper(SCAFFOLDS, "10.18653/v1/N19-1361", false).status, "matched");
  assert.equal(judgeIdentifiedPaper(SCAFFOLDS, `${APA} doi:10.18653/v1/N19-1361`, true).status, "matched");
  const wrong = judgeIdentifiedPaper(SCAFFOLDS, `${VANCOUVER} doi:10.18653/v1/N19-1361`, true);
  assert.equal(wrong.status, "possible");
  assert.match(wrong.notes[0], /title does not match the citation/);
});

test("of several candidates the best match wins, and the more cited of equals", () => {
  const stray = toPaper(paper(3, { title: "Citation intent classification with scaffolds", citationCount: 5000 }));
  const twin = { ...SCAFFOLDS, id: sha(4), citation_count: 2 };
  const best = bestCandidate([stray, twin, SCAFFOLDS], APA)!;
  assert.equal(best.paper.id, SCAFFOLDS.id);
  assert.equal(best.judgement.status, "likely");
  assert.equal(bestCandidate([], APA), null);
});

const row = (index: number, status: CheckedReference["status"], n: number | null, over: Partial<CheckedReference> = {}): CheckedReference => ({
  index, input: `reference ${index}`, status, method: n == null ? null : "doi", paper: n == null ? null : toPaper(paper(n)),
  title_similarity: null, title_says_retracted: false, notes: [], ...over,
});

test("the view selects only confident matches, and counts by status", () => {
  const results = [row(1, "matched", 1), row(2, "likely", 2), row(3, "possible", 3), row(4, "not_found", null), row(5, "matched", 5, { title_says_retracted: true }), row(6, "matched", 1), row(7, "unchecked", null)];
  assert.deepEqual(confidentPaperIds(results), [sha(1), sha(2)], "possible and retracted are left out; a repeat counts once");
  assert.deepEqual(summaryOf(results), { total: 7, matched: 3, likely: 1, possible: 1, not_found: 1, unchecked: 1, errors: 0 });
});

test("a second check fills in the references the first did not reach, keeping their numbers", () => {
  const first = [row(1, "matched", 1), row(2, "unchecked", null), row(3, "likely", 3), row(4, "unchecked", null)];
  const second = [{ ...row(1, "likely", 8), input: "reference 2" }, { ...row(2, "unchecked", null), input: "reference 4" }];
  const merged = mergeChecked(first, second);
  assert.deepEqual(merged.map(r => [r.index, r.status]), [[1, "matched"], [2, "likely"], [3, "likely"], [4, "unchecked"]]);
  assert.equal(merged[1].paper!.id, sha(8));
  assert.deepEqual(mergeChecked(first, [{ ...row(1, "likely", 8), input: "something else" }]).map(r => r.status), first.map(r => r.status), "a result for a different reference is not laid over");
});
