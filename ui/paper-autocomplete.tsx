import { render } from "preact";
import type { AutocompleteOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { CopyButton } from "./shared/components/CopyButton";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<AutocompleteOutput> toolName="paper_autocomplete">
    {(data) =>
      data.matches.length === 0 ? (
        <div class="empty-state">
          <p>No titles begin “{data.query}”.</p>
        </div>
      ) : (
        <div class="results-container">
          <header class="results-header">
            <h2>Titles beginning “{data.query}”</h2>
            <p class="results-subtitle">{data.matches.length} suggestion{data.matches.length === 1 ? "" : "s"}</p>
          </header>
          <ol class="results-list numbered-list">
            {data.matches.map((m) => (
              <li class="numbered-item" key={m.id}>
                <div class="card">
                  <div class="card-title">
                    <a href={m.url} target="_blank" rel="noopener noreferrer">{m.title}</a>
                  </div>
                  <div class="card-meta id-row">
                    <span>{m.authors_year && <>{m.authors_year} · </>}<code>{m.id}</code></span>
                    <CopyButton text={m.id} label="ID" />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )
    }
  </AppShell>,
  document.getElementById("app")!
);
