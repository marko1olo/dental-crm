/**
 * @file apps/cloud-relay/tests/modularCloptimaStickyR4a.test.ts
 * @description Red-Team R4A tests for Modular (13-key sticky per X-Dente-Session-Id) & Cloptima
 * upstream routing, strict key separation, rf_only policy blocking, and User-Agent header.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveRfPolicyUpstreamRoute } from "../src/services/rfPolicyRouter.js";

describe("cloud-relay R4A — Modular & Cloptima Sticky Multi-Key Routing", () => {
	const modularKeys = Array.from(
		{ length: 13 },
		(_, idx) => `sk-mod-relay-key-${String(idx + 1).padStart(2, "0")}`,
	);
	const cloptimaKeys = ["clop_vk_relay_01", "clop_vk_relay_02"];

	it("pins Modular upstream key deterministically by sessionId across repeated turns and blocks cross-provider keys", () => {
		const route1 = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "standard",
			model: "deepseek/deepseek-v4.1-flash-1214",
			providerHint: "modular",
			sessionId: "sess-clinic-001",
			providerKeys: {
				modularApiKeys: [...modularKeys, "clop_vk_should_be_ignored"],
				cloptimaApiKeys: [...cloptimaKeys, "sk-mod-should-be-ignored"],
			},
		});
		assert.equal(route1.allowed, true);
		if (!route1.allowed) return;
		assert.equal(route1.target.provider, "modular");
		assert.equal(route1.target.endpointUrl, "https://api.modular.com/v1/chat/completions");
		assert.equal(route1.target.authHeaderName, "Authorization");
		assert.ok(route1.target.authHeaderValue.startsWith("Bearer sk-mod-relay-key-"));

		// Repeated calls with same sessionId MUST hit exact same key (KV-cache affinity)
		for (let i = 0; i < 5; i++) {
			const repeat = resolveRfPolicyUpstreamRoute({
				kind: "chat",
				licenseDataResidency: "standard",
				model: "deepseek/deepseek-v4.1-flash-1214",
				providerHint: "modular",
				sessionId: "sess-clinic-001",
				providerKeys: { modularApiKeys: modularKeys },
			});
			assert.equal(repeat.allowed, true);
			if (!repeat.allowed) return;
			assert.equal(repeat.target.authHeaderValue, route1.target.authHeaderValue);
		}
	});

	it("routes Cloptima Gemini models to api.cloptima.ai with dente-crm/1.0 User-Agent and strict clop_vk_ key isolation", () => {
		const route = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "standard",
			model: "gemini-3.7-flash",
			providerHint: "cloptima",
			sessionId: "sess-clop-42",
			providerKeys: {
				cloptimaApiKeys: ["sk-mod-wrong-provider", ...cloptimaKeys],
			},
		});
		assert.equal(route.allowed, true);
		if (!route.allowed) return;
		assert.equal(route.target.provider, "cloptima");
		assert.equal(route.target.endpointUrl, "https://api.cloptima.ai/v1/ai/chat/completions");
		assert.equal(route.target.extraHeaders["User-Agent"], "dente-crm/1.0");
		assert.ok(route.target.authHeaderValue.startsWith("Bearer clop_vk_relay_"));
	});

	it("blocks Modular, Cloptima, and dl.new under rf_only compliance mode (152-FZ)", () => {
		const modBlocked = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "rf_only",
			model: "deepseek/deepseek-v4.1-flash-1214",
			providerHint: "modular",
			providerKeys: { modularApiKeys: modularKeys },
		});
		assert.equal(modBlocked.allowed, false);
		if (modBlocked.allowed) return;
		assert.equal(modBlocked.statusCode, 403);
		assert.equal(modBlocked.code, "RF_ONLY_POLICY_VIOLATION");

		const clopBlocked = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "rf_only",
			model: "gemini-3.7-flash",
			providerHint: "cloptima",
			providerKeys: { cloptimaApiKeys: cloptimaKeys },
		});
		assert.equal(clopBlocked.allowed, false);
		if (clopBlocked.allowed) return;
		assert.equal(clopBlocked.statusCode, 403);
		assert.equal(clopBlocked.code, "RF_ONLY_POLICY_VIOLATION");

		const dlBlocked = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "rf_only",
			model: "deepseek/deepseek-v4.1-flash-1214",
			providerHint: "dl_new",
			providerKeys: { dlNewApiKeys: ["dl_sk_synth_relay_01", "dl_sk_synth_relay_02"] },
		});
		assert.equal(dlBlocked.allowed, false);
		if (dlBlocked.allowed) return;
		assert.equal(dlBlocked.statusCode, 403);
		assert.equal(dlBlocked.code, "RF_ONLY_POLICY_VIOLATION");
	});

	it("pins dl.new upstream key deterministically by sessionId, isolates keys, and routes vertex_ai/* to Cloptima", () => {
		const dlKeys = ["dl_sk_synth_relay_01", "dl_sk_synth_relay_02"];
		const dlRoute1 = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "standard",
			model: "deepseek/deepseek-v4.1-flash-1214",
			providerHint: "dl_new",
			sessionId: "sess-dl-kv-95pct",
			providerKeys: {
				dlNewApiKeys: ["sk-mod-wrong", "clop_vk_wrong", "keen_wrong", ...dlKeys],
			},
		});
		assert.equal(dlRoute1.allowed, true);
		if (!dlRoute1.allowed) return;
		assert.equal(dlRoute1.target.provider, "dl_new");
		assert.equal(dlRoute1.target.endpointUrl, "https://api.dl.new/v1/chat/completions");
		assert.ok(dlRoute1.target.authHeaderValue.startsWith("Bearer dl_sk_synth_relay_"));

		for (let i = 0; i < 4; i++) {
			const repeat = resolveRfPolicyUpstreamRoute({
				kind: "chat",
				licenseDataResidency: "standard",
				model: "deepseek/deepseek-v4.1-flash-1214",
				providerHint: "dl_new",
				sessionId: "sess-dl-kv-95pct",
				providerKeys: { dlNewApiKeys: dlKeys },
			});
			assert.equal(repeat.allowed, true);
			if (!repeat.allowed) return;
			assert.equal(repeat.target.authHeaderValue, dlRoute1.target.authHeaderValue);
		}

		const vertexRoute = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			licenseDataResidency: "standard",
			model: "vertex_ai/gemini-3.5-flash-lite",
			sessionId: "sess-clop-vertex",
			providerKeys: { cloptimaApiKeys: cloptimaKeys },
		});
		assert.equal(vertexRoute.allowed, true);
		if (!vertexRoute.allowed) return;
		assert.equal(vertexRoute.target.provider, "cloptima");
		assert.equal(vertexRoute.target.endpointUrl, "https://api.cloptima.ai/v1/ai/chat/completions");
	});
});
