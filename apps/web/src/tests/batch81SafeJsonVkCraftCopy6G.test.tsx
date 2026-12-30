/**
 * Batch81 6G regression test:
 * 1. Single SSOT `safeReadJsonRecord` / `toPlainRecordOrNull` in `lib/apiResponseHandler.ts`,
 *    reused by `documentsApi.ts` and `documentsApiClient.ts` without silent catches.
 * 2. `VkChannelPanel` & `connectVkBotCommunity` handle `isEnabled: false` honestly
 *    ("Проверено (выключено)" / "Отключено", neutral tone — never green "Подключено").
 * 3. Remaining 6 "крафт-пакет" UI strings replaced with sterilization packaging terms
 *    while keeping internal IDs/SKUs (`kraft_*`, `sterilization_tray_kraft`, `breach_kraft_batch`).
 * 4. `DoctorPrescriptions107Card` renders calm heading "Важные ограничения:"
 *    and preserves `overdoseWarning` content intact.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	safeReadJsonRecord,
	toPlainRecordOrNull,
} from "../lib/apiResponseHandler";
import { clientLogger } from "../services/logging/clientLogger";
import { createClinicDocumentResult } from "../services/documentsApi";
import {
	createPatientConsentMutationApi,
	postDocumentMutation,
	postPepDocumentSignature,
} from "../components/documents/services/documentsApiClient";
import {
	resolveVkConnectionBadgeState,
	VkChannelPanel,
} from "../features/settings-onboarding/sections/integrations/VkChannelPanel";
import { connectVkBotCommunity } from "../features/settings-onboarding/sections/integrations/integrationsApi";
import { STERILIZATION_PACKAGING } from "../components/sanpin/sanpinCatalogData";
import { useSanPinPrintExport } from "../components/sanpin/journalModules/useSanPinPrintExport";
import { STERILIZATION_KIT_PACKAGE } from "../components/inventory/packageWriteoff/packageWriteoffPresetsSurgery";
import { DANGEROUS_ACTIONS_REGISTRY } from "../components/common/foolproofDangerGuard";
import { humanizeRussianError } from "../components/common/humanizeRussianError";
import { ASSISTANT_TRACK_STEPS } from "../components/workspace/trainingTourModules/tracks/assistantTrack";
import { DoctorPrescriptions107Card } from "../components/settings/doctor/DoctorPrescriptions107Card";

const originalFetch = globalThis.fetch;
const originalWarn = clientLogger.warn.bind(clientLogger);

afterEach(() => {
	globalThis.fetch = originalFetch;
	clientLogger.warn = originalWarn;
});

describe("Batch81 — safeReadJsonRecord SSOT, VK isEnabled=false, sterilization packaging & calm copy", () => {
	it("1. safeReadJsonRecord & toPlainRecordOrNull enforce null on empty/non-object/malformed JSON and log warnings", async () => {
		const warnings: Array<{ message: string; contextModule: string | undefined }> = [];
		clientLogger.warn = (message, data, context) => {
			warnings.push({ message, contextModule: context?.module });
			return originalWarn(message, data, context);
		};

		assert.equal(toPlainRecordOrNull(null), null);
		assert.equal(toPlainRecordOrNull([1, 2]), null);
		assert.equal(toPlainRecordOrNull("text"), null);
		assert.equal(toPlainRecordOrNull(42), null);
		assert.deepEqual(toPlainRecordOrNull({ ok: true, id: "doc-1" }), {
			ok: true,
			id: "doc-1",
		});

		const empty204Res = new Response(null, { status: 204 });
		assert.equal(await safeReadJsonRecord(empty204Res, "testModule"), null);
		assert.equal(warnings.length, 0);

		const whitespaceRes = new Response("   ", { status: 200 });
		assert.equal(await safeReadJsonRecord(whitespaceRes, "testModule"), null);
		assert.equal(warnings.length, 0);

		const arrayRes = new Response("[1,2,3]", { status: 200 });
		assert.equal(await safeReadJsonRecord(arrayRes, "testModule"), null);
		assert.equal(warnings.length, 0);

		const validRes = new Response('{"data":{"id":"doc-9"}}', { status: 200 });
		assert.deepEqual(await safeReadJsonRecord(validRes, "testModule"), {
			data: { id: "doc-9" },
		});

		const brokenRes = new Response('{"broken":', { status: 502 });
		assert.equal(await safeReadJsonRecord(brokenRes, "customMod"), null);
		assert.equal(warnings.length, 1);
		assert.ok(warnings[0]?.message.includes("[customMod]"));
		assert.equal(warnings[0]?.contextModule, "customMod");

		// Rejecting text() stream must also return null and log warning without throwing
		const failedStreamRes = new Response("ok", { status: 200 });
		Object.defineProperty(failedStreamRes, "text", {
			value: async () => {
				throw new Error("stream aborted");
			},
		});
		assert.equal(await safeReadJsonRecord(failedStreamRes, "streamMod"), null);
		assert.equal(warnings.length, 2);
		assert.ok(warnings[1]?.message.includes("[streamMod]"));
	});

	it("2. documentsApi and documentsApiClient reuse safeReadJsonRecord SSOT with module context and envelope unwrap", async () => {
		const loggedModules: string[] = [];
		clientLogger.warn = (message, data, context) => {
			if (context?.module) loggedModules.push(context.module);
			return originalWarn(message, data, context);
		};

		globalThis.fetch = (async () =>
			new Response('{"data":{"id":"doc-42"}}', {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		const created = await createClinicDocumentResult({
			patientId: "pat-1",
			kind: "informed_consent",
		});
		assert.equal(created.ok, true);
		assert.deepEqual(created.data, { id: "doc-42" });

		const posted = await postDocumentMutation("/api/documents/doc-42/issue", {});
		assert.equal(posted.ok, true);
		assert.deepEqual(posted.data, { id: "doc-42" });

		globalThis.fetch = (async () =>
			new Response("<html>502 Bad Gateway</html>", {
				status: 502,
				headers: { "Content-Type": "text/html" },
			})) as typeof fetch;

		const failedDoc = await createClinicDocumentResult({
			patientId: "pat-1",
			kind: "informed_consent",
		});
		assert.equal(failedDoc.ok, false);
		assert.equal(failedDoc.status, 502);
		assert.equal(failedDoc.raw, null);
		assert.equal(failedDoc.data, null);
		assert.ok(loggedModules.includes("documentsApi"));

		const failedConsent = await createPatientConsentMutationApi("pat-1", {
			kind: "informed_consent",
		});
		assert.equal(failedConsent.ok, false);
		assert.equal(failedConsent.status, 502);
		assert.equal(failedConsent.raw, null);
		assert.ok(loggedModules.includes("documentsApiClient"));

		globalThis.fetch = (async () =>
			new Response("{invalid", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		const sig = await postPepDocumentSignature("doc-42", { mode: "pep" });
		assert.deepEqual(sig, {});
		assert.ok(loggedModules.filter((m) => m === "documentsApiClient").length >= 2);
	});

	it("3. resolveVkConnectionBadgeState & connectVkBotCommunity handle isEnabled=false honestly", async () => {
		const verifiedDisabled = resolveVkConnectionBadgeState({
			configured: true,
			isEnabled: false,
			isLoadingSettings: false,
			hasVerifiedProbe: true,
			probeFailed: false,
		});
		assert.equal(verifiedDisabled.label, "Проверено (выключено)");
		assert.equal(verifiedDisabled.tone, "neutral");

		const unverifiedDisabled = resolveVkConnectionBadgeState({
			configured: true,
			isEnabled: false,
			isLoadingSettings: false,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(unverifiedDisabled.label, "Отключено");
		assert.equal(unverifiedDisabled.tone, "neutral");

		const failedDisabled = resolveVkConnectionBadgeState({
			configured: true,
			isEnabled: false,
			isLoadingSettings: false,
			hasVerifiedProbe: true,
			probeFailed: true,
		});
		assert.equal(failedDisabled.label, "Ошибка проверки");
		assert.equal(failedDisabled.tone, "danger");

		const loadingDisabled = resolveVkConnectionBadgeState({
			configured: false,
			isEnabled: false,
			isLoadingSettings: true,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(loadingDisabled.label, "Загружаем");
		assert.equal(loadingDisabled.tone, "neutral");

		const unconfiguredDisabled = resolveVkConnectionBadgeState({
			configured: false,
			isEnabled: false,
			isLoadingSettings: false,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(unconfiguredDisabled.label, "Не подключено");
		assert.equal(unconfiguredDisabled.tone, "neutral");

		const enabledVerified = resolveVkConnectionBadgeState({
			configured: true,
			isEnabled: true,
			isLoadingSettings: false,
			hasVerifiedProbe: true,
			probeFailed: false,
		});
		assert.equal(enabledVerified.label, "Подключено");
		assert.equal(enabledVerified.tone, "success");

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					ok: true,
					group: { id: 123, name: "Тест клиника" },
					webhookUrl: "https://crm.example/api/public/org/vk/webhook",
					isEnabled: false,
					isActive: false,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const connectDisabled = await connectVkBotCommunity({
			groupId: "123",
			groupToken: "KEEP_EXISTING",
			isEnabled: false,
		});
		assert.equal(connectDisabled.isEnabled, false);
		assert.equal(connectDisabled.isActive, false);

		// Backward compatibility when older API omits isEnabled/isActive
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					ok: true,
					group: { id: 123, name: "Тест клиника" },
					webhookUrl: "https://crm.example/api/public/org/vk/webhook",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;
		const connectLegacy = await connectVkBotCommunity({
			groupId: "123",
			groupToken: "KEEP_EXISTING",
		});
		assert.equal(connectLegacy.isEnabled, undefined);

		const ssrHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: new QueryClient() },
				React.createElement(VkChannelPanel, {
					publicWebhookBaseUrl: "https://crm.example",
				}),
			),
		);
		assert.ok(ssrHtml.includes('data-testid="vk-connection-status-badge"'));
		assert.equal(ssrHtml.includes(">Подключено<"), false);
	});

	it("4. purges residual крафт-пакет UI strings across 6 modules while keeping internal IDs/SKUs", async () => {
		assert.equal(STERILIZATION_PACKAGING.length, 4);
		assert.equal(
			STERILIZATION_PACKAGING.some((p) => p.title.toLowerCase().includes("крафт")),
			false,
		);
		assert.equal(STERILIZATION_PACKAGING[0]?.id, "kraft_100x200");
		assert.equal(STERILIZATION_PACKAGING[0]?.shelfLifeDays, 50);

		assert.equal(STERILIZATION_KIT_PACKAGE.description.toLowerCase().includes("крафт"), false);
		assert.ok(STERILIZATION_KIT_PACKAGE.description.includes("стерилизационной упаковке"));
		const trayItem = STERILIZATION_KIT_PACKAGE.items.find(
			(item) => item.id === "sterilization_tray_kraft",
		);
		assert.ok(trayItem);
		assert.equal(trayItem.sku, "STER-TRAY-01");
		assert.equal(trayItem.nameRu.toLowerCase().includes("крафт"), false);
		assert.ok(trayItem.nameRu.includes("стерилизационная упаковка 5 класса"));

		const breachDef = DANGEROUS_ACTIONS_REGISTRY.breach_kraft_batch;
		assert.equal(breachDef.requiresExplicitCheckbox, true);
		assert.equal(breachDef.dangerSeverity, "critical");
		const breachText = [
			breachDef.titleRu,
			breachDef.descriptionRu,
			breachDef.cancelButtonLabelRu,
			...breachDef.consequencesRu,
		].join(" ");
		assert.equal(breachText.toLowerCase().includes("крафт"), false);
		assert.equal(breachText.includes("Внимание!"), false);
		assert.equal(breachText.includes("ПСО"), false);

		const humanized = humanizeRussianError(new Error("kraft package expired"));
		assert.equal(humanized.titleRu, "Стерилизационная упаковка не прошла проверку");
		assert.equal(
			`${humanized.titleRu} ${humanized.descriptionRu} ${humanized.actionAdviceRu}`
				.toLowerCase()
				.includes("крафт"),
			false,
		);
		assert.ok(humanized.actionAdviceRu.includes("стерилизацию"));

		const step3 = ASSISTANT_TRACK_STEPS.find((s) => s.id === "assistant_sterilization_batch");
		assert.ok(step3);
		assert.equal(step3.clinicalTip.toLowerCase().includes("крафт"), false);
		assert.equal(step3.clinicalTip.toLowerCase().includes("батч"), false);
		assert.ok(step3.clinicalTip.includes("партиями"));

		// Verify real CSV export header via useSanPinPrintExport
		const capturedBlobs: Blob[] = [];
		const origCreateObjectURL = URL.createObjectURL;
		const origRevokeObjectURL = URL.revokeObjectURL;
		const origDocument = globalThis.document;
		URL.createObjectURL = (obj: Blob | MediaSource) => {
			if (obj instanceof Blob) capturedBlobs.push(obj);
			return "blob:test-sanpin";
		};
		URL.revokeObjectURL = () => {};
		const fakeLink = {
			href: "",
			parentNode: { removeChild: () => {} },
			setAttribute: () => {},
			click: () => {},
		};
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => fakeLink,
				body: { appendChild: () => {} },
			},
		});
		try {
			const exporter = useSanPinPrintExport("all", [], [], "Europe/Moscow");
			exporter.handleExportCsv();
			const blob = capturedBlobs[0];
			assert.ok(blob);
			const csvText = await blob.text();
			assert.ok(csvText.includes("Стерилизационная упаковка"));
			assert.equal(csvText.toLowerCase().includes("крафт-пакет"), false);
		} finally {
			URL.createObjectURL = origCreateObjectURL;
			URL.revokeObjectURL = origRevokeObjectURL;
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: origDocument,
			});
		}
	});

	it("5. DoctorPrescriptions107Card displays calm heading Важные ограничения: and keeps overdoseWarning", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorPrescriptions107Card, {
				currentMed: {
					id: "test_med",
					tradeName: "Нимесулид",
					mnn: "Нимесулид",
					category: "nsaid",
					rpLatin: "Rp.: Nimesulidi 0,1\nD.S. По 1 таб.",
					maxDailyDose: "200 мг/сут",
					maxDurationDays: 5,
					overdoseWarning: "Не сочетать с другими НПВП.",
				},
				onCopyLatin: () => {},
			}),
		);
		assert.ok(html.includes("Важные ограничения:"));
		assert.equal(html.includes("Защита от передозировки и риски:"), false);
		assert.ok(html.includes("Не сочетать с другими НПВП."));
		assert.ok(html.includes("200 мг/сут"));
		assert.ok(html.includes("Rp.: Nimesulidi 0,1"));

		const fallbackHtml = renderToStaticMarkup(
			React.createElement(DoctorPrescriptions107Card, {
				currentMed: {
					id: "test_med_2",
					tradeName: "Амоксициллин",
					mnn: "Амоксициллин",
					category: "antibiotic",
					rpLatin: "Rp.: Amoxicillini 0,5",
					maxDailyDose: "1500 мг/сут",
					maxDurationDays: 7,
					overdoseWarning: "",
				},
				onCopyLatin: () => {},
			}),
		);
		assert.ok(fallbackHtml.includes("Не превышать рекомендованную дозировку. Принимать после еды."));
	});
});
