import { render } from "preact";
import type { DatasetUpdatesOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { UpdatesPanel } from "./shared/components/DatasetPanels";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<DatasetUpdatesOutput> toolName="dataset_updates">
    {(data, ctx) => <UpdatesPanel data={data} ctx={ctx} onRefresh={ctx.navigate ? () => ctx.navigate!({}) : undefined} busy={ctx.busy} />}
  </AppShell>,
  document.getElementById("app")!
);
