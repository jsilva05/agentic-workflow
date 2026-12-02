import { resolve } from "node:path";
import { ProjectStore } from "../store.js";
import { createDashboardServer } from "./dashboard-server.js";

export interface DashboardFlags {
  project: string;
  port: string;
}

/** Start the dashboard and keep it running until Ctrl-C. */
export async function runDashboard(flags: DashboardFlags) {
  const store = new ProjectStore(resolve(flags.project));
  store.loadConfig(); // fail early outside a project
  const port = Number(flags.port);
  const server = createDashboardServer(store);
  await new Promise<void>((ok, fail) => {
    server.once("error", (e: NodeJS.ErrnoException) =>
      fail(e.code === "EADDRINUSE" ? new Error(`Port ${port} is in use. Pick another with --port.`) : e),
    );
    server.listen(port, "127.0.0.1", ok);
  });
  console.log(`Dashboard for ${store.root}\n  http://localhost:${port}\nIt updates while asks run. Ctrl-C to stop.`);
}
