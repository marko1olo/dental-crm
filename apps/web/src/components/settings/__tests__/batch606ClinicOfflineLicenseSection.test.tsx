/**
 * batch606ClinicOfflineLicenseSection.test.tsx
 *
 * Unit & SSR tests for ClinicOfflineLicenseSection:
 * - Valid DENTE2. token strings (raw, trimmed whitespace/newlines, JSON-wrapped `{ certificate }`)
 * - Legacy JSON v1 certificates (raw & wrapped)
 * - Fail-closed rejection of DENTE1., malformed DENTE2., oversized tokens, empty input
 * - Humanized Russian error messages without dev jargon / token prefix leaks
 * - SSR markup: collapsed & expanded states, unlocked Primary CTA (8e), widened dropzone accept
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsApiError } from "../../../services/settingsApi";
import {
	ClinicOfflineLicenseSection,
	humanizeLicenseActivationError,
	parseAndValidateOfflineLicenseText,
} from "../clinicTabModules/ClinicOfflineLicenseSection";

const VALID_SAMPLE_V2_PAYLOAD_B64 = Buffer.from(
	JSON.stringify({ schemaVersion: 2, kid: "k1" }),
	"utf8",
).toString("base64url");
const VALID_SAMPLE_V2_SIG_B64 = Buffer.alloc(64, 7).toString("base64url");
const VALID_SAMPLE_DENTE2 = `DENTE2.${VALID_SAMPLE_V2_PAYLOAD_B64}.${VALID_SAMPLE_V2_SIG_B64}`;

const VALID_LEGACY_V1_CERT = {
	payload: {
		version: 1 as const,
		licenseId: randomUUID(),
		organizationId: randomUUID(),
		keyId: "k1",
		planTier: "small_clinic" as const,
		maxChairs: 4,
		maxStaff: 20,
		features: ["cloud_sync"],
		issuedAt: "2026-12-01T00:00:00.000Z",
		expiresAt: "2027-01-01T00:00:00.000Z",
		gracePeriodDays: 14,
		issuer: "DENTE SaaS Control Plane",
	},
	algorithm: "Ed25519" as const,
	signatureBase64Url: Buffer.alloc(64, 3).toString("base64url"),
};

function assertCleanRussianMessage(message: string): void {
	assert.ok(message.trim().length > 10);
	assert.equal(/\b(?:Ed25519|UUID|JSON|API|keyId|DENTE1|DENTE2)\b/i.test(message), false, message);
}

describe("Batch606 — ClinicOfflineLicenseSection DENTE2 + legacy v1 parsing & SSR", () => {
	it("1. accepts valid DENTE2. token strings (trimmed & JSON-wrapped) without JSON.parse crash", () => {
		const raw = parseAndValidateOfflineLicenseText(`  \n\t ${VALID_SAMPLE_DENTE2} \r\n `);
		assert.equal(raw.ok, true);
		if (raw.ok) {
			assert.equal(raw.certificate, VALID_SAMPLE_DENTE2);
		}

		const wrapped = parseAndValidateOfflineLicenseText(
			JSON.stringify({ certificate: `  ${VALID_SAMPLE_DENTE2}\n` }),
		);
		assert.equal(wrapped.ok, true);
		if (wrapped.ok) {
			assert.equal(wrapped.certificate, VALID_SAMPLE_DENTE2);
		}
	});

	it("2. remains compatible with legacy JSON v1 certificates (direct and wrapped)", () => {
		const direct = parseAndValidateOfflineLicenseText(JSON.stringify(VALID_LEGACY_V1_CERT));
		assert.equal(direct.ok, true);
		if (direct.ok) {
			assert.equal(typeof direct.certificate, "object");
			if (typeof direct.certificate === "object") {
				assert.equal(direct.certificate.payload.licenseId, VALID_LEGACY_V1_CERT.payload.licenseId);
			}
		}

		const wrapped = parseAndValidateOfflineLicenseText(
			JSON.stringify({ certificate: VALID_LEGACY_V1_CERT }),
		);
		assert.equal(wrapped.ok, true);
	});

	it("3. rejects empty, DENTE1., malformed DENTE2., wrapped invalid string, and oversized tokens with clean RU messages", () => {
		const cases = [
			"",
			"   \n  ",
			`DENTE1.${VALID_SAMPLE_V2_PAYLOAD_B64}.${VALID_SAMPLE_V2_SIG_B64}`,
			"DENTE2.onlytwo",
			"DENTE2.bad!char.sig",
			"DENTE2.a.b.c",
			`DENTE2.${"A".repeat(16_400)}.BBBB`,
			JSON.stringify({ certificate: "not-a-valid-token" }),
			JSON.stringify({ certificate: `DENTE1.${VALID_SAMPLE_V2_PAYLOAD_B64}.${VALID_SAMPLE_V2_SIG_B64}` }),
			"{broken json",
			"A".repeat(65 * 1024),
		];
		for (const input of cases) {
			const res = parseAndValidateOfflineLicenseText(input);
			assert.equal(res.ok, false, `Expected rejection for ${input.slice(0, 40)}`);
			if (!res.ok) {
				assertCleanRussianMessage(res.errorMessage);
			}
		}
	});

	it("4. humanizeLicenseActivationError maps SettingsApiError codes & strips jargon from unknown messages", () => {
		const mappedCases = [
			new SettingsApiError("raw DENTE1 error", 400, { code: "UnsupportedLicenseVersion" }),
			new SettingsApiError("unknown keyId", 400, { code: "UnknownSigningKey" }),
			new SettingsApiError("Ed25519 signature mismatch", 400, { code: "InvalidLicenseSignature" }),
			new SettingsApiError("wrong tenant", 403, { code: "LicenseTenantMismatch" }),
			new SettingsApiError("bad DENTE2 format", 400, { code: "InvalidLicenseFormat" }),
			new SettingsApiError("Ошибка DENTE2 UUID JSON Ed25519 API keyId проверки", 400),
		];
		for (const err of mappedCases) {
			const msg = humanizeLicenseActivationError(err);
			assertCleanRussianMessage(msg);
		}
		assert.equal(
			humanizeLicenseActivationError(new SettingsApiError("x", 403, { code: "LicenseTenantMismatch" })),
			"Сертификат лицензии выдан для другой клиники.",
		);
		assert.equal(
			humanizeLicenseActivationError(new SettingsApiError("x", 400, { code: "UnsupportedLicenseVersion" })),
			"Этот сертификат устарел. Запросите новый сертификат лицензии у поставщика.",
		);
	});

	it("5. renders clean Russian SSR markup with widened file accept and unlocked Primary CTA", () => {
		const collapsedHtml = renderToStaticMarkup(
			React.createElement(ClinicOfflineLicenseSection, {
				onActivated: () => {},
				defaultOpen: false,
			}),
		);
		assert.ok(collapsedHtml.includes("Активировать офлайн-сертификат"));
		assert.equal(collapsedHtml.includes("clinic-license-cert-form"), false);

		const openHtml = renderToStaticMarkup(
			React.createElement(ClinicOfflineLicenseSection, {
				onActivated: () => {},
				defaultOpen: true,
			}),
		);
		assert.ok(openHtml.includes("clinic-license-cert-form"));
		assert.ok(openHtml.includes(".json,.txt,.lic,.dente"));
		assert.ok(openHtml.includes("Активировать сертификат"));
		assert.ok(openHtml.includes("Отмена"));
		// Primary CTA must NEVER be disabled (Mandate 8e)
		assert.equal(
			/<button[^>]*data-testid="clinic-license-cert-submit-btn"[^>]*\bdisabled\b/.test(openHtml),
			false,
		);
		assert.equal(/\b(?:Ed25519|UUID|JSON|API|keyId|DENTE1|DENTE2)\b/i.test(openHtml.replace(/accept="[^"]*"/g, "")), false);
	});
});
