/**
 * ═══════════════════════════════════════════════════════════════════════════
 * N3.HEALTH VIPNET EGISZ ROUTES COMPREHENSIVE TEST SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import registerEgiszRoutes from "../../routes/egisz.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG_ID = "ee550000-0000-4000-8000-0000000000e1";
const TEST_SECRET = "k".repeat(48);

describe("N3.Health ViPNet EGISZ Fastify Routes", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicToken = "";

	async function inject(
		method: "POST" | "GET",
		url: string,
		opts: {
			body?: unknown;
			withClinic?: boolean;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			...(opts.extraHeaders ?? {}),
		};
		if (opts.withClinic !== false) {
			headers[CLINIC_TOKEN_HEADER] = clinicToken;
		}
		const injectOpts: any = {
			method,
			url,
			headers,
		};
		if (opts.body !== undefined) {
			injectOpts.payload = opts.body;
		}
		const response = await app.inject(injectOpts);

		let json: any = null;
		try {
			json = JSON.parse(response.body);
		} catch {
			// ignore non-json
		}
		return {
			status: response.statusCode,
			json,
			body: response.body,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;

		// Set test env variables for N3.Health ViPNet (fixtures)
		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "N3 fixture-test-token-47276d92"; // gitleaks:allow
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";

		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);

		app = Fastify({ logger: false });
		await registerEgiszRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
	});

	test("GET /api/egisz/n3health/status requires authentication", async () => {
		const res = await inject("GET", "/api/egisz/n3health/status", { withClinic: false });
		assert.ok(res.status === 401 || res.status === 403);
	});

	test("GET /api/egisz/n3health/status returns configured status with masked tokens", async () => {
		const res = await inject("GET", "/api/egisz/n3health/status");
		assert.equal(res.status, 200);
		assert.equal(res.json.ok, true);
		assert.equal(res.json.configured, true);
		assert.equal(res.json.clinicOid, "1.2.643.5.1.13.13.12.2.77.99999");
		assert.equal(res.json.idLpu, "22222222-3333-4444-5555-666666666666");
		// Secret tokens are masked
		assert.ok(res.json.authGuidMasked.includes("..."));
		assert.ok(!res.json.authGuidMasked.includes("11111111-2222-3333-4444-555555555555"));
	});

	test("POST /api/egisz/n3health/config validates payload and rejects malformed input with 400", async () => {
		const res = await inject("POST", "/api/egisz/n3health/config", {
			body: { timeoutMs: "not-a-number" },
		});
		assert.equal(res.status, 400);
		assert.equal(res.json.ok, false);
		assert.equal(res.json.error, "ValidationError");
	});

	test("Removed 2FP raw N3 SOAP/FHIR proxy routes return 404 (traffic routes through egisz_outbox)", async () => {
		const removedRoutes: Array<{ method: "GET" | "POST"; url: string; body?: unknown }> = [
			{ method: "POST", url: "/api/egisz/n3health/emk/add-document", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/send-document", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/close-case", body: {} },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/status/DOC-DENT-001" },
			{ method: "POST", url: "/api/egisz/n3health/eventlog/reexport", body: {} },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/codesystem?oid=1.2.643" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/valueset?url=http://example.test" },
			{ method: "POST", url: "/api/egisz/n3health/pix/add-patient", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/pix/find-patients", body: {} },
		];
		for (const route of removedRoutes) {
			const res = await inject(route.method, route.url, route.body ? { body: route.body } : {});
			assert.equal(
				res.status,
				404,
				`Expected removed 2FP route ${route.method} ${route.url} to return 404, got ${res.status}`,
			);
		}
	});
});
