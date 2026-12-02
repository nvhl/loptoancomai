import cluster from "node:cluster";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function resolveStandaloneServerPath() {
  if (process.env.STANDALONE_SERVER_PATH) {
    return path.resolve(process.env.STANDALONE_SERVER_PATH);
  }
  const localServer = path.resolve(process.cwd(), "server.js");
  if (existsSync(localServer)) {
    return localServer;
  }
  return path.resolve(process.cwd(), ".next/standalone/server.js");
}

const requestedWorkers = Number.parseInt(process.env.WEB_WORKERS ?? "", 10);
const cpuCount = Math.max(1, os.cpus().length);
const workerCount =
  Number.isFinite(requestedWorkers) && requestedWorkers > 0
    ? Math.min(8, requestedWorkers)
    : Math.min(4, cpuCount);

const serverPath = resolveStandaloneServerPath();

if (workerCount <= 1 || !cluster.isPrimary) {
  if (!cluster.isPrimary) {
    // Ensure worker exits immediately if primary dies unexpectedly (including Windows TerminateProcess)
    // while allowing graceful primary-initiated disconnect/SIGTERM drain.
    process.on("disconnect", () => {
      if (!cluster.worker?.exitedAfterDisconnect) {
        process.exit(0);
      }
    });
  }
  require(serverPath);
} else {
  cluster.schedulingPolicy = cluster.SCHED_RR;

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const workers = Object.values(cluster.workers ?? {}).filter(Boolean);
    for (const worker of workers) {
      worker?.kill("SIGTERM");
    }
    setTimeout(() => {
      for (const worker of workers) {
        if (worker && !worker.isDead()) {
          worker.kill("SIGKILL");
        }
      }
      process.exit(0);
    }, 3_000).unref();
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  cluster.on("exit", (_worker, code) => {
    if (!shuttingDown && code !== 0) {
      cluster.fork();
    } else if (
      shuttingDown &&
      Object.values(cluster.workers ?? {}).every((w) => !w || w.isDead())
    ) {
      process.exit(0);
    }
  });

  for (let i = 0; i < workerCount; i += 1) {
    cluster.fork();
  }
}
