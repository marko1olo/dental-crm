import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { loadCloudRelayServerConfigFromEnv } from "../src/server.js";
import { inspectDeploySplitBrainContract } from "./deploySplitBrainContractScanner.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..", "..", "..");

describe("ROT-024 — cloud-relay deploy split-brain & Dockerfile contract", () => {
	it("forbids legacy deploy/services/cloud-relay across all production compose manifests", async () => {
		const report = await inspectDeploySplitBrainContract(repoRoot);
		assert.deepEqual(
			report.legacyReferences,
			[],
			`Production compose manifests must not reference legacy deploy/services/cloud-relay: ${report.legacyReferences.join(", ")}`,
		);
	});

	it("builds canonical apps/cloud-relay/Dockerfile with 0.0.0.0:4000 and matching Caddy upstream", async () => {
		const report = await inspectDeploySplitBrainContract(repoRoot);

		assert.match(report.cloudComposeBlock, /context:\s*\.\./, "deploy/docker-compose.prod.yml must use repo root context");
		assert.match(report.cloudComposeBlock, /dockerfile:\s*apps\/cloud-relay\/Dockerfile/);
		assert.match(report.cloudComposeBlock, /CLOUD_RELAY_HOST=0\.0\.0\.0/);
		assert.match(report.cloudComposeBlock, /CLOUD_RELAY_PORT=4000/);
		assert.match(report.cloudComposeBlock, /127\.0\.0\.1:4000\/health/);

		assert.match(report.rfControlComposeBlock, /context:\s*\.\.\/\.\./, "rf-prod control-plane compose must use repo root context");
		assert.match(report.rfControlComposeBlock, /dockerfile:\s*apps\/cloud-relay\/Dockerfile/);
		assert.match(report.rfControlComposeBlock, /CLOUD_RELAY_HOST=0\.0\.0\.0/);
		assert.match(report.rfControlComposeBlock, /CLOUD_RELAY_PORT=4000/);
		assert.match(report.rfControlComposeBlock, /127\.0\.0\.1:4000\/health/);

		assert.match(
			report.rfCaddyfile,
			/\{\$RELAY_UPSTREAM:cloud-relay:4000\}/,
			"rf-prod Caddyfile default RELAY_UPSTREAM port must stay aligned with CLOUD_RELAY_PORT=4000",
		);

		assert.match(report.relayDockerfile, /npm run build -w @dental\/control-plane/);
		assert.match(report.relayDockerfile, /npm run build -w @dental\/cloud-relay/);
		assert.match(report.relayDockerfile, /COPY --from=build \/repo\/apps\/control-plane\/package\.json/);
		assert.match(report.relayDockerfile, /COPY --from=build \/repo\/apps\/control-plane\/dist/);
		assert.match(report.relayDockerfile, /COPY --from=build \/repo\/apps\/control-plane\/drizzle/);
		assert.match(report.relayDockerfile, /COPY --from=build \/repo\/apps\/cloud-relay\/package\.json/);
		assert.match(report.relayDockerfile, /COPY --from=build \/repo\/apps\/cloud-relay\/dist/);
		assert.match(report.relayDockerfile, /ENV CLOUD_RELAY_HOST=0\.0\.0\.0/);
		assert.match(report.relayDockerfile, /USER node/);
		assert.match(report.relayDockerfile, /HEALTHCHECK/);
		assert.match(report.relayDockerfile, /CMD \["node", "apps\/cloud-relay\/dist\/main\.js"\]/);
	});

	it("loads container host/port env variables cleanly via loadCloudRelayServerConfigFromEnv", () => {
		const prevHost = process.env.CLOUD_RELAY_HOST;
		const prevPort = process.env.CLOUD_RELAY_PORT;
		const prevToken = process.env.CLOUD_RELAY_TOKEN;
		try {
			delete process.env.CLOUD_RELAY_HOST;
			delete process.env.CLOUD_RELAY_PORT;
			delete process.env.CLOUD_RELAY_TOKEN;
			const defaults = loadCloudRelayServerConfigFromEnv();
			assert.equal(defaults.host, "127.0.0.1");
			assert.equal(defaults.port, 4050);

			process.env.CLOUD_RELAY_HOST = "0.0.0.0";
			process.env.CLOUD_RELAY_PORT = "4000";
			process.env.CLOUD_RELAY_TOKEN = "prod-relay-secret-token";
			const prod = loadCloudRelayServerConfigFromEnv();
			assert.equal(prod.host, "0.0.0.0");
			assert.equal(prod.port, 4000);
			assert.equal(prod.authToken, "prod-relay-secret-token");
		} finally {
			if (prevHost === undefined) delete process.env.CLOUD_RELAY_HOST;
			else process.env.CLOUD_RELAY_HOST = prevHost;
			if (prevPort === undefined) delete process.env.CLOUD_RELAY_PORT;
			else process.env.CLOUD_RELAY_PORT = prevPort;
			if (prevToken === undefined) delete process.env.CLOUD_RELAY_TOKEN;
			else process.env.CLOUD_RELAY_TOKEN = prevToken;
		}
	});
});
