import { render } from "preact";
import type { RecommendationsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { Workbench } from "./shared/components/Workbench";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<RecommendationsOutput> toolName="recommendations_for_paper">
    {(data, ctx) => <Workbench data={data} ctx={ctx} onNavigate={ctx.navigate} />}
  </AppShell>,
  document.getElementById("app")!
);
