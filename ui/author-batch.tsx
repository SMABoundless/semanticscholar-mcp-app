import { render } from "preact";
import type { AuthorBatchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { AuthorCard, ProfileNote } from "./shared/components/AuthorCard";
import { formatNumber } from "./shared/utils/format";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<AuthorBatchOutput> toolName="author_batch">
    {(data) => (
      <div class="results-container">
        <header class="results-header">
          <h2>{formatNumber(data.authors.length)} author profiles</h2>
          <p class="results-subtitle">Looked up by ID, in the order asked</p>
        </header>
        {data.not_found.length > 0 && (
          <div class="notice" role="status">Semantic Scholar does not know: <code>{data.not_found.join(", ")}</code></div>
        )}
        {data.authors.length === 0 ? (
          <div class="empty-state"><p>None of the IDs is known to Semantic Scholar.</p></div>
        ) : (
          <div class="card-grid">
            {data.authors.map((a) => <AuthorCard author={a} key={a.id} />)}
          </div>
        )}
        <ProfileNote />
      </div>
    )}
  </AppShell>,
  document.getElementById("app")!
);
