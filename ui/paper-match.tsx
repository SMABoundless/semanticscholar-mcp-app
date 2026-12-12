import { render } from "preact";
import type { PaperDetailOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { PaperDetail } from "./shared/components/PaperDetail";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<PaperDetailOutput> toolName="paper_match">{(data, ctx) => <PaperDetail paper={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
