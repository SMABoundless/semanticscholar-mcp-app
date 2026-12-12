import { render } from "preact";
import type { PaperAuthorsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { AuthorCard, ProfileNote } from "./shared/components/AuthorCard";
import { Pager } from "./shared/components/Pager";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<PaperAuthorsOutput> toolName="paper_authors">
    {(data, ctx) =>
      data.authors.length === 0 ? (
        <div class="empty-state">
          <p>Semantic Scholar lists no authors for this paper.</p>
        </div>
      ) : (
        <div class="results-container">
          <header class="results-header">
            <h2>Authors of {data.paper.title ? `“${data.paper.title}”` : "the paper"}</h2>
            <p class="results-subtitle">In the order the paper lists them · each author's figures cover their whole profile</p>
          </header>
          <ol class="results-list numbered-list" start={data.page.offset + 1}>
            {data.authors.map((a, i) => (
              <li class="numbered-item" key={a.id || i}><AuthorCard author={a} /></li>
            ))}
          </ol>
          <Pager page={data.page} onNavigate={ctx.navigate} busy={ctx.busy} />
          <ProfileNote />
        </div>
      )
    }
  </AppShell>,
  document.getElementById("app")!
);
