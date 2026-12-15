/**
 * H-5B / W06C — 6G Behavioral Tests for Error-Handling, Logging & Null-Guard Fallbacks.
 * Zero mocks on SUT, zero type casts, verifies real clientLogger emissions and fallback contracts.
 */

import assert from "node:assert/strict";
import test, { afterEach, describe } from "node:test";
import {
	DEFAULT_WORKPLACE_CHAIR_PALETTE,
	WORKPLACE_CHAIR_PALETTES,
	getWorkplaceChairPalette,
} from "@dental/shared";
import {
	WIDGET_LOAD_ERROR_MESSAGE,
	parseWidgetListPayload,
} from "../components/analytics/analyticsWidgetModules/widgetFetchUtils";
import { toggleTheme } from "../components/appLayout/topBarModules/themeToggleHelper";
import { uploadImagingScanChunked } from "../components/imaging/upload/chunkedImagingUpload";
import { submitMdlpBarcodeScan } from "../components/mdlp/mdlpApiClient";
import { submitAutoJoinPin } from "../components/network/lanQrModal/lanConnectionHelpers";
import { getChemicalIndicatorDefinition } from "../components/sanpin/kraft/kraftIndicatorPresets";
import {
	getKraftMaterialDefinition,
	getKraftSizeDefinition,
} from "../components/sanpin/kraft/kraftPopularPresets";
import { getDentalToolSetDefinition } from "../components/sanpin/kraft/kraftToolSetsCatalog";
import { resolveAutoclaveRegime } from "../components/sanpin/retroactiveSanpin/retroactiveDisinfectionMatcher";
import { validateSterilizationCycleParameters } from "../components/sanpin/sanpinCatalogData";
import { createDailyShiftCycles } from "../components/sanpin/sterilization/generators/dailyShiftCycles";
import { generateDayCycles } from "../components/sanpin/sterilization/generators/monthlyCyclesGenerator";
import { getMedicalWasteClass } from "../components/sanpin/waste/medicalWasteClassesData";
import { getDecontaminationMethod } from "../components/sanpin/waste/medicalWasteDecontaminationData";
import { getMedicalWastePackaging } from "../components/sanpin/waste/medicalWastePackagingData";
import { getWasteStorageLocation } from "../components/sanpin/waste/medicalWasteStorageData";
import { detectAuditAnomalies } from "../components/security/auditTrail/anomalyDetector";
import { moveStageItem } from "../components/treatment-plans/reorderEngine/stageItemOperations";
import type { TreatmentPlanStage } from "../components/treatment-plans/types/index";
import { extractFromTreatmentLines } from "../components/visit/workflowModules/diaryParserPriorities";
import { detectClinicNetworkMode } from "../lib/omniPlatform/environmentDetector";
import { shareClinicalDocumentMobile } from "../native/mobile/shareAndDeepLinkBridge";
import { clientLogger, type ClientLogEntry } from "../services/logging/clientLogger.js";

const originalFetch = globalThis.fetch;
const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function captureLogs(): { entries: ClientLogEntry[]; stop: () => void } {
	const entries: ClientLogEntry[] = [];
	const unsubscribe = clientLogger.subscribeLogs((entry) => {
		entries.push(entry);
	});
	return { entries, stop: unsubscribe };
}

function restoreGlobalProperty(name: "document" | "localStorage" | "navigator", desc: PropertyDescriptor | undefined): void {
	if (desc) {
		Object.defineProperty(globalThis, name, desc);
	} else {
		Reflect.deleteProperty(globalThis, name);
	}
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	restoreGlobalProperty("document", originalDocumentDescriptor);
	restoreGlobalProperty("localStorage", originalLocalStorageDescriptor);
	restoreGlobalProperty("navigator", originalNavigatorDescriptor);
});

describe("H-5B / W06C 6G Guard & Error-Handling Contracts", () => {
	test("getWorkplaceChairPalette resolves canonical palettes and defaults safely without !", () => {
		assert.deepEqual(getWorkplaceChairPalette(""), DEFAULT_WORKPLACE_CHAIR_PALETTE);
		assert.equal(getWorkplaceChairPalette("SAND").id, 9);
		assert.equal(getWorkplaceChairPalette("lavender").id, 1);

		const negativeFallback = getWorkplaceChairPalette(-7);
		assert.ok(WORKPLACE_CHAIR_PALETTES.some((p) => p.id === negativeFallback.id));

		const unknownHash = getWorkplaceChairPalette("cabinet-alpha-99");
		assert.ok(WORKPLACE_CHAIR_PALETTES.some((p) => p.id === unknownHash.id));
	});

	test("parseWidgetListPayload logs malformed JSON and returns explicit error state on HTTP/empty failures", () => {
		const logCapture = captureLogs();
		try {
			const malformed = parseWidgetListPayload(200, "{broken-json", (row) => row);
			assert.deepEqual(malformed, { ok: false, message: WIDGET_LOAD_ERROR_MESSAGE });
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("Failed to parse analytics widget payload"),
				),
				"Malformed JSON must emit structured clientLogger warning",
			);

			assert.deepEqual(parseWidgetListPayload(503, "[]", (row) => row), {
				ok: false,
				message: WIDGET_LOAD_ERROR_MESSAGE,
			});
			assert.deepEqual(parseWidgetListPayload(200, "   ", (row) => row), {
				ok: false,
				message: WIDGET_LOAD_ERROR_MESSAGE,
			});

			const valid = parseWidgetListPayload(200, JSON.stringify({ data: [{ id: "w-1" }, "ignored"] }), (row) => ({
				id: String(row.id),
			}));
			assert.deepEqual(valid, { ok: true, items: [{ id: "w-1" }] });
		} finally {
			logCapture.stop();
		}
	});

	test("toggleTheme flips DOM theme attributes and logs warning if localStorage throws", () => {
		const docAttrs = new Map<string, string>();
		const bodyAttrs = new Map<string, string>();
		const docClasses = new Set<string>(["light"]);
		const bodyClasses = new Set<string>(["light"]);

		const makeClassList = (set: Set<string>) => ({
			contains: (cls: string) => set.has(cls),
			add: (cls: string) => {
				set.add(cls);
			},
			remove: (cls: string) => {
				set.delete(cls);
			},
		});

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				documentElement: {
					classList: makeClassList(docClasses),
					getAttribute: (k: string) => docAttrs.get(k) ?? null,
					setAttribute: (k: string, v: string) => {
						docAttrs.set(k, v);
					},
				},
				body: {
					classList: makeClassList(bodyClasses),
					setAttribute: (k: string, v: string) => {
						bodyAttrs.set(k, v);
					},
				},
			},
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				setItem: () => {
					throw new Error("QuotaExceededError");
				},
			},
		});

		const logCapture = captureLogs();
		try {
			toggleTheme();
			assert.equal(docAttrs.get("data-theme"), "dark");
			assert.equal(bodyAttrs.get("data-theme"), "dark");
			assert.ok(docClasses.has("dark"));
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("Failed to persist theme preference"),
				),
				"Storage write failure must emit clientLogger warning",
			);
		} finally {
			logCapture.stop();
		}
	});

	test("submitMdlpBarcodeScan logs network failure and returns explicit { success: false, error }", async () => {
		globalThis.fetch = async () => {
			throw new Error("ECONNREFUSED 127.0.0.1");
		};

		const logCapture = captureLogs();
		try {
			const res = await submitMdlpBarcodeScan("010460000000000021test");
			assert.equal(res.success, false);
			assert.equal(res.error, "ECONNREFUSED 127.0.0.1");
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("submitMdlpBarcodeScan failed"),
				),
			);
		} finally {
			logCapture.stop();
		}
	});

	test("uploadImagingScanChunked logs init failure and returns error without throwing", async () => {
		globalThis.fetch = async () => {
			throw new Error("Chunk init offline");
		};
		const file = new File([new Uint8Array([1, 2, 3, 4])], "cbct_test.dcm", {
			type: "application/dicom",
		});

		const logCapture = captureLogs();
		try {
			const res = await uploadImagingScanChunked({
				file,
				patientId: "pat-1",
				kind: "cbct",
				title: "Тест КТ",
			});
			assert.equal(res.success, false);
			assert.equal(res.error, "Chunk init offline");
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("Failed to initialize chunked upload"),
				),
			);
		} finally {
			logCapture.stop();
		}
	});

	test("submitAutoJoinPin logs non-JSON error payload and surfaces HTTP status + detail", async () => {
		globalThis.fetch = async () =>
			new Response("<html>Bad Gateway</html>", {
				status: 502,
				headers: { "Content-Type": "text/html" },
			});

		const logCapture = captureLogs();
		try {
			const res = await submitAutoJoinPin("https://192.168.1.10:4443", "123456", "doctor");
			assert.equal(res.ok, false);
			assert.ok(res.message?.includes("502"));
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("Auto-join response JSON parse failed"),
				),
			);
		} finally {
			logCapture.stop();
		}
	});

	test("detectClinicNetworkMode handles unreachable probes cleanly and logs debug diagnostics", async () => {
		globalThis.fetch = async () => {
			throw new Error("Network timeout");
		};

		const logCapture = captureLogs();
		try {
			const res = await detectClinicNetworkMode({
				navigatorOnlineOverride: true,
				lanOrigin: "https://192.168.1.50:4443",
				cloudOrigin: "https://cloud.example.invalid",
				timeoutMs: 300,
			});
			assert.equal(res.mode, "offline");
			assert.equal(res.lanReachable, false);
			assert.equal(res.cloudReachable, false);
			assert.equal(res.activeOrigin, null);
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "DEBUG" && e.message.includes("Origin health probe failed"),
				),
			);
		} finally {
			logCapture.stop();
		}
	});

	test("shareClinicalDocumentMobile handles AbortError vs share failure fallback with logging", async () => {
		const abortErr = Object.assign(new Error("User cancelled"), { name: "AbortError" });
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				share: async () => {
					throw abortErr;
				},
			},
		});

		const logCapture = captureLogs();
		try {
			const aborted = await shareClinicalDocumentMobile({
				title: "Справка КНД 1151156",
				url: "https://clinic.local/doc/1",
			});
			assert.equal(aborted.success, false);
			assert.equal(aborted.sharedVia, "native_share");
			assert.ok(aborted.error?.includes("отменена"));

			let copiedText = "";
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					share: async () => {
						throw new Error("Share sheet unavailable");
					},
					clipboard: {
						writeText: async (text: string) => {
							copiedText = text;
						},
					},
				},
			});

			const fallbackRes = await shareClinicalDocumentMobile({
				title: "План лечения",
				text: "Этап 1",
				url: "https://clinic.local/plan/1",
				fallbackMessenger: "clipboard",
			});
			assert.equal(fallbackRes.success, true);
			assert.equal(fallbackRes.sharedVia, "clipboard");
			assert.ok(copiedText.includes("План лечения"));
			assert.ok(
				logCapture.entries.some(
					(e) => e.level === "WARN" && e.message.includes("navigator.share failed"),
				),
			);
		} finally {
			logCapture.stop();
		}
	});

	test("SanPiN catalog helpers, generators and cycle validator work safely without !", () => {
		assert.equal(getChemicalIndicatorDefinition("unknown").id, "vinar_steritest_4");
		assert.equal(getDentalToolSetDefinition("unknown").id, "set_therapeutic_tray");
		assert.equal(getKraftMaterialDefinition("paper_self_seal_single").id, "paper_self_seal_single");
		assert.equal(getKraftSizeDefinition("size_100x200").id, "size_100x200");
		assert.equal(resolveAutoclaveRegime("steam_134_5min").id, "steam_134_5min");
		assert.equal(getMedicalWasteClass("class_B").id, "class_B");
		assert.equal(getDecontaminationMethod("physical_autoclave_134").id, "physical_autoclave_134");
		assert.equal(getMedicalWastePackaging("yellow_bag").id, "yellow_bag");
		assert.equal(getWasteStorageLocation("cabinet_room_temp").id, "cabinet_room_temp");

		const invalidCycle = validateSterilizationCycleParameters("standard_134", 120, 2.1, 5);
		assert.equal(invalidCycle.valid, false);
		const unknownCycle = validateSterilizationCycleParameters("custom_unknown_regime", 134, 2.1, 5);
		assert.equal(unknownCycle.valid, true);

		const daily = createDailyShiftCycles("2026-12-15", "Иванова А.В.");
		assert.equal(daily.length, 3);
		const monthlyDay = generateDayCycles(2026, 12, 0, "2026-12-15", "Петрова О.Н.", 1, 1);
		assert.equal(monthlyDay.length, 3);
	});

	test("Treatment plan stage reorder, audit burst detector and diary parser work without !", () => {
		const stages: TreatmentPlanStage[] = [
			{
				id: "st-1",
				stageNumber: 1,
				stageKind: "stage_1_therapy",
				title: "Терапия",
				subtitle: "Этап 1",
				items: [
					{
						id: "it-1",
						name: "Лечение кариеса",
						priceRub: 4800,
						unitPriceRub: 4800,
						discountRub: 0,
						quantity: 1,
						stageKind: "stage_1_therapy",
						isCompleted: false,
					},
				],
				totalRub: 4800,
				totalKopecks: 480000,
				estimatedVisits: 1,
				estimatedWeeks: 1,
			},
			{
				id: "st-2",
				stageNumber: 2,
				stageKind: "stage_2_surgery",
				title: "Хирургия",
				subtitle: "Этап 2",
				items: [],
				totalRub: 0,
				totalKopecks: 0,
				estimatedVisits: 1,
				estimatedWeeks: 2,
			},
		];

		const moved = moveStageItem(stages, "it-1", 2);
		assert.equal(moved[0]?.items.length, 0);
		assert.equal(moved[1]?.items.length, 1);
		assert.equal(moved[1]?.items[0]?.phase, 2);

		const missingMove = moveStageItem(stages, "missing-id", 2);
		assert.equal(missingMove[0]?.items.length, 1);

		const parsed = extractFromTreatmentLines("Выполнено: A16.07.002 Пломба, 2 шт. — 4500 ₽");
		assert.ok(parsed && parsed.length === 1);
		assert.equal(parsed[0]?.quantity, 2);
		assert.equal(parsed[0]?.totalRub, 9000);

		const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0);
		const burstEntries = Array.from({ length: 4 }, (_, idx) => ({
			id: `e-${idx}`,
			timestamp: new Date(nowMs + idx * 1000).toISOString(),
			eventType: "view_patient_card" as const,
			status: "success" as const,
			actor: { userId: "u-1", fullName: "Тест", role: "doctor", ipAddress: "127.0.0.1" },
			entity: { entityType: "patient" as const, entityId: `p-${idx}` },
			payload: { actionDescriptionRu: "Открыта карта" },
			previousHash: idx === 0 ? "0" : `h-${idx - 1}`,
			currentHash: `h-${idx}`,
		}));

		const anomalies = detectAuditAnomalies(burstEntries, { burstRequestThreshold: 3, burstWindowSeconds: 30 });
		assert.ok(anomalies.some((a) => a.code === "HIGH_FREQUENCY_BURST"));
	});
});
