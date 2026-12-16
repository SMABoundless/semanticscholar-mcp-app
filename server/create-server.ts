import { McpServer } from "@modelcontextprotocol/server";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { INSTRUCTIONS } from "./instructions.js";
import { registerPaperTools } from "./tools/papers.js";
import { registerCitationTools } from "./tools/citations.js";
import { registerAuthorTools } from "./tools/authors.js";
import { registerRecommendationTools } from "./tools/recommendations.js";
import { registerSnippetTools } from "./tools/snippets.js";
import { registerExportTools } from "./tools/export.js";
import { registerReferenceTools } from "./tools/references.js";
import { registerClusterTools } from "./tools/clusters.js";
import { registerSnowballTools } from "./tools/snowball.js";
import { registerDatasetTools } from "./tools/datasets.js";
import { registerAllUiResources } from "./resources/ui-resources.js";

/** Builds a server with every tool and view registered. Used by both transports and by the tests. */
export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerPaperTools(server);
  registerCitationTools(server);
  registerAuthorTools(server);
  registerRecommendationTools(server);
  registerSnippetTools(server);
  registerReferenceTools(server);
  registerClusterTools(server);
  registerSnowballTools(server);
  registerExportTools(server);
  registerDatasetTools(server);
  registerAllUiResources(server);
  return server;
}
