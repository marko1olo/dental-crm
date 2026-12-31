import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { CloudRelayServer, createCloudRelayServer } from "../src/index.js";

describe("Batch442 Audit21 — Cloud Relay /health?clinicId= and control-plane GET rate-limit", () => {
	let server: CloudRelayServer | null = null;

	afterEach(async () => {
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("keeps bare GET /health unthrottled while rate-limiting GET /health?clinicId= and returning clinicConnected", async () => {
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			controlPlaneRateLimitPerMinute: 3,
			authToken: "b442-relay-secret-token",
			silentLogs: true,
		});
		const addr = await server.start();
		const base = `http://${addr.host}:${addr.port}`;

		// Bare Docker healthcheck stays 200 even after many calls
		for (let i = 0; i < 6; i += 1) {
			const res = await fetch(`${base}/health`);
			assert.equal(res.status, 200);
			const json = (await res.json()) as Record<string, unknown>;
			assert.equal(json.ok, true);
			assert.equal("clinicConnected" in json, false);
		}

		// ?clinicId= works for booking-server/relayClient.js up to limit, then returns 429
		const clinicId = "clinic-b442-probe";
		for (let i = 0; i < 3; i += 1) {
			const res = await fetch(`${base}/health?clinicId=${encodeURIComponent(clinicId)}`);
			assert.equal(res.status, 200);
			const json = (await res.json()) as Record<string, unknown>;
			assert.equal(json.ok, true);
			assert.equal(json.clinicId, clinicId);
			assert.equal(json.clinicConnected, false);
		}
		const limitedRes = await fetch(`${base}/health?clinicId=${encodeURIComponent(clinicId)}`);
		assert.equal(limitedRes.status, 429);
		assert.equal(limitedRes.headers.get("retry-after"), "60");
		const limitedJson = (await limitedRes.json()) as Record<string, unknown>;
		assert.equal(limitedJson.error, "RATE_LIMIT_EXCEEDED");
	});

	it("rate-limits GET /api/control-plane/checkout/:id and GET /api/control-plane/partner/:code", async () => {
		server = createCloudRelayServer({
			controlPlaneEnabled: true,
			controlPlaneAllowInMemory: true,
			controlPlaneRateLimitPerMinute: 2,
			authToken: "b442-relay-secret-token",
			silentLogs: true,
		});
		const addr = await server.start();
		const base = `http://${addr.host}:${addr.port}`;

		const firstCheckout = await fetch(`${base}/api/control-plane/checkout/ord-missing-1`);
		assert.notEqual(firstCheckout.status, 429);
		const secondPartner = await fetch(`${base}/api/control-plane/partner/PARTNER-MISS`);
		assert.notEqual(secondPartner.status, 429);

		const thirdCheckout = await fetch(`${base}/api/control-plane/checkout/ord-missing-1`);
		assert.equal(thirdCheckout.status, 429);
		assert.equal(thirdCheckout.headers.get("retry-after"), "60");

		const fourthPartner = await fetch(`${base}/api/control-plane/partner/PARTNER-MISS`);
		assert.equal(fourthPartner.status, 429);
		assert.equal(fourthPartner.headers.get("retry-after"), "60");
	});
});
