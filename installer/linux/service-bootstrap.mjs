/**
 * DENTE Dental CRM — Production Linux Service Bootstrap Engine (08V)
 *
 * Thin Linux platform entrypoint delegating to `installer/shared/service-bootstrap-core.mjs`.
 * Supervised by systemd (`dente-crm.service`).
 *
 * Supports:
 * - Service startup: `node installer/linux/service-bootstrap.mjs`
 * - Env & TLS bootstrap: `node installer/linux/service-bootstrap.mjs --init-env --mode server_host --ram-tier potato`
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildClinicEnvContent,
	createBootstrapLogger,
	ensureClinicEnvFile,
	parseBootstrapCliArgs,
	parseDotEnv,
	redactSecretsInText,
	resolveCrossOsBootstrapConfig,
	resolveRamProfile,
	runCrossOsBootstrap,
	sanitizeConfigForLog,
	validateNodeRole,
	validatePort,
} from "../shared/service-bootstrap-core.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export {
	buildClinicEnvContent,
	ensureClinicEnvFile,
	parseBootstrapCliArgs,
	parseDotEnv,
	redactSecretsInText,
	resolveCrossOsBootstrapConfig,
	resolveRamProfile,
	sanitizeConfigForLog,
	validateNodeRole,
	validatePort,
};

export function startLinuxBootstrap(options = {}) {
	return runCrossOsBootstrap({
		platform: "linux",
		scriptDir: __dirname,
		...options,
	});
}

const isDirectExecution =
	Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
	const logger = createBootstrapLogger("DENTE Linux Bootstrap");
	startLinuxBootstrap().catch((err) => {
		logger.error("Fatal error during Linux service bootstrap:", err);
		process.exit(1);
	});
}
