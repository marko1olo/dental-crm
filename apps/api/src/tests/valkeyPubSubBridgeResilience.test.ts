import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";
import {
	computeValkeyBackoffDelayMs,
	DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS,
	DEFAULT_VALKEY_RECONNECT_DELAY_MS,
	ValkeyPubSubBridge,
} from "../services/valkeyPubSubBridge.js";
import { resolveWsPubSubConfig, WebsocketBrokerInstance } from "../services/websocketBroker.js";

async function reserveClosedEphemeralPort(): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		const srv = net.createServer();
		srv.once("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			if (!addr || typeof addr === "string") {
				srv.close(() => reject(new Error("Failed to resolve ephemeral port")));
				return;
			}
			const port = addr.port;
			srv.close((err) => {
				if (err) reject(err);
				else resolve(port);
			});
		});
	});
}

describe("ValkeyPubSubBridge resilience, single-node mode & backoff", () => {
	it("stays completely idle without TCP attempts when url is omitted or blank", async () => {
		const logs: Array<{ level: "info" | "warn"; message: string }> = [];

		for (const emptyUrl of [undefined, null, "", "   "]) {
			logs.length = 0;
			const bridge = new ValkeyPubSubBridge({
				url: emptyUrl,
				channels: ["dente_realtime_events"],
				onMessage: () => {},
				onLog: (level, message) => logs.push({ level, message }),
			});

			assert.equal(bridge.isConfigured(), false);
			assert.equal(bridge.isConnected(), false);

			await bridge.start();
			await bridge.start();

			assert.equal(bridge.isConnected(), false);
			assert.equal(bridge.publish("dente_realtime_events", "{}"), false);
			assert.equal(
				logs.filter((entry) => entry.level === "info").length,
				1,
				"Unconfigured bridge must emit exactly one startup info log",
			);
			assert.equal(
				logs.filter((entry) => entry.level === "warn").length,
				0,
				"Unconfigured bridge must never emit ECONNREFUSED warnings",
			);
			assert.ok(
				logs[0]?.message.includes("Valkey/Redis не настроен"),
				`Unexpected startup info log: ${logs[0]?.message}`,
			);
			const diag = bridge.getDiagnostics();
			assert.equal(diag.configured, false);
			assert.equal(diag.subReconnectAttempts, 0);
			assert.equal(diag.pubReconnectAttempts, 0);
			await bridge.close();
		}
	});

	it("resolveWsPubSubConfig and WebsocketBrokerInstance stay local_only without TCP attempts when VALKEY_URL, REDIS_URL and DATABASE_URL are unset", async () => {
		const resolved = resolveWsPubSubConfig({});
		assert.equal(resolved.mode, "local_only");
		assert.equal(resolved.transport, "none");
		assert.equal(resolved.connectionString, undefined);

		const broker = new WebsocketBrokerInstance();
		try {
			const status = await broker.startPubSubBridge({});
			assert.equal(status.mode, "local_only");
			assert.equal(status.connected, false);
			assert.equal(broker.getPubSubMode(), "local_only");
		} finally {
			broker.clear();
		}
	});

	it("computeValkeyBackoffDelayMs grows exponentially from 1.5s to 60s cap and respects jitter bounds", () => {
		assert.equal(computeValkeyBackoffDelayMs(0), DEFAULT_VALKEY_RECONNECT_DELAY_MS);
		assert.equal(computeValkeyBackoffDelayMs(1), 3000);
		assert.equal(computeValkeyBackoffDelayMs(2), 6000);
		assert.equal(computeValkeyBackoffDelayMs(3), 12000);
		assert.equal(computeValkeyBackoffDelayMs(4), 24000);
		assert.equal(computeValkeyBackoffDelayMs(5), 48000);
		assert.equal(computeValkeyBackoffDelayMs(6), DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS);
		assert.equal(computeValkeyBackoffDelayMs(15), DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS);

		// Jitter lower/upper bounds with deterministic RNG
		const minJittered = computeValkeyBackoffDelayMs(2, 1500, 60_000, 0.15, () => 0);
		const maxJittered = computeValkeyBackoffDelayMs(2, 1500, 60_000, 0.15, () => 1);
		assert.equal(minJittered, 5100);
		assert.equal(maxJittered, 6900);
	});

	it("rate-limits ECONNREFUSED warnings with exponential backoff and cleans up cleanly on close()", async () => {
		const closedPort = await reserveClosedEphemeralPort();
		const logs: Array<{ level: "info" | "warn"; message: string; meta?: Record<string, unknown> | undefined }> = [];

		const bridge = new ValkeyPubSubBridge({
			url: `redis://127.0.0.1:${closedPort}`,
			channels: ["dente_realtime_events"],
			onMessage: () => {},
			reconnectDelayMs: 25,
			maxReconnectDelayMs: 100,
			errorLogIntervalMs: 60_000,
			jitterRatio: 0,
			onLog: (level, message, meta) => logs.push({ level, message, meta }),
		});

		assert.equal(bridge.isConfigured(), true);
		await bridge.start();
		await new Promise((resolve) => setTimeout(resolve, 260));

		const diagBeforeClose = bridge.getDiagnostics();
		assert.equal(diagBeforeClose.connected, false);
		assert.ok(
			diagBeforeClose.subReconnectAttempts >= 2,
			`Expected >=2 subscriber reconnect attempts with backoff, got ${diagBeforeClose.subReconnectAttempts}`,
		);
		assert.ok(
			diagBeforeClose.pubReconnectAttempts >= 2,
			`Expected >=2 publisher reconnect attempts with backoff, got ${diagBeforeClose.pubReconnectAttempts}`,
		);
		assert.ok(
			diagBeforeClose.suppressedErrors >= 2,
			`Expected repeated ECONNREFUSED errors to be suppressed, got ${diagBeforeClose.suppressedErrors}`,
		);

		const warnLogs = logs.filter((entry) => entry.level === "warn");
		assert.equal(
			warnLogs.length,
			2,
			`Expected at most 1 warn per role (2 total) inside 60s rate-limit window, got ${warnLogs.length}`,
		);

		await bridge.close();
		const warnCountAfterClose = logs.filter((entry) => entry.level === "warn").length;
		const diagImmediatelyAfterClose = bridge.getDiagnostics();
		assert.equal(diagImmediatelyAfterClose.subReconnectAttempts, 0);
		assert.equal(diagImmediatelyAfterClose.pubReconnectAttempts, 0);

		// Wait longer than maxReconnectDelayMs to prove no lingering timers fire after close()
		await new Promise((resolve) => setTimeout(resolve, 140));
		assert.equal(logs.filter((entry) => entry.level === "warn").length, warnCountAfterClose);
		assert.equal(bridge.getDiagnostics().subReconnectAttempts, 0);
	});
});
