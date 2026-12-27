# Semantic Scholar MCP App

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25474347.svg)](https://doi.org/10.5281/zenodo.25474347)

An MCP server for [Semantic Scholar](https://www.semanticscholar.org/), the Allen Institute for AI's index of more than 200 million scholarly papers, with interactive views for hosts that support [MCP Apps](https://modelcontextprotocol.io).

Ask your assistant to search for papers, read one, see who cites it and what for, search inside the text of papers, get recommendations from papers you like and dislike, look up authors, or export results to Zotero or LaTeX. In hosts that render MCP Apps, such as Claude Desktop and claude.ai, each answer also appears as a view with result cards, filters, paging and export buttons. In hosts that don't, such as Claude Code, the same tools work as ordinary text tools.

This is an unofficial app. It is not affiliated with or endorsed by Semantic Scholar or the Allen Institute for AI. Ai2 publishes its own MCP server, the [Asta Scientific Corpus Tool](https://allenai.org/asta/resources/mcp), which covers search, citations and passages without views.

## What Semantic Scholar offers that other indexes do not

- **What a citation is for.** For each citing paper: the passages in which the citation occurs, whether each uses the cited paper as background, for its method or to compare results, and whether the cited paper was influential for the citing one.
- **Search inside papers.** Passages from the titles, abstracts and body text of papers, not only their records.
- **Recommendations.** Papers like one paper, or steered by a list of papers to resemble and a list to avoid.
- **A one-sentence summary** (TLDR) of most papers, written by Semantic Scholar's model.

- **An embedding of each paper** (SPECTER2), which places papers on like subjects near each other. The app uses it to divide a set of papers into groups of similar ones.

- **The whole corpus as files.** Semantic Scholar publishes its papers, abstracts, citations, authors, summaries, embeddings and open-access full text as datasets for download. The app lists them and hands over the download links; it downloads nothing itself.

- **Snowballing.** From a few papers you already know are relevant, the app gathers the papers they cite and the papers that cite them, and ranks those by how many of your papers each is linked to. Each link says what the citation is for and whether it is influential.

It also checks reference lists: give it a bibliography in any citation style and it says which references exist, which differ from the paper they point to, and which it cannot find.

## Tools

| Tool | What it does |
|---|---|
| `paper_search` | Relevance search in plain words, with filters; the first 1,000 results can be reached |
| `paper_search_bulk` | Boolean search (`+`, `|`, `-`, quoted phrases, `*`) with sorting by citations or date; up to 10 million results, 1,000 at a time |
| `paper_match` | The one paper whose title best matches a title |
| `paper_autocomplete` | Suggestions from the start of a title |
| `paper_get` | One paper in full: TLDR, abstract, identifiers, fields of study, open-access copy, Semantic Scholar's BibTeX |
| `paper_batch` | Up to 500 papers by ID in one request |
| `paper_citations` | Papers that cite a paper, with intents, influence and citing passages |
| `paper_references` | Papers a paper cites, with the same |
| `paper_authors` | The author profiles of a paper's authors |
| `author_search` | Author profiles by name |
| `author_get` | One author profile: h-index, paper and citation counts, affiliations, ORCID |
| `author_batch` | Up to 1,000 author profiles by ID |
| `author_papers` | An author's papers |
| `recommendations_for_paper` | Papers similar to one paper |
| `recommendations_from_lists` | Papers like a list of examples and unlike a second list |
| `snippet_search` | Passages from inside papers that answer a question |
| `check_references` | Check up to 50 references (identifiers or citations in any style) against Semantic Scholar |
| `cluster_papers` | Divide up to 500 papers (a search, a list of IDs, the papers citing a paper, or the last results) into groups of similar papers, from Semantic Scholar's SPECTER2 embeddings |
| `snowball_papers` | From up to 50 seed papers, the papers they cite and the papers that cite them, ranked by how many seeds each is linked to |
| `export_papers` | RIS, BibTeX or CSV of the last results, or of papers named by ID |
| `dataset_list` | The datasets Semantic Scholar publishes for download, and its releases |
| `dataset_files` | One dataset's documentation, its files with their sizes, and the links to download them |
| `dataset_updates` | The changes to a dataset between two releases, for bringing a downloaded copy up to date |

All tools are read-only.

A paper can be named by its Semantic Scholar ID, or by `DOI:`, `ARXIV:`, `PMID:`, `PMCID:`, `ACL:`, `MAG:`, `CorpusId:` or `URL:` followed by the identifier. A bare DOI, a `doi.org`, arXiv or PubMed address, and a Semantic Scholar page address are recognised too.

Search filters: `year` (`2019`, `2016-2020`, `2010-`, `-2015`), `publication_date` (`2020-06:2021`), `venue`, `fields_of_study`, `publication_types`, `open_access_pdf` and `min_citation_count`. Lists are comma-separated.

Things to know:

- **Semantic Scholar gives no total for citations**, so a view shows the paper's own citation count and how many have been fetched. The intent and influence filters apply to what has been fetched; fetch up to 1,000 at once to filter well. The newest citing papers often have no citing text yet.
- **TLDRs come with relevance search, single papers and batches** only. Semantic Scholar does not supply them with bulk search, citations, an author's papers or recommendations.
- **Author profiles are built automatically.** One person's papers can be split across several profiles, and the counts cover a profile, not a person.
- **Passage search covers papers whose text Semantic Scholar holds**, which is mostly open-access papers.

## The views

| View | Shown for | What you can do in it |
|---|---|---|
| Papers | the two searches, `paper_batch`, `author_papers` | Page, switch the open-access filter, re-sort a bulk search, open abstracts, press a paper's Citations or Influential count to open its citing papers under it, tick papers across pages and export them, follow links to the open PDF, full text through your library and the DOI |
| Paper | `paper_get`, `paper_match` | Read the TLDR and abstract, copy identifiers and BibTeX, export, and press the Citations, Influential citations, References or Similar papers count under the title to open that list in place |
| Citations | `paper_citations`, `paper_references` | See how many citations serve each purpose, show only one purpose or only influential ones, read the citing passages, fetch up to 1,000, open a citing paper's own citations, export |
| Passages | `snippet_search` | Read passages grouped by paper with the query's words marked, export the papers |
| Recommendations | the two recommendation tools | Mark papers "More like this" or "Less like this", then ask again with the lists built up |
| Authors | the author tools, `paper_authors` | Compare profiles, open a profile's papers, copy IDs |
| Titles | `paper_autocomplete` | Open a suggestion |
| References check | `check_references` | See which references were found, which need a look and why, and which were not found; check the ones not reached; export the papers found; copy the ones not found |
| Groups | `cluster_papers` | See the papers on a map and as groups, each with the words that set its titles apart; pick out a group on the map; open a group as cards in order of typical, most cited or newest; ask for more or fewer groups; tick a group and export it |
| Snowball | `snowball_papers` | See the seeds and what was read for each; narrow to papers linked to at least two, three or more seeds; take only what the seeds cite or only what cites them; count influential links only; tick the papers that belong and add them to the seeds for another round; export |
| Export | `export_papers` | Download the file or copy its text |
| Datasets | `dataset_list` | Read what each dataset holds and its documentation, pick a release, open a dataset's files under it, or the changes since an earlier release |
| Dataset files | `dataset_files` | See each file's size and how long the links work; save a script that downloads every file, save or copy the list of links, or download one file |
| Dataset updates | `dataset_updates` | See the steps in the order to apply them, each with its files to add or replace and its files to remove; save the script or the links |

Views arrive folded to one labelled line, so a conversation with many results stays readable; press a line to open it. Nothing is fetched in the background: a view asks Semantic Scholar for more only when you press something. A count with a small arrow beside it is a button. Pressing an Influential count fetches up to 1,000 of the newest citing papers and shows the influential ones among them, because Semantic Scholar cannot be asked for influential citations alone. The views carry no Semantic Scholar or Ai2 logo, and say "Unofficial app" in their header.

## Requirements

- Node.js 22 or later
- A Semantic Scholar API key is optional but recommended. Without one, every user of the API shares one allowance and requests are often refused. [Keys are free](https://www.semanticscholar.org/product/api#api-key-form).

## Install

```bash
git clone https://github.com/SMABoundless/semanticscholar-mcp-app.git
cd semanticscholar-mcp-app
npm install
npm run build
```

## Use with Claude Desktop

Add this to `claude_desktop_config.json` (on macOS: `~/Library/Application Support/Claude/`), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "semantic-scholar": {
      "command": "node",
      "args": ["/absolute/path/to/semanticscholar-mcp-app/dist/server/index.js"],
      "env": {
        "SEMANTICSCHOLAR_API_KEY": "your-key"
      }
    }
  }
}
```

If another Semantic Scholar server is also configured, remove it or give this one a different name: several of the tool names are the same.

## Use with Claude Code

```bash
claude mcp add semantic-scholar -e SEMANTICSCHOLAR_API_KEY=your-key -- node /absolute/path/to/semanticscholar-mcp-app/dist/server/index.js
```

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `SEMANTICSCHOLAR_API_KEY` | Your Semantic Scholar API key (`S2_API_KEY` is read too) | none |
| `VIEWS_START` | Whether views arrive `folded` or `open` | `folded` |
| `FULL_TEXT_LINKS` | Where "Full text" links go: `libkey`, `resolver` or `off` | `libkey`, or `resolver` when `LINK_RESOLVER_URL` is set |
| `LIBKEY_LIBRARY_ID` | Your library's LibKey number, to skip LibKey's "choose your library" step | none |
| `LINK_RESOLVER_URL` | Your library's link resolver or proxy; see [Full-text links](#full-text-links) | none |
| `FULL_TEXT_LINK_NAME` | What the link's destination is called, e.g. `Example University Library` | `LibKey`, or `library link resolver` |
| `TRANSPORT` | `stdio`, or `http` | `stdio` |
| `PORT` | Port for the HTTP transport | `3000` |
| `HOST` | Address the HTTP transport listens on | `127.0.0.1` |
| `MCP_AUTH_TOKEN` | Secret for the HTTP transport, presented as `Authorization: Bearer <secret>` or `/mcp?key=<secret>` | none |

The server sends requests to Semantic Scholar one at a time, about one a second, which is what a key allows. A request refused for going too fast, or met by a server error, is tried again up to three times.

The HTTP transport (`POST /mcp`, `GET /health`) listens on `127.0.0.1` unless `HOST` says otherwise, sends no CORS headers, and refuses to start on an address other computers can reach unless `MCP_AUTH_TOKEN` is set. Everyone who uses one HTTP server shares its API key and its allowance. "Export the most recent results" then means the most recent results anyone was shown; exports that name their papers, which is what the views do, are unaffected.

### Full-text links

Where Semantic Scholar knows an open-access PDF, a paper links to it. A paper also gets a "Full text" link that sends the reader to a copy through a library: with LibKey, when the paper has a DOI; with a link resolver, for any paper, since a resolver can find one by its title. Four settings, all optional, decide where it goes.

| You want | Set | A paper's link becomes |
|---|---|---|
| LibKey, each reader choosing their own library (the default) | nothing | `https://libkey.io/10.18653/v1/N19-1361` |
| LibKey for one library | `LIBKEY_LIBRARY_ID=603` | `https://libkey.io/libraries/603/10.18653/v1/N19-1361` |
| Your library's link resolver | `LINK_RESOLVER_URL=https://resolver.example.edu/openurl` | that address with an OpenURL request for the paper added |
| Your library's proxy, or any other address | `LINK_RESOLVER_URL=https://ezproxy.example.edu/login?url=https://doi.org/{doi}` | the address with the paper's details filled in |
| No library link | `FULL_TEXT_LINKS=off` | none; the open PDF and the DOI remain |

- **LibKey** is a service libraries subscribe to. With no library number, a reader picks their library the first time and LibKey remembers it in their browser. Your library's number is the one after `/libraries/` in the LibKey or BrowZine addresses your library uses.
- **A link resolver** (Alma or Primo, SFX, 360 Link, EBSCO Full Text Finder and others) takes an [OpenURL](https://en.wikipedia.org/wiki/OpenURL). Give its base address with no placeholders, and the app adds what it knows of the paper.
- **A template** is an address with placeholders in braces: `{doi}`, `{doi_url}`, `{pmid}`, `{title}`, `{journal}`, `{year}`, `{author}`, `{volume}`, `{issue}`, `{page}` and `{paper_id}`. A paper that lacks something the template asks for gets no link.

A setting the app cannot use is ignored, and the server says so in its log when it starts. The CSV export carries the library link; RIS and BibTeX carry the DOI and the open PDF.

### Checking references

`check_references` takes up to 50 references. Each can be a DOI, an arXiv ID, a PMID, a PMCID, a Semantic Scholar ID, or a citation in any style (APA, Vancouver, MLA, IEEE and the like).

- **A reference with an identifier** is looked up by it. All identifiers go in one request. If the reference also has a title, the title is compared with the paper the identifier leads to: a DOI that leads to a differently titled paper is a common sign of a mistyped or invented reference.
- **A citation without one** has its title picked out and matched, then checked against its authors and year. This takes one to three requests, about a second each.

| Status | Meaning |
|---|---|
| Found | Located by its identifier, and the title agrees |
| Likely match | Located by title; nearly all of the title, an author and the year agree |
| Possible match | Something similar exists but differs; the notes say how (year, authors, part of the title, or an identifier that leads elsewhere) |
| Not found | Nothing close enough in Semantic Scholar |
| Not checked yet | The call ran out of time (about 40 seconds) before reaching it; the view has a button to check the rest |

"Not found" does not prove a reference is invented. Semantic Scholar lacks some papers, and books, reports and older works are less well covered. Semantic Scholar does not record retractions, so this is not a retraction check; a paper is marked only when a publisher has put "retracted" or "withdrawn" in its title.

The papers found are held for export, so "export those" after a check gives a clean RIS or BibTeX file of the list.

### Grouping papers by similarity

`cluster_papers` divides a set of papers into groups of similar papers, to show what a literature is made of. It groups one of these: the top results of a search (`query`, with the usual filters), the papers named (`paper_ids`), the papers that cite a paper (`citations_of`, the newest first) or that it cites (`references_of`), or, with none of those, the most recent list of papers any tool returned. It takes 200 papers unless told otherwise and 500 at most.

- **Where the likeness comes from.** Semantic Scholar supplies a SPECTER2 embedding for most papers: a vector made from the title and abstract by a model trained on which papers cite which. A paper without one (a few in a hundred) cannot be placed and is listed apart.
- **Where the groups come from.** The app works them out from those vectors by Ward's method. They are not Semantic Scholar's. Nothing is random, so the same papers always give the same groups.
- **How many groups.** Unless `groups` says (2 to 12), the app chooses between 3 and 10, fewer for small sets: the finest division that separates the papers nearly as well as the best one in that range. The view has buttons for more and fewer.
- **What a group is called.** Each group shows the words and phrases that are common in its titles and rare in the others'. They are a hint, not a name; the group's most typical papers, those nearest its middle, say more.
- **The map.** Each paper is a dot. Several hundred dimensions do not fit in two, and the view says what share of the papers' differences the map keeps (often about 15%). It is drawn from the side that sets the groups furthest apart, so close dots are usually alike, but not always. One group at a time is picked out in colour.
- **A paper to compare with.** With `seed_paper_id`, every paper and group carries its likeness to that paper (the cosine of the two vectors), and the map marks where it falls.

Groups shade into each other: a paper near the edge of one could as well sit in the next. Fewer than 8 papers are not divided.

### Snowballing

`snowball_papers` is citation chasing. You name the papers you already know belong (the seeds, up to 50). It reads each seed's reference list (backward) and the papers that cite it (forward), removes repeats and the seeds themselves, and ranks what is left by how many seeds each paper is linked to. A paper tied to several of your seeds probably belongs with them whatever words it uses, which is how this finds papers a keyword search misses.

- **The order.** A paper linked to more seeds comes first. Among papers linked to as many, the one with more influential links comes first, then the more cited. With one seed every paper is linked once, so several seeds are what make the order tell.
- **What each link says.** For every candidate the view shows which seeds cite it and which it cites, and for each of those whether Semantic Scholar judges the citation influential and what it is for (background, methodology, result).
- **Narrowing.** `min_seeds` keeps papers linked to at least that many seeds; `direction` takes only what the seeds cite (`backward`) or only what cites them (`forward`); `intent` and `influential_only` count only links of that kind; `year` keeps a range of publication years. Forward with `intent` set to methodology, for instance, finds papers that used the seeds' methods.
- **Another round.** In the view, tick the candidates that belong and press "Add the ticked to the seeds": the snowballing runs again with them among the seeds, reading only the new ones.
- **Time.** A seed takes two requests or more, about a second each, so about a dozen seeds fit in one call. With more, the reply says how many are waiting and the view has a "Carry on" button; nothing already read is read again. What was read is held for an hour, so changing a filter costs one request.

Three limits to know about:

- **Some publishers withhold reference lists from Semantic Scholar.** For such a seed the backward step finds nothing (papers in ACM proceedings, The BMJ and the Cochrane Database were examples in December 2026). The reply and the view name those seeds, so you can check their reference lists by hand or in another index.
- **Citing papers are read newest first, 1,000 for each seed** unless `citations_per_seed` asks for more (up to 5,000). A seed cited more often than that contributes only its newest citing papers, and the reply says so.
- **One step only.** The seeds' own references and citing papers are read, not theirs in turn; adding candidates to the seeds is how to go further. A reference Semantic Scholar could not match to a paper is counted and left out.

### Exporting

`export_papers` writes RIS (Zotero, EndNote, Mendeley, Covidence, Rayyan), BibTeX or CSV. With no IDs it exports the most recent results, which after a bulk search is the whole batch of up to 1,000, not only the page shown. With IDs it exports those papers, up to 500. A paper that appears twice, by ID or by DOI, is written once. In a view, tick papers on as many pages as you like and press a format.

- **After a failed call there is nothing to export.** A search that fails (Semantic Scholar refuses it, or the paper or author is unknown) clears the most recent results, so "export those" cannot hand over an earlier search's papers as this one's. A search that finds nothing leaves the earlier results in place, and so does a failure of `snowball_papers` or `cluster_papers` when they were reading those results.
- **Author names** arrive from Semantic Scholar as one string and are turned into "Surname, Given" by rule: the last word, plus particles such as "van der" or "De", with "Groth P" read as family name first. A group's name ("The RESPOND Study Group") is kept whole, by the words that mark a group. The rule is wrong for some names, for example a family name of two words with nothing joining them ("Federico García Lorca"), and a group with no such word in its name.
- **Journal names and abstracts are cleaned** of what some publishers leave in them: `&amp;` becomes `&`, and markup such as `<italic>` is taken out.

### Datasets

Semantic Scholar publishes its whole corpus as datasets: `papers`, `abstracts`, `authors`, `citations`, `paper-ids`, `publication-venues`, `tldrs`, `s2orc` (the full text of open-access papers) and the SPECTER embeddings. Each is a set of gzip-compressed files with one JSON record to a line, from 16 MB (`publication-venues`) to several hundred gigabytes. A new release appears about once a week. They are for running your own analysis over everything; to look papers up, the search tools are the way.

- `dataset_list` needs no API key. `dataset_files` and `dataset_updates` do: Semantic Scholar gives download links only to key holders.
- **The server downloads nothing.** It asks for the links, and reads each file's size by asking the link for its first byte. The files come down only when you press a link or run the script.
- **The links are signed and last about a week.** Anyone holding one can download that file until then, so they are kept out of the text the model reads unless `include_links` is set; the view has them. A view opened after its links have stopped working says so and offers to fetch new ones.
- **The download script** is a POSIX shell script that fetches the files one after another with `curl` into a folder named for the dataset and release. Run again, it skips the files already there and picks up a broken download where it stopped. On Windows, run it in WSL or Git Bash, or give the list of links to a download manager.
- **Updates** come as one step for each release between the two. In each step, first add the records in the update files, putting each in place of any record with the same key; then remove the records named in the delete files. Semantic Scholar keeps updates only from fairly recent releases; for an older copy, download the dataset afresh.
- Sizes are read for the first 240 files of a reply, within 8 seconds; a long run of updates lists the rest without a size.

### Long lists

A tool's reply has two halves: text for the model to read, and data for the view. The view always gets every entry. The text is kept to a length a model can read, about 50,000 characters at most: the first entries are written out in full, the next in one line each (title, year, first author, citation count, ID), and the rest are counted, with a note at the top saying which is which and how to read more. An ordinary page comes whole; this applies when hundreds are asked for at once, as with 400 citations and their citing passages, 1,000 bulk results, or 500 recommendations. Counts given above a list, such as how many citations fall under each intent, always cover every entry fetched.

### What the server keeps

Nothing is written to disk. While it runs, the server holds in memory the last list of results (for "export those"), up to 2,000 papers it has shown (so papers ticked on several pages can be exported without asking again) and up to 3,000 embeddings (so the same papers can be grouped again without asking). For snowballing it holds, for an hour, which papers each seed cites and is cited by (IDs, years and citation counts only), so a snowballing can be carried on or narrowed without reading the seeds again. The dates of the dataset releases are kept for an hour. Download links are not kept. All are gone when the server stops.

### Other services contacted

`api.semanticscholar.org`, and for `dataset_files` and `dataset_updates` the host the download links point to (at present `ai2-s2ag.s3.amazonaws.com`), which is asked for the first byte of each file so that its size can be shown. Your API key is sent only to `api.semanticscholar.org`. The views load nothing from the network: fonts are built in. Links you press open in your browser.

## Development

```bash
npm test                # offline: unit tests, and end-to-end tests with Semantic Scholar replaced by canned replies
npm run typecheck:test  # type-checks the tests and scripts, which neither npm test nor the build does
npm run build           # type-checks the views against the server's output types, then builds everything
npm run test:live       # every tool against the real API; needs the network and a key, makes about 90 requests
npm run preview         # writes dist/preview/*.html: each view with made-up data, to open in a browser
```

`npm run preview -- --with cluster-papers=/path/to/result.json` adds a page that shows a view with the structured data saved from a real call.

`test/contrast.test.ts` checks every text and background colour pairing in both themes against WCAG AA, and the dots of the map against the 3:1 that marks need.

The preview pages check layout and colour only. Links, the clipboard, downloads and tool calls from a view go through the host, so test those in Claude Desktop.

### Layout

- `server/instructions.ts` is the short guide every client reads on connecting; a new tool must be named in it, and a test fails if it is not. `server/tools/` holds the tools; `server/services/` the Semantic Scholar client, the record shaping, the paper store, and the RIS, BibTeX and CSV writers; `server/output-types.ts` the structured data each tool returns.
- `ui/` holds one page per tool and `ui/shared/` the components and styles. Each view is built into a single self-contained HTML file with fonts inlined, because views run in a sandboxed frame with no network.
- The look is a house style shared with sibling apps. An app sets only `--app-accent` and `--app-accent-soft` at the top of `ui/shared/styles/base.css`; this one uses ochre.

### Quirks of Semantic Scholar's API that the server handles

- `tldr` is refused as a field on bulk search, citations, references, an author's papers and recommendations.
- Citation and reference lists carry no total.
- A request for several records answers `null` for an unknown ID among known ones, but refuses the whole request when every ID is unknown.
- Passage search accepts only `snippet.*` fields; its papers are identified by corpus ID.
- Title match answers "not found" (HTTP 404) when no title is close enough, and for a title with a typing error or a whole citation; search finds nothing for a whole citation either.
- A PubMed Central ID is taken as its number, without "PMC".
- The plain `embedding` field gives the older SPECTER vector; SPECTER2 is `embedding.specter_v2`. Embeddings come with relevance search, single papers and batches, and are refused on bulk search, citations and recommendations. Each is about 15 kB, so they are asked for 250 papers at a time.
- A reference Semantic Scholar could not match to a paper has a title and no ID.
- When a publisher does not let Semantic Scholar give out a paper's references, the reference list comes back empty with a notice in `citingPaperInfo.openAccessPdf.disclaimer` that the references were "elided by the publisher". `paper_references` and `snowball_papers` read that notice and say so, where they would otherwise report that the paper has no references.
- A citation or reference list can be read only as far as 10,000: `offset + limit` must stay below that.
- The Datasets API answers "latest" in place of a release date, but its reply for a dataset's files does not say which release that was, so the server turns "latest" into a date first. A date that is not a release is refused; the server answers with the releases on either side. Download links cannot be asked for their size with HEAD (they are signed for GET only), so the first byte is asked for.
- The citing passages of one citation are often the same passage at growing lengths; the longest is kept.

## Citing

To cite the app, use the DOI [10.5281/zenodo.25474347](https://doi.org/10.5281/zenodo.25474347), which always resolves to the latest release; each release on [Zenodo](https://doi.org/10.5281/zenodo.25474347) also has a DOI of its own. GitHub's "Cite this repository" button gives the same record from [CITATION.cff](CITATION.cff).

## License

MIT. The bundled fonts (Fraunces, Inter, JetBrains Mono) are under the SIL Open Font License; see `ui/shared/fonts/`.
