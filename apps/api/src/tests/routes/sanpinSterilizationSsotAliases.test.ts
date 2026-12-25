import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	DEFAULT_IDEMPOTENCY_EXEMPT_PATHS,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";

describe("SanPiN Sterilization SSOT Canonical Routes & Red Team Verification", () => {
	it("registers canonical SSOT sterilization endpoints and eliminates dead path aliases", async () => {
		const app = Fastify({ logger: false });
		registerSanpinSterilizationRoutes(app);
		await app.ready();

		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/quick-norm" }), true);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/quick-norm-cycle" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization-cycles/quick-norm" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization-cycles/quick-norm-cycle" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/shift-batch" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization-cycles/shift-batch" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization-cycles/batch" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/pso-tests" }), false);
		assert.equal(app.hasRoute({ method: "GET", url: "/api/sanpin/sterilization/pso-tests" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/pso/quick-norm" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/scan" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/link" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/generate-barcode" }), false);
		assert.equal(app.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/unseal" }), false);
		await app.close();
	});

	it("enforces Idempotency-Key across all SanPiN mutating paths via real idempotencyPlugin", async () => {
		const sanpinIdempotentPaths = [
			"/api/sanpin/sterilization",
			"/api/sanpin/sterilization/quick-norm",
			"/api/sanpin/sterilization/daily-tests",
			"/api/registers/pso/quick-norm",
			"/api/registers/autofill-shift",
			"/api/registers/autofill-month",
			"/api/registers/sanpin/shift-close",
			"/api/registers/bactericidal/shift-autopilot",
			"/api/registers/bactericidal/open-morning-shift",
			"/api/registers/bactericidal/close-evening-shift",
			"/api/registers/medical-waste/quick-shift-bundle",
			"/api/registers/cleaning/autopilot-month",
		];

		for (const path of sanpinIdempotentPaths) {
			const isExempt = DEFAULT_IDEMPOTENCY_EXEMPT_PATHS.some((re) => re.test(path));
			assert.equal(isExempt, false, `Path ${path} must NOT be exempt from Idempotency-Key`);
		}

		const app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		for (const path of sanpinIdempotentPaths) {
			app.post(path, async () => ({ ok: true }));
		}
		await app.ready();

		try {
			const missingKeyRes = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization/quick-norm",
				payload: {},
			});
			assert.equal(missingKeyRes.statusCode, 400);
			const body: unknown = missingKeyRes.json();
			assert.equal(typeof body === "object" && body !== null && "error" in body, true);
			if (typeof body === "object" && body !== null && "error" in body) {
				assert.equal(body.error, "IdempotencyKeyRequired");
			}
		} finally {
			await app.close();
		}
	});
});
