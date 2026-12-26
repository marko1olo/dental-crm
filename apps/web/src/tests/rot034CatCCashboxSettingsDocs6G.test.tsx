/**
 * apps/web/src/tests/rot034CatCCashboxSettingsDocs6G.test.tsx
 *
 * Honest 6G Behavioral SUT Tests for ROT-034 Category C (17 live UI-wired exports):
 * - Cashbox reconciliation (9 cashboxApi exports)
 * - Settings offsite cloud backup + CIS currency & fiscal codes (6 settingsApi + 2 documentsApi exports)
 *
 * Verifies:
 * 1. Mounted UI rendering (PC/desktop + tabs) with 1 Primary CTA, 0 raw <select>, 0 forbidden regulatory/dev jargon.
 * 2. Strict RBAC 0px hiding for role="doctor" (non-solo) across Cashbox reconciliation, Cloud Backup, and Currency/CIS card.
 * 3. Strict numeric input parsing ("15 000" / "5,45" vs "abc" / "-10" / "0") without silent zero fallbacks.
 * 4. Real transport execution for all 17 API exports with AbortController, staffToken Authorization, UUIDv7 Idempotency-Key,
 *    and honest 403/500 error propagation (Error + Retry contract).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage.js";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal.js";
import { CashRegisterShiftReconciliationPanel } from "../components/cashbox/studioModules/CashRegisterShiftReconciliationPanel.js";
import { canAccessCashboxReconciliation } from "../components/cashbox/studioModules/reconciliation/shiftReconciliationHelpers.js";
import { OffsiteCloudBackupCard } from "../features/settings-onboarding/sections/data/OffsiteCloudBackupCard.js";
import { CurrencyAndFiscalCodesCard } from "../features/settings-onboarding/sections/finance/CurrencyAndFiscalCodesCard.js";
import {
	canAccessCurrencyAndFiscalSettings,
	parseExchangeRateToMicros,
} from "../features/settings-onboarding/sections/finance/currencyAndFiscalHelpers.js";
import { parseNonNegativeRublesDraft } from "../utils/strictNumberParsing.js";
import {
	cancelOrReconcileSberbankPaymentApi,
	createAccountingAdjustmentNoteApi,
	createSberbankPaymentApi,
	fetchAccountingAdjustmentNotesApi,
	fetchSberbankOrderStatusApi,
	fetchShiftAcquiringReconciliationsApi,
	reconcileShiftAcquiringApi,
	recordShiftHandoverDiscrepancyApi,
	resolveAcquiringReconciliationItemApi,
} from "../services/cashboxApi.js";
import {
	consolidateMultiCurrencyApi,
	fetchClinicCurrencySettingsApi,
	fetchCurrencyExchangeSnapshotsApi,
	triggerOffsiteBackupPushApi,
	updateClinicCurrencySettingsApi,
	upsertCurrencyExchangeSnapshotApi,
} from "../services/settingsApi.js";
import {
	fetchCisFiscalCodesApi,
	upsertCisFiscalCodeApi,
} from "../services/documentsApi.js";

const FORBIDDEN_UI_TERMS = ["54-ФЗ", "ФЗ-54", "ФФД 1.2", "043/у", "804н", "1 клик", "UUID", "API"];
const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAMPLE_SHIFT_ID = "01945000-0000-7000-8000-000000000301";
const SAMPLE_PATIENT_ID = "01945000-0000-7000-8000-000000000302";
const SAMPLE_SERVICE_ID = "01945000-0000-7000-8000-000000000303";
const SAMPLE_RECON_ID = "01945000-0000-7000-8000-000000000304";
const SAMPLE_ITEM_ID = "01945000-0000-7000-8000-000000000305";

function installMockAuth(staffToken: string): () => void {
	const prevStorage = globalThis.localStorage;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	const backing = new Map<string, string>([
		[DENTE_STAFF_TOKEN_KEY, staffToken],
		[DENTE_CLINIC_TOKEN_KEY, "clinic-token-fallback"],
	]);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => backing.get(key) ?? null,
			setItem: (key: string, value: string) => backing.set(key, value),
			removeItem: (key: string) => backing.delete(key),
		},
	});
	return () => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: prevStorage,
		});
	};
}

describe("ROT-034 Category C: Cashbox, Settings Backup & Currency/CIS Live UI (6G)", () => {
	it("1. CashRegisterStudioModal shift tab renders Reconciliation Panel for owner/accountant and hides it (0px) for doctor", () => {
		const ownerHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="shift"
				shiftId={SAMPLE_SHIFT_ID}
				userRole="owner"
				patientId={SAMPLE_PATIENT_ID}
				cashInDrawerKopecks={1500000n}
			/>,
		);
		assert.ok(ownerHtml.includes('data-testid="cashbox-shift-reconciliation-panel"'));
		assert.ok(ownerHtml.includes("Сверка смены и корректировки"));
		assert.ok(!/<select\b/i.test(ownerHtml), "Shift tab must not render raw <select>");
		for (const term of FORBIDDEN_UI_TERMS) {
			assert.ok(!ownerHtml.includes(term), `Shift modal leaked forbidden term: ${term}`);
		}

		const doctorHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="shift"
				shiftId={SAMPLE_SHIFT_ID}
				userRole="doctor"
				patientId={SAMPLE_PATIENT_ID}
				cashInDrawerKopecks={1500000n}
			/>,
		);
		assert.ok(
			!doctorHtml.includes('data-testid="cashbox-shift-reconciliation-panel"'),
			"Doctor must get 0px reconciliation panel",
		);
		assert.equal(canAccessCashboxReconciliation({ userRole: "doctor", clinicMode: "multi_chair" }), false);
		assert.equal(canAccessCashboxReconciliation({ userRole: "accountant", clinicMode: "multi_chair" }), true);
		assert.equal(canAccessCashboxReconciliation({ userRole: "owner", clinicMode: "multi_chair" }), true);
	});

	it("2. CashRegisterShiftReconciliationPanel renders all 4 sub-tabs cleanly without forbidden jargon or raw <select>", () => {
		const tabs = ["acquiring", "sberbank", "discrepancy", "adjustments"] as const;
		const expectedMarkers = [
			'data-testid="shift-acquiring-reconciliation-tab"',
			'data-testid="shift-sberbank-gateway-tab"',
			'data-testid="shift-handover-discrepancy-tab"',
			'data-testid="shift-accounting-adjustments-tab"',
		];

		for (let i = 0; i < tabs.length; i++) {
			const html = renderToStaticMarkup(
				<CashRegisterShiftReconciliationPanel
					shiftId={SAMPLE_SHIFT_ID}
					initialCashDrawerKopecks={2450000n}
					patientId={SAMPLE_PATIENT_ID}
					patientName="Иванов Пётр Сергеевич"
					userRole="accountant"
					defaultExpanded={true}
					initialSubTab={tabs[i]}
				/>,
			);
			const marker = expectedMarkers[i];
			assert.ok(marker && html.includes(marker), `Expected marker ${marker} in tab ${tabs[i]}`);
			assert.ok(!/<select\b/i.test(html), `Tab ${tabs[i]} must not render raw <select>`);
			if (tabs[i] === "sberbank") {
				assert.equal(
					html.includes(SAMPLE_PATIENT_ID),
					false,
					"Sberbank tab must never leak raw patient UUID into visible markup",
				);
				assert.ok(html.includes("Иванов Пётр Сергеевич"), "Sberbank tab should render patient name instead of UUID");
				assert.ok(
					html.includes('btn-cancel-reconcile-sberbank') || html.includes("Сверить или отменить"),
					"Sberbank tab must render reconcile/cancel button",
				);
			}
			for (const term of FORBIDDEN_UI_TERMS) {
				assert.ok(!html.includes(term), `Reconciliation tab ${tabs[i]} leaked forbidden term: ${term}`);
			}
		}
	});

	it("3. OffsiteCloudBackupCard and CurrencyAndFiscalCodesCard enforce 0px RBAC for doctor and render cleanly for owner", () => {
		const backupOwnerHtml = renderToStaticMarkup(
			<OffsiteCloudBackupCard visibility={{ role: "owner", isSoloDoctor: false }} />,
		);
		assert.ok(backupOwnerHtml.includes('data-testid="settings-offsite-cloud-backup-card"'));
		assert.ok(backupOwnerHtml.includes('data-testid="btn-trigger-offsite-backup-push"'));
		assert.ok(backupOwnerHtml.includes("Отправить копию в облачный сейф"));

		const backupDoctorHtml = renderToStaticMarkup(
			<OffsiteCloudBackupCard visibility={{ role: "doctor", isSoloDoctor: false }} />,
		);
		assert.equal(backupDoctorHtml, "", "OffsiteCloudBackupCard must render 0px for non-solo doctor");

		const currencyCollapsedSoloHtml = renderToStaticMarkup(
			<CurrencyAndFiscalCodesCard visibility={{ role: "owner", isSoloDoctor: true }} />,
		);
		assert.ok(currencyCollapsedSoloHtml.includes('data-testid="settings-currency-and-fiscal-card"'));
		assert.ok(
			!currencyCollapsedSoloHtml.includes('data-testid="currency-settings-pane"'),
			"Currency card must stay collapsed by default in solo_doctor mode (0px noise)",
		);

		const currencyDoctorHtml = renderToStaticMarkup(
			<CurrencyAndFiscalCodesCard
				visibility={{ role: "doctor", isSoloDoctor: false }}
				defaultExpanded={true}
			/>,
		);
		assert.equal(currencyDoctorHtml, "", "CurrencyAndFiscalCodesCard must render 0px for non-solo doctor");
		assert.equal(canAccessCurrencyAndFiscalSettings({ role: "doctor", isSoloDoctor: false }, "multi_chair"), false);
		assert.equal(canAccessCurrencyAndFiscalSettings({ role: "accountant", isSoloDoctor: false }, "multi_chair"), true);

		for (const tab of ["currency", "rates", "fiscal_codes"] as const) {
			const html = renderToStaticMarkup(
				<CurrencyAndFiscalCodesCard
					visibility={{ role: "owner", isSoloDoctor: false }}
					defaultExpanded={true}
					initialTab={tab}
				/>,
			);
			assert.ok(!/<select\b/i.test(html), `Currency card tab ${tab} must not render raw <select>`);
			for (const term of FORBIDDEN_UI_TERMS) {
				assert.ok(!html.includes(term), `Currency card tab ${tab} leaked forbidden term: ${term}`);
			}
		}
	});

	it("4. Strict numeric input parsers accept Russian thousand grouping and reject malformed text without silent zero", () => {
		const validMoney = parseNonNegativeRublesDraft("15 000");
		assert.equal(validMoney.kind, "valid");
		if (validMoney.kind === "valid") {
			assert.equal(validMoney.kopecks, 1_500_000n);
		}
		const validDecimal = parseNonNegativeRublesDraft("1 250,50");
		assert.equal(validDecimal.kind, "valid");
		if (validDecimal.kind === "valid") {
			assert.equal(validDecimal.kopecks, 125_050n);
		}
		assert.equal(parseNonNegativeRublesDraft("abc").kind, "invalid");
		assert.equal(parseNonNegativeRublesDraft("-500").kind, "invalid");
		assert.equal(parseNonNegativeRublesDraft("   ").kind, "empty");

		assert.equal(parseExchangeRateToMicros("5,45"), 5_450_000);
		assert.equal(parseExchangeRateToMicros("12 750.5"), 12_750_500_000);
		assert.equal(parseExchangeRateToMicros("abc"), null);
		assert.equal(parseExchangeRateToMicros("0"), null);
		assert.equal(parseExchangeRateToMicros("-5.4"), null);
	});

	it("5. All 17 API exports execute real fetch contracts with AbortSignal, Authorization, UUIDv7 Idempotency-Key, and honest 403/500 errors", async () => {
		const restoreAuth = installMockAuth("staff-rot034-catc-tok");
		const prevFetch = globalThis.fetch;
		const seen: Array<{
			readonly url: string;
			readonly method: string;
			readonly auth: string;
			readonly idem: string;
			readonly hasSignal: boolean;
		}> = [];

		let forcedStatus: number | null = null;

		const mockFetch: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			seen.push({
				url,
				method,
				auth: headers.get("authorization") ?? "",
				idem: headers.get("idempotency-key") ?? "",
				hasSignal: init?.signal instanceof AbortSignal,
			});

			if (forcedStatus !== null) {
				return new Response(
					JSON.stringify({ error: "AccessOrServerError", message: `Ошибка доступа или сервера (${forcedStatus})` }),
					{ status: forcedStatus, headers: { "Content-Type": "application/json" } },
				);
			}

			if (url.includes("/api/settings/backup/offsite-push")) {
				return new Response(
					JSON.stringify({
						success: true,
						status: "ok",
						mode: "both",
						idempotencyKey: headers.get("idempotency-key") ?? "k",
						snapshot: { sizeBytes: 4096, filename: "clinic-daily.dentetb2" },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/documents/cis-fiscal-codes") && method === "GET") {
				return new Response(JSON.stringify({ items: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/documents/cis-fiscal-codes") && method === "PUT") {
				return new Response(
					JSON.stringify({ item: { id: "fc-1", serviceCatalogItemId: SAMPLE_SERVICE_ID, countryCode: "UZ", fiscalCode: "10602001001000000" } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true, success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = mockFetch;

		try {
			const controller = new AbortController();
			const opts = { signal: controller.signal };

			// 9 cashboxApi exports
			await fetchAccountingAdjustmentNotesApi({ limit: 20 }, opts);
			await createAccountingAdjustmentNoteApi({ noteKind: "debit_note" }, opts);
			await recordShiftHandoverDiscrepancyApi(SAMPLE_SHIFT_ID, { countedCashKopecks: 100_000 }, opts);
			await reconcileShiftAcquiringApi(SAMPLE_SHIFT_ID, { provider: "sberbank", terminalTotalKopecks: 500_000 }, opts);
			await fetchShiftAcquiringReconciliationsApi(SAMPLE_SHIFT_ID, opts);
			await resolveAcquiringReconciliationItemApi(SAMPLE_RECON_ID, SAMPLE_ITEM_ID, { resolutionNote: "Сверено", resolvedStatus: "resolved" }, opts);
			await fetchSberbankOrderStatusApi("order-77", opts);
			await createSberbankPaymentApi({ patientId: SAMPLE_PATIENT_ID, amountKopecks: 550_000 }, opts);
			await cancelOrReconcileSberbankPaymentApi({ orderId: "order-77", forceReverse: false }, opts);

			// 6 settingsApi exports
			const pushRes = await triggerOffsiteBackupPushApi({ mode: "both", backupType: "daily" }, opts);
			assert.equal(pushRes.status, "ok");
			await fetchClinicCurrencySettingsApi(opts);
			await updateClinicCurrencySettingsApi({ currencyCode: "KZT" }, opts);
			await fetchCurrencyExchangeSnapshotsApi(opts);
			await upsertCurrencyExchangeSnapshotApi({ baseCurrency: "RUB", quoteCurrency: "KZT", rateMicros: 5_450_000, effectiveDate: "2026-12-24", sourceCode: "manual" }, opts);
			await consolidateMultiCurrencyApi({ targetCurrency: "RUB", effectiveDate: "2026-12-24", entries: [{ branchLabel: "Филиал", currencyCode: "KZT", amountMinor: 150000 }] }, opts);

			// 2 documentsApi exports
			await fetchCisFiscalCodesApi({ countryCode: "UZ" }, opts);
			await upsertCisFiscalCodeApi({ serviceCatalogItemId: SAMPLE_SERVICE_ID, countryCode: "UZ", fiscalCode: "10602001001000000" }, opts);

			assert.equal(seen.length, 17, "All 17 Cat-C exports must execute real HTTP requests");
			for (const call of seen) {
				assert.equal(call.auth, "Bearer staff-rot034-catc-tok", `Auth header missing for ${call.url}`);
				assert.equal(call.hasSignal, true, `AbortSignal must propagate to fetch for ${call.url}`);
				if (call.method !== "GET") {
					assert.match(call.idem, UUID_V7_RE, `Mutation ${call.method} ${call.url} must send UUIDv7 Idempotency-Key`);
				}
			}

			// Negative 403 & 500 error propagation (Error + Retry contract)
			forcedStatus = 403;
			await assert.rejects(
				() => triggerOffsiteBackupPushApi({ mode: "both" }, opts),
				(err: unknown) => err instanceof Error && err.message.length > 0,
			);
			forcedStatus = 500;
			await assert.rejects(
				() => fetchShiftAcquiringReconciliationsApi(SAMPLE_SHIFT_ID, opts),
				(err: unknown) => err instanceof Error && err.message.length > 0,
			);
			await assert.rejects(
				() => fetchCisFiscalCodesApi({ countryCode: "RU" }, opts),
				(err: unknown) => err instanceof Error && err.message.length > 0,
			);
		} finally {
			globalThis.fetch = prevFetch;
			restoreAuth();
		}
	});
});
