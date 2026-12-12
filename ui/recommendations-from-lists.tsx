import { render } from "preact";
import type { RecommendationsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { Workbench } from "./shared/components/Workbench";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<RecommendationsOutput> toolName="recommendations_from_lists">
    {(data, ctx) => <Workbench data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
