import { createRelayLogger, serializeRelayError } from "./logger.js";
import { createCloudRelayServer, loadCloudRelayServerConfigFromEnv } from "./server.js";

const logger = createRelayLogger();
const server = createCloudRelayServer(loadCloudRelayServerConfigFromEnv());

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;
	logger.info({ signal }, "Cloud relay received signal, shutting down");
	await server.stop();
	process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

try {
	await server.start();
} catch (err) {
	logger.error({ err: serializeRelayError(err) }, "Cloud relay failed to start");
	process.exit(1);
}
