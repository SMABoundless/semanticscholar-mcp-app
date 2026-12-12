import { render } from "preact";
import type { DatasetFilesOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { FilesPanel } from "./shared/components/DatasetPanels";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<DatasetFilesOutput> toolName="dataset_files">
    {(data, ctx) => <FilesPanel data={data} ctx={ctx} onRefresh={ctx.navigate ? () => ctx.navigate!({}) : undefined} busy={ctx.busy} />}
  </AppShell>,
  document.getElementById("app")!
);
