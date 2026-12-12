import { render } from "preact";
import type { CitationsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { CitationList } from "./shared/components/CitationList";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<CitationsOutput> toolName="paper_references">
    {(data, ctx) => <CitationList data={data} ctx={ctx} onNavigate={ctx.navigate} busy={ctx.busy} />}
  </AppShell>,
  document.getElementById("app")!
);
