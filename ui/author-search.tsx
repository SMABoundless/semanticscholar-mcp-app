import { render } from "preact";
import type { AuthorSearchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { AuthorCard, ProfileNote } from "./shared/components/AuthorCard";
import { Pager } from "./shared/components/Pager";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<AuthorSearchOutput> toolName="author_search">
    {(data, ctx) =>
      data.authors.length === 0 ? (
        <div class="empty-state">
          <p>No author profiles found for “{data.query}”.</p>
        </div>
      ) : (
        <div class="results-container">
          <header class="results-header">
            <h2>{formatNumber(data.page.total ?? data.authors.length)} author profiles</h2>
            <p class="results-subtitle">Named “{data.query}”</p>
          </header>
          <div class="card-grid">
            {data.authors.map((a) => <AuthorCard author={a} key={a.id} />)}
          </div>
          <Pager page={data.page} onNavigate={ctx.navigate} busy={ctx.busy} />
          <ProfileNote />
        </div>
      )
    }
  </AppShell>,
  document.getElementById("app")!
);
