import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { isTrustProxyEnabled, type TrustProxyLogger } from "../lib/trustProxy.js";

function createSpyLogger(): {
	logger: TrustProxyLogger;
	warnings: Array<{ obj: Record<string, unknown>; msg: string }>;
} {
	const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
	return {
		warnings,
		logger: {
			warn(obj, msg) {
				warnings.push({ obj, msg });
			},
		},
	};
}

describe("isTrustProxyEnabled SSOT", () => {
	it("parses canonical TRUST_PROXY values case-insensitively with trimming", () => {
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "1" }), true);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "true" }), true);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "TRUE" }), true);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "  True  " }), true);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "0" }), false);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "false" }), false);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: " FALSE " }), false);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: undefined }), false);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "   " }), false);
		assert.equal(isTrustProxyEnabled({}), false);
	});

	it("falls back to legacy DENTE_TRUST_PROXY only when TRUST_PROXY is unset or blank", () => {
		assert.equal(isTrustProxyEnabled({ DENTE_TRUST_PROXY: "true" }), true);
		assert.equal(isTrustProxyEnabled({ DENTE_TRUST_PROXY: "1" }), true);
		assert.equal(isTrustProxyEnabled({ DENTE_TRUST_PROXY: "TRUE" }), true);
		assert.equal(isTrustProxyEnabled({ DENTE_TRUST_PROXY: "0" }), false);
		assert.equal(isTrustProxyEnabled({ DENTE_TRUST_PROXY: "false" }), false);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "  ", DENTE_TRUST_PROXY: "true" }), true);
	});

	it("prefers explicit TRUST_PROXY over conflicting DENTE_TRUST_PROXY and warns", () => {
		const spyDisable = createSpyLogger();
		assert.equal(
			isTrustProxyEnabled({ TRUST_PROXY: "0", DENTE_TRUST_PROXY: "true" }, spyDisable.logger),
			false,
		);
		assert.equal(spyDisable.warnings.length, 1);
		assert.equal(spyDisable.warnings[0]?.obj.effective, false);

		const spyEnable = createSpyLogger();
		assert.equal(
			isTrustProxyEnabled({ TRUST_PROXY: "true", DENTE_TRUST_PROXY: "false" }, spyEnable.logger),
			true,
		);
		assert.equal(spyEnable.warnings.length, 1);
		assert.equal(spyEnable.warnings[0]?.obj.effective, true);

		const spyAgree = createSpyLogger();
		assert.equal(
			isTrustProxyEnabled({ TRUST_PROXY: "1", DENTE_TRUST_PROXY: "true" }, spyAgree.logger),
			true,
		);
		assert.equal(spyAgree.warnings.length, 0);
	});

	it("fails closed with warning on unrecognized non-empty values without falling through", () => {
		for (const badVal of ["yes", "2", "maybe"]) {
			const spyPrimaryInvalid = createSpyLogger();
			assert.equal(
				isTrustProxyEnabled(
					{ TRUST_PROXY: badVal, DENTE_TRUST_PROXY: "true" },
					spyPrimaryInvalid.logger,
				),
				false,
			);
			assert.equal(spyPrimaryInvalid.warnings.length, 1);
			assert.equal(spyPrimaryInvalid.warnings[0]?.obj.effective, false);

			const spyLegacyInvalid = createSpyLogger();
			assert.equal(
				isTrustProxyEnabled({ DENTE_TRUST_PROXY: badVal }, spyLegacyInvalid.logger),
				false,
			);
			assert.equal(spyLegacyInvalid.warnings.length, 1);
			assert.equal(spyLegacyInvalid.warnings[0]?.obj.effective, false);
		}
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: " 1 " }), true);
		assert.equal(isTrustProxyEnabled({ TRUST_PROXY: "", DENTE_TRUST_PROXY: "true" }), true);
	});

	it("controls Fastify request.ip X-Forwarded-For trust identically for 'true' and '0'", async () => {
		const trustedApp = Fastify({ trustProxy: isTrustProxyEnabled({ TRUST_PROXY: "true" }) });
		trustedApp.get("/ip", async (req) => ({ ip: req.ip }));
		const trustedRes = await trustedApp.inject({
			method: "GET",
			url: "/ip",
			headers: { "x-forwarded-for": "203.0.113.42" },
		});
		assert.equal(trustedRes.statusCode, 200);
		assert.equal(trustedRes.json().ip, "203.0.113.42");
		await trustedApp.close();

		const untrustedApp = Fastify({
			trustProxy: isTrustProxyEnabled({ TRUST_PROXY: "0", DENTE_TRUST_PROXY: "true" }),
		});
		untrustedApp.get("/ip", async (req) => ({ ip: req.ip }));
		const untrustedRes = await untrustedApp.inject({
			method: "GET",
			url: "/ip",
			headers: { "x-forwarded-for": "203.0.113.42" },
		});
		assert.equal(untrustedRes.statusCode, 200);
		assert.notEqual(untrustedRes.json().ip, "203.0.113.42");
		await untrustedApp.close();
	});
});
