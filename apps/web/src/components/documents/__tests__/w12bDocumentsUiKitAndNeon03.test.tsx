/**
 * apps/web/src/components/documents/__tests__/w12bDocumentsUiKitAndNeon03.test.tsx
 *
 * W12B / ZG-NEON-03 regression & behavioral proof suite:
 * - Real API hydration via fetchPatientRecordById for direct #consents?patientId=... navigation
 * - Auth headers + Idempotency-Key + non-silent HTTP error propagation in documentsApiClient
 * - Non-green unselected patient badge in DocumentsStudioModal
 * - Zero Potemkin underscores (____), zero ЕГИСЗ/043/у/804н/257/у/54-ФЗ/UUID/1 клик leaks in Studio UI
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { disableDemoShowcaseMode } from "../../../lib/demoMode";
import { resolveClinicRoute } from "../../../router/routeResolver";
import {
	DocumentsStudioModal,
	type DocumentTemplateKey,
} from "../DocumentsStudioModal";
import {
	fetchPatientRecordById,
	postDocumentMutation,
} from "../services/documentsApiClient";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function toHeaderRecord(headersInit: RequestInit["headers"]): Record<string, string> {
	const result: Record<string, string> = {};
	if (!headersInit) return result;
	if (headersInit instanceof Headers) {
		headersInit.forEach((value, key) => {
			result[key.toLowerCase()] = value;
		});
		return result;
	}
	if (Array.isArray(headersInit)) {
		for (const [key, value] of headersInit) {
			result[String(key).toLowerCase()] = String(value);
		}
		return result;
	}
	for (const [key, value] of Object.entries(headersInit)) {
		if (typeof value === "string") {
			result[key.toLowerCase()] = value;
		}
	}
	return result;
}

describe("W12B / ZG-NEON-03 — documentsApiClient & Patient Deep-Link Hydration", () => {
	it("hydrates patient by ID via GET /api/patients/:id and unwraps standard API envelope", async () => {
		let capturedUrl = "";
		let capturedHeaders: Record<string, string> = {};

		const mockFetch: typeof fetch = async (input, init) => {
			capturedUrl = String(input);
			capturedHeaders = toHeaderRecord(init?.headers);
			return new Response(
				JSON.stringify({
					ok: true,
					data: {
						id: "pat-neon-03",
						fullName: "Волкова Елена Сергеевна",
						phone: "+7 999 555-44-33",
						birthDate: "1991-03-14",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		globalThis.fetch = mockFetch;

		const hydrated = await fetchPatientRecordById("pat-neon-03");
		assert.equal(capturedUrl, "/api/patients/pat-neon-03");
		assert.equal(
			"x-dente-admin-secret" in capturedHeaders,
			false,
			"Client fetch must never leak admin secret headers",
		);
		assert.ok(hydrated, "Expected hydrated patient record");
		assert.equal(hydrated.id, "pat-neon-03");
		assert.equal(hydrated.fullName, "Волкова Елена Сергеевна");
	});

	it("returns null on HTTP 404 and throws explicitly on HTTP 500 without silent swallowing", async () => {
		const mockNotFound: typeof fetch = async () =>
			new Response(JSON.stringify({ message: "Not found" }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			});
		globalThis.fetch = mockNotFound;

		const missing = await fetchPatientRecordById("pat-missing");
		assert.equal(missing, null);

		const mockServerError: typeof fetch = async () =>
			new Response(JSON.stringify({ message: "Database timeout" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		globalThis.fetch = mockServerError;

		await assert.rejects(
			() => fetchPatientRecordById("pat-error"),
			(err: unknown) =>
				err instanceof Error && err.message.includes("Database timeout"),
		);
	});

	it("attaches Idempotency-Key on postDocumentMutation and surfaces server error status", async () => {
		let capturedHeaders: Record<string, string> = {};

		const mockValidationError: typeof fetch = async (_input, init) => {
			capturedHeaders = toHeaderRecord(init?.headers);
			return new Response(JSON.stringify({ message: "Validation failed" }), {
				status: 422,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = mockValidationError;

		const result = await postDocumentMutation("/api/documents", { kind: "consent" });
		assert.ok(
			typeof capturedHeaders["idempotency-key"] === "string" &&
				capturedHeaders["idempotency-key"].length >= 16,
			"Mutation requests must include Idempotency-Key",
		);
		assert.equal(result.ok, false);
		assert.equal(result.status, 422);
		assert.equal(result.errorMessage, "Validation failed");
	});
});

describe("W12B / ZG-NEON-03 — DocumentsStudioModal Purity, Zero Underlines & Neutral Unselected State", () => {
	const templates: readonly DocumentTemplateKey[] = [
		"intake",
		"pdn_consent",
		"egisz_refusal",
		"informed_consent",
		"tax_certificate",
		"card_extract",
	];

	it("resolves #consents?patientId=... route and renders hydrated patient without unselected green badge", () => {
		disableDemoShowcaseMode();
		const route = resolveClinicRoute("", "#consents?patientId=pat-neon-03");
		assert.equal(route.studio?.kind, "consents");
		assert.equal(route.studio?.patientId, "pat-neon-03");

		const html = renderToStaticMarkup(
			<DocumentsStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTemplate="egisz_refusal"
				patientId="pat-neon-03"
				patient={{
					id: "pat-neon-03",
					fullName: "Волкова Елена Сергеевна",
					birthDate: "1991-03-14",
					phone: "+7 999 555-44-33",
				}}
				doctorFullName="Соколова Мария Андреевна"
			/>,
		);

		assert.ok(html.includes("Волкова Елена Сергеевна"));
		assert.ok(!html.includes("Пациент не выбран"));
		assert.equal(
			html.includes("lucide-circle-check") || html.includes("var(--success-soft)"),
			false,
			"Hydrated patient badge must be neutral without green checkmark or green background",
		);
		assert.equal(/_{4,}/.test(html), false, "Live Studio HTML must not contain ____ underlines");
		assert.equal(
			/(заполняется вручную|КЛИНИКА \(РЕКВИЗИТЫ НЕ ЗАПОЛНЕНЫ\)|\+7 \(__\))/.test(html),
			false,
			"Live Studio HTML must not show ugly bracket/phone placeholders",
		);
		assert.equal(
			/(ЕГИСЗ|043\/у|804н|257\/у|54-ФЗ|1 клик|\bUUID\b)/.test(html),
			false,
			"Live Studio HTML must not leak bureaucratic or dev jargon",
		);
	});

	it("renders warning/neutral unselected badge (never green CheckCircle2) and clean preview across all 6 templates", () => {
		disableDemoShowcaseMode();

		for (const templateKey of templates) {
			const html = renderToStaticMarkup(
				<DocumentsStudioModal
					isOpen={true}
					onClose={() => {}}
					initialTemplate={templateKey}
				/>,
			);

			const badgeSectionMatch = html.match(
				/<div class="dente-docs-header-badge-wrap[^>]*>([\s\S]*?)<\/div>/,
			);
			assert.ok(badgeSectionMatch, `Expected header badge wrap for ${templateKey}`);
			const badgeHtml = badgeSectionMatch[1];
			assert.ok(
				badgeHtml.includes("Пациент не выбран"),
				`Expected unselected label for ${templateKey}`,
			);
			assert.equal(
				badgeHtml.includes("var(--success-soft)") ||
					badgeHtml.includes("lucide-circle-check"),
				false,
				`Unselected patient badge for ${templateKey} must never render green success checkmark`,
			);
			assert.equal(
				/_{4,}/.test(html),
				false,
				`Template ${templateKey} rendered Potemkin underscore line`,
			);
			assert.equal(
				/(ЕГИСЗ|043\/у|804н|257\/у|54-ФЗ|1 клик|\bUUID\b)/.test(html),
				false,
				`Template ${templateKey} leaked bureaucratic or dev jargon in visible Studio UI`,
			);
			const todayStr = new Date().toLocaleDateString("ru-RU");
			assert.equal(
				html.includes(`дата рождения: ${todayStr}`),
				false,
				`Template ${templateKey} must never leak today's date into unselected patient birthDate`,
			);
			assert.equal(
				html.includes("клинику  и"),
				false,
				`Template ${templateKey} must not contain double space around clinic placeholder`,
			);
		}
	});
});
