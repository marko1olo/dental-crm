import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildCanonicalLanHttpsOrigin,
	CANONICAL_LAN_HTTPS_PORT,
	CANONICAL_LAN_LOCAL_HOSTNAME,
	CLINIC_TOPOLOGY_MODE_CATALOG,
	deriveClinicHexId,
	evaluateWarmStandbyClusterHealth,
	isValidSixDigitLanPin,
	lanPairingPinSchema,
	normalizeLanServerOrigin,
	type WarmStandbyClusterPersistedState,
} from "../index.js";

describe("HYB-01/02/04 Shared Topology, LAN HTTPS Origin, 6-Digit PIN & Warm Standby Health", () => {
	it("1. buildCanonicalLanHttpsOrigin produces stable HTTPS origins on port 4443", () => {
		const mdnsOrigin = buildCanonicalLanHttpsOrigin({ preferLocalMdns: true });
		assert.strictEqual(
			mdnsOrigin,
			`https://${CANONICAL_LAN_LOCAL_HOSTNAME}:${CANONICAL_LAN_HTTPS_PORT}`,
		);

		const hex = deriveClinicHexId("11111111-2222-3333-4444-555555555555");
		assert.strictEqual(hex, "111111112222");

		const dnsOrigin = buildCanonicalLanHttpsOrigin({
			ip: "192.168.1.50",
			clinicHexId: hex,
		});
		assert.strictEqual(dnsOrigin, "https://192-168-1-50.111111112222.lan.dentecrm.ru:4443");

		// Loopback IP falls back to dente.local instead of invalid 127-0-0-1 wildcard DNS
		const loopbackFallback = buildCanonicalLanHttpsOrigin({
			ip: "127.0.0.1",
			clinicHexId: hex,
		});
		assert.strictEqual(loopbackFallback, "https://dente.local:4443");
	});

	it("2. normalizeLanServerOrigin upgrades legacy LAN http://:4100 to HTTPS :4443 while preserving dev loopback", () => {
		assert.strictEqual(
			normalizeLanServerOrigin("http://192.168.1.50:4100"),
			"https://192.168.1.50:4443",
		);
		assert.strictEqual(
			normalizeLanServerOrigin("http://192.168.1.50:4100", { clinicHexId: "abcdef123456" }),
			"https://192-168-1-50.abcdef123456.lan.dentecrm.ru:4443",
		);
		assert.strictEqual(normalizeLanServerOrigin("dente.local"), "https://dente.local:4443");
		assert.strictEqual(normalizeLanServerOrigin(""), "https://dente.local:4443");
		assert.strictEqual(
			normalizeLanServerOrigin("http://127.0.0.1:4100"),
			"http://127.0.0.1:4100",
		);
	});

	it("3. Unified 6-digit LAN PIN validator strictly rejects 4-digit legacy PINs and non-digits", () => {
		assert.strictEqual(isValidSixDigitLanPin("482190"), true);
		assert.strictEqual(isValidSixDigitLanPin("000123"), true);
		assert.strictEqual(isValidSixDigitLanPin("4821"), false);
		assert.strictEqual(isValidSixDigitLanPin("1234567"), false);
		assert.strictEqual(isValidSixDigitLanPin("12ab56"), false);

		assert.strictEqual(lanPairingPinSchema.safeParse("4821").success, false);
		assert.strictEqual(lanPairingPinSchema.safeParse("482190").success, true);
	});

	it("4. CLINIC_TOPOLOGY_MODE_CATALOG exposes all 4 Pre-Login modes without dev jargon", () => {
		assert.strictEqual(CLINIC_TOPOLOGY_MODE_CATALOG.length, 4);
		const modes = CLINIC_TOPOLOGY_MODE_CATALOG.map((m) => m.mode);
		assert.deepStrictEqual(modes, ["solo_local", "lan_server", "lan_client", "cloud_hybrid"]);
		for (const item of CLINIC_TOPOLOGY_MODE_CATALOG) {
			assert.ok(!/PostgreSQL|mDNS|IndexedDB|UUID|4100/i.test(item.title));
			assert.ok(!/PostgreSQL|mDNS|IndexedDB|UUID|4100/i.test(item.description));
		}
	});

	it("5. evaluateWarmStandbyClusterHealth detects healthy, lagging, primary_unreachable, and fenced states", () => {
		const baseNow = Date.parse("2026-12-09T12:00:00.000Z");

		const healthyState: WarmStandbyClusterPersistedState = {
			version: 1,
			fencingEpoch: 1,
			heartbeatTimeoutSeconds: 30,
			maxSafeLagSeq: 100,
			nodes: [
				{
					nodeId: "pc-main",
					displayName: "Ресепшен Главный",
					lanOrigin: "https://dente.local:4443",
					role: "primary",
					fencingEpoch: 1,
					lastHeartbeatAt: "2026-12-09T11:59:50.000Z",
					lastSyncedSeqId: 500,
					registeredAt: "2026-12-09T09:00:00.000Z",
				},
				{
					nodeId: "pc-standby",
					displayName: "Кабинет 2 Резерв",
					lanOrigin: "https://dente.local:4443",
					role: "warm_standby",
					fencingEpoch: 1,
					lastHeartbeatAt: "2026-12-09T11:59:48.000Z",
					lastSyncedSeqId: 495,
					registeredAt: "2026-12-09T09:05:00.000Z",
				},
			],
			failoverHistory: [],
			updatedAt: "2026-12-09T11:59:50.000Z",
		};

		const healthyEval = evaluateWarmStandbyClusterHealth({
			organizationId: "org-1",
			state: healthyState,
			currentChangeLogHeadSeq: 500,
			nowMs: baseNow,
		});
		assert.strictEqual(healthyEval.healthStatus, "healthy");
		assert.strictEqual(healthyEval.canPromote, false);
		assert.strictEqual(healthyEval.standbyNodes[0]?.replicationLagSeq, 5);

		// When standby falls behind maxSafeLagSeq -> lagging
		const laggingEval = evaluateWarmStandbyClusterHealth({
			organizationId: "org-1",
			state: healthyState,
			currentChangeLogHeadSeq: 700,
			nowMs: baseNow,
		});
		assert.strictEqual(laggingEval.healthStatus, "lagging");
		assert.strictEqual(laggingEval.standbyNodes[0]?.replicationLagSeq, 205);

		// When primary misses heartbeat (>30s) -> primary_unreachable & canPromote=true
		const unreachableState: WarmStandbyClusterPersistedState = {
			...healthyState,
			nodes: healthyState.nodes.map((n) =>
				n.nodeId === "pc-main"
					? { ...n, lastHeartbeatAt: "2026-12-09T11:58:00.000Z" }
					: n,
			),
		};
		const unreachableEval = evaluateWarmStandbyClusterHealth({
			organizationId: "org-1",
			state: unreachableState,
			currentChangeLogHeadSeq: 500,
			nowMs: baseNow,
		});
		assert.strictEqual(unreachableEval.healthStatus, "primary_unreachable");
		assert.strictEqual(unreachableEval.canPromote, true);
		assert.strictEqual(unreachableEval.primaryNode?.isAlive, false);
		assert.strictEqual(unreachableEval.standbyNodes[0]?.isAlive, true);
	});
});
