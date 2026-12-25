import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClinicLegalInfo, GeneralCleaningLog, SterilizationLogRecord } from "@dental/shared";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import { useAppStore } from "../../../store/appStore.js";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import { handlePrintBatchPouches } from "../autoclaveBatchPouchesPrint.js";
import { handleGenerateMonthlySterilizationLog } from "../autoclaveMonthlyJournalPrint.js";
import { printGeneralCleaningJournal } from "../generalCleaningPrintHelpers.js";
import {
	fetchLiveConsolidatedSanpinData,
	fetchLiveConsolidatedSanpinDataWithReport,
	resolveSanpinContextTimezone,
	type FetchSanpinContext,
} from "../sanpinConsolidatedFetcher.js";
import {
	exportConsolidatedCsvAction,
	printConsolidatedBinderAction,
} from "../sanpinConsolidatedPrintActions.js";
import {
	mapRawPsoRecords,
	mapRawSterilizersAndCycles,
} from "../sanpinConsolidatedMappers.js";
import { compileShiftSterilizationRecords } from "../shiftCloser/form257Compiler.js";
import { generateShiftSanpinDossierPrintHtml } from "../shiftCloser/sanpinDossierPrintHtml.js";
import { executeShiftSanpinAutoClose } from "../shiftCloser/shiftAutoCloseEngine.js";

const BANNED_FAKE_ACTORS_AND_SERIALS = [
	"SN-EUR-99824",
	"MEL-2024-9812",
	"Медсестра ЦСО",
	"Главный врач",
	"Главная медсестра",
	"Дежурный ассистент / медсестра",
	"Ассистент стоматолога",
	"Сотрудник клиники",
	"Ответственный по СанПиН",
	"NURSE-01",
	"undefined",
	"null",
] as const;

describe("SanPiN consolidated, print helpers & shiftCloser Zero-Mock + TZ + XSS", () => {
	it("resolveSanpinContextTimezone preserves Europe/Samara and rejects invalid TZ", () => {
		assert.equal(
			resolveSanpinContextTimezone({ appLogic: { clinicTimezone: "Europe/Samara" } }),
			"Europe/Samara",
		);
		assert.equal(
			resolveSanpinContextTimezone({
				appLogic: { dashboard: { clinicSettings: { profile: { timezone: "Asia/Vladivostok" } } } },
			}),
			"Asia/Vladivostok",
		);
		assert.equal(
			resolveSanpinContextTimezone({ appLogic: { clinicTimezone: "Invalid/Zone" } }),
			"Europe/Moscow",
		);
	});

	it("mapRawPsoRecords & mapRawSterilizersAndCycles drop phantom defaults and keep Europe/Samara date boundary", () => {
		const ctx: FetchSanpinContext = { appLogic: { clinicTimezone: "Europe/Samara" } };
		const pso = mapRawPsoRecords(
			[
				{
					id: "pso-1",
					isAzopyramNegative: false,
					isPhenolphthaleinNegative: false,
					isBatchApproved: false,
				},
			],
			ctx,
		);
		assert.equal(pso[0]?.isAzopyramNegative, false);
		assert.equal(pso[0]?.isPhenolphthaleinNegative, false);
		assert.equal(pso[0]?.isBatchApproved, false);
		assert.equal(pso[0]?.electronicStampVerified, false);
		assert.equal(pso[0]?.operatorStaffFullName, "");
		assert.equal(pso[0]?.operatorStaffPosition, "");

		// 2026-12-31T20:30:00Z = 2027-01-01 00:30 in Europe/Samara (+4), still 2026-12-31 in Europe/Moscow (+3)
		const samaraBoundaryIso = "2026-12-31T20:30:00Z";
		const samaraMapped = mapRawSterilizersAndCycles(
			[{ id: "eq-1", brandModel: "Autoclave X", serialNumber: "REAL-1" }],
			[
				{
					id: "cyc-1",
					autoclaveId: "eq-1",
					timestamp: samaraBoundaryIso,
					passedIndicator: false,
					status: "rejected_defect",
				},
			],
			ctx,
		);
		assert.equal(samaraMapped.form257Records[0]?.date, "2027-01-01");
		assert.equal(samaraMapped.form257Records[0]?.isCyclePassed, false);
		assert.equal(samaraMapped.form257Records[0]?.areAllPointsPassed, false);
		assert.equal(samaraMapped.form257Records[0]?.status, "rejected_defect");
		assert.equal(samaraMapped.form257Records[0]?.packsCount, 0);
		assert.equal(samaraMapped.form257Records[0]?.shelfLifeDays, 0);
		assert.equal(samaraMapped.form257Records[0]?.isHeadNurseVerified, false);
		assert.equal(samaraMapped.form257Records[0]?.operatorStaffFullName, "");
		assert.equal(samaraMapped.form257Records[0]?.actualTemperatureCelsius, 0);
		assert.equal(samaraMapped.form257Records[0]?.actualPressureBar, 0);
		assert.equal(samaraMapped.form257Records[0]?.actualExposureMinutes, 0);

		const missingEq = mapRawSterilizersAndCycles(
			[],
			[{ id: "cyc-2", timestamp: samaraBoundaryIso }],
			{ appLogic: { clinicTimezone: "Europe/Moscow" } },
		);
		assert.equal(missingEq.form257Records[0]?.date, "2026-12-31");
		assert.equal(missingEq.form257Records[0]?.sterilizerSerialNumber, "");
		assert.equal(missingEq.form257Records[0]?.isCyclePassed, false);
		assert.equal(missingEq.form257Records[0]?.status, "quarantine");
		assert.equal(JSON.stringify(missingEq).includes("SN-EUR-99824"), false);
		assert.equal(JSON.stringify(missingEq).includes("Медсестра ЦСО"), false);
	});

	it("fetchLiveConsolidatedSanpinData returns empty clinic actors when unconfigured and handles HTTP errors safely", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/sanpin/sterilization/equipments")) {
				return new Response(JSON.stringify({ message: "fail" }), { status: 500 });
			}
			if (url.includes("/api/sanpin/sterilization")) {
				return new Response(JSON.stringify({ message: "fail" }), { status: 500 });
			}
			return new Response(JSON.stringify({ message: "fail" }), { status: 503 });
		};
		try {
			const data = await fetchLiveConsolidatedSanpinData({
				appLogic: { clinicTimezone: "Europe/Samara" },
			});
			assert.equal(data.clinicInfo?.name, "");
			assert.equal(data.clinicInfo?.chiefDoctor, "");
			assert.equal(data.clinicInfo?.headNurse, "");
			assert.equal(data.clinicInfo?.inn, "");
			assert.equal(data.form257Records?.length, 0);
			assert.equal(data.psoRecords?.length, 0);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("printConsolidatedBinderAction and exportConsolidatedCsvAction warn user with exact failed section names on partial fetch failure without blocking print (8e)", async () => {
		const originalFetch = globalThis.fetch;
		const originalPrintHtml = DentePrintEngine.printHtml;
		const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const originalUrlDesc = Object.getOwnPropertyDescriptor(globalThis, "URL");
		const capturedToasts: Array<{ type: string; text: string }> = [];
		const printedHtmls: string[] = [];

		const unsubToast = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && "type" in detail) {
				capturedToasts.push({ type: String(detail.type), text: String(detail.text) });
			}
		});

		DentePrintEngine.printHtml = (html: string) => {
			printedHtmls.push(html);
			return { printed: true, method: "iframe", iframeId: "test", cleanup: () => {} };
		};

		globalThis.fetch = async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/registers/pso")) {
				return new Response(JSON.stringify({ message: "unavailable" }), { status: 503 });
			}
			if (url.includes("/api/registers/temperature-humidity/logs")) {
				throw new TypeError("Network down");
			}
			return new Response(JSON.stringify([]), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		try {
			const report = await fetchLiveConsolidatedSanpinDataWithReport({
				appLogic: { clinicTimezone: "Europe/Moscow" },
			});
			assert.equal(report.failedSections.length, 2);
			const titles = report.failedSections.map((s) => s.sectionTitleRu);
			assert.ok(titles.includes("Журнал предстерилизационной очистки"));
			assert.ok(titles.includes("Журнал микроклимата"));

			await printConsolidatedBinderAction({
				appLogic: { clinicTimezone: "Europe/Moscow" },
			});
			assert.equal(printedHtmls.length, 1, "Must still proceed to print loaded sections without blocking (8e)");
			const warningToast = capturedToasts.find((t) => t.type === "warning");
			assert.ok(warningToast, "Must emit warning toast on partial fetch failure instead of silent incomplete print");
			assert.ok(warningToast.text.includes("Журнал предстерилизационной очистки"));
			assert.ok(warningToast.text.includes("Журнал микроклимата"));
			assert.equal(warningToast.text.includes("Журнал генеральных уборок"), false);

			// CSV export on partial failure must warn instead of reporting false success
			capturedToasts.length = 0;
			Object.defineProperty(globalThis, "document", {
				value: {
					createElement: () => ({
						setAttribute: () => {},
						click: () => {},
					}),
					body: {
						appendChild: () => {},
						removeChild: () => {},
					},
				},
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "URL", {
				value: {
					createObjectURL: () => "blob:http://localhost/sanpin.csv",
					revokeObjectURL: () => {},
				},
				configurable: true,
				writable: true,
			});

			await exportConsolidatedCsvAction({
				appLogic: { clinicTimezone: "Europe/Moscow" },
			});
			const csvWarning = capturedToasts.find((t) => t.type === "warning");
			assert.ok(csvWarning, "CSV export must emit warning toast when sections fail to load");
			assert.ok(csvWarning.text.includes("Журнал предстерилизационной очистки"));
			assert.ok(csvWarning.text.includes("Журнал микроклимата"));
			assert.equal(
				capturedToasts.some((t) => t.type === "success"),
				false,
				"Must NOT emit fake success toast on partial CSV export",
			);

			// When all 7 endpoints succeed -> no warning toast
			capturedToasts.length = 0;
			globalThis.fetch = async () =>
				new Response(JSON.stringify([]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			await printConsolidatedBinderAction({
				appLogic: { clinicTimezone: "Europe/Moscow" },
			});
			assert.equal(capturedToasts.some((t) => t.type === "warning"), false);
		} finally {
			unsubToast();
			globalThis.fetch = originalFetch;
			DentePrintEngine.printHtml = originalPrintHtml;
			if (originalDocumentDesc) {
				Object.defineProperty(globalThis, "document", originalDocumentDesc);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
			if (originalUrlDesc) {
				Object.defineProperty(globalThis, "URL", originalUrlDesc);
			} else {
				Reflect.deleteProperty(globalThis, "URL");
			}
		}
	});

	it("compileShiftSterilizationRecords & executeShiftSanpinAutoClose avoid fake actors/serials and preserve Europe/Samara date", () => {
		const samaraBoundaryIso = "2026-12-31T20:30:00Z";
		const cycles = compileShiftSterilizationRecords({
			clinicTimezone: "Europe/Samara",
			referenceDate: samaraBoundaryIso,
			visitsCount: 3,
		});
		assert.equal(cycles[0]?.date, "2027-01-01");
		assert.equal(cycles[0]?.operatorStaffFullName, "");
		assert.equal(cycles[0]?.headNurseSignatureFullName, "");
		assert.equal(cycles[0]?.isHeadNurseVerified, false);
		assert.equal(JSON.stringify(cycles).includes("SN-EUR-99824"), false);
		assert.equal(cycles[0]?.sterilizerSerialNumber, "");
		assert.equal(cycles[0]?.operatorStaffPosition, "");

		const shift = executeShiftSanpinAutoClose({
			clinicTimezone: "Europe/Samara",
			referenceDate: samaraBoundaryIso,
			visitsCount: 3,
		});
		assert.equal(shift.date, "2027-01-01");
		assert.equal(shift.operatorStaffFullName, "");
		assert.equal(shift.headNurseSignatureFullName, "");
		assert.equal(JSON.stringify(shift).includes("SN-EUR-99824"), false);
		assert.equal(JSON.stringify(shift).includes("Дежурный ассистент / медсестра"), false);
		assert.equal(JSON.stringify(shift).includes("Главная медсестра / Ответственный по СанПиН"), false);
	});

	it("generateShiftSanpinDossierPrintHtml escapes XSS payloads and omits banned strings and undefined/null", () => {
		const xssClinic: ClinicLegalInfo = {
			name: '<script>alert("clinic")</script>',
			ogrn: "1027700000000",
			inn: "7700000000",
			address: '<img src=x onerror=alert("addr")>',
			chiefDoctor: '<b>Врач</b>',
			headNurse: '<svg onload=alert(1)>',
		};
		const shift = executeShiftSanpinAutoClose({
			date: "2027-01-01",
			visitsCount: 2,
			operatorStaffFullName: '<script>alert("op")</script>',
			headNurseSignatureFullName: '<script>alert("hn")</script>',
		});
		const html = generateShiftSanpinDossierPrintHtml(shift, xssClinic);
		assert.equal(html.includes("<script>"), false);
		assert.equal(html.includes("<img src=x"), false);
		assert.equal(html.includes("<svg onload"), false);
		assert.ok(html.includes("&lt;script&gt;alert(&quot;clinic&quot;)&lt;/script&gt;"));
		assert.ok(html.includes("&lt;script&gt;alert(&quot;op&quot;)&lt;/script&gt;"));
		assert.ok(html.includes("&lt;script&gt;alert(&quot;hn&quot;)&lt;/script&gt;"));
		assert.equal(html.includes("undefined"), false);
		assert.equal(html.includes("null"), false);
	});

	it("print helpers emit clean HTML without fake defaults, undefined/null, or raw XSS tags", () => {
		const captured: string[] = [];
		const originalPrintHtml = DentePrintEngine.printHtml;
		const originalBranding = useDocumentBrandingStore.getState().clinicName;
		const originalDashboard = useAppStore.getState().dashboard;

		DentePrintEngine.printHtml = (html: string) => {
			captured.push(html);
			return { printed: true, method: "iframe" };
		};
		useDocumentBrandingStore.setState({ clinicName: '<script>alert("brand")</script>' });
		useAppStore.setState({
			dashboard: {
				clinicSettings: {
					profile: {
						timezone: "Europe/Samara",
					},
				},
			} as typeof originalDashboard,
		});

		try {
			const log: SterilizationLogRecord = {
				id: "log-xss-1",
				organizationId: "org-1",
				timestamp: "2026-12-31T20:30:00Z",
				cycleNumber: 7,
				deviceName: '<script>alert("dev")</script>',
				itemsDescription: 'Набор <img src=x onerror=alert(1)>',
				packagingType: "kraft_self_seal",
				indicatorType: "class5_integrating",
				passedIndicator: false,
				temperatureCelsius: 134,
				pressureBar: 2.1,
				durationMin: 5,
				operatorName: "",
				operatorId: "",
				barcode: "BC-1",
				status: "failed",
				createdAt: "2026-12-31T20:30:00Z",
			};
			handlePrintBatchPouches(log, 1);
			const pouchHtml = captured.at(-1) ?? "";
			assert.equal(pouchHtml.includes("<script>"), false);
			assert.equal(pouchHtml.includes("<img src=x"), false);
			assert.ok(pouchHtml.includes("2027-01-01"), "Europe/Samara date boundary must be preserved");
			for (const banned of BANNED_FAKE_ACTORS_AND_SERIALS) {
				assert.equal(pouchHtml.includes(banned), false, `pouchHtml leaked banned text: ${banned}`);
			}

			handleGenerateMonthlySterilizationLog("dev-1", [
				{ id: "dev-1", brandModelRu: "Autoclave Real", serialNumber: "REAL-SERIAL-42", isOperational: true },
			]);
			const monthlyHtml = captured.at(-1) ?? "";
			assert.ok(monthlyHtml.includes("REAL-SERIAL-42"));
			assert.equal(monthlyHtml.includes("MEL-2024-9812"), false);
			assert.equal(monthlyHtml.includes("Ответственный по СанПиН"), false);
			assert.equal(monthlyHtml.includes("Сотрудник клиники"), false);
			assert.equal(monthlyHtml.includes("undefined"), false);
			assert.equal(monthlyHtml.includes("null"), false);

			const cleaningLogs: GeneralCleaningLog[] = [
				{
					id: "cl-1",
					organizationId: "org-1",
					roomName: "Кабинет 1",
					cleaningType: "general",
					scheduledDate: "2027-01-01",
					actualDateTime: "2027-01-01T08:00:00Z",
					disinfectantName: "Аламинол",
					applicationMethod: "double_wiping",
					status: "completed",
					createdAt: "2027-01-01T08:00:00Z",
				},
			];
			printGeneralCleaningJournal(cleaningLogs, {});
			const cleaningHtml = captured.at(-1) ?? "";
			assert.equal(cleaningHtml.includes("Ассистент стоматолога"), false);
			assert.equal(cleaningHtml.includes("Стоматологическая клиника"), false);
			// Static signature label "Главный врач клиники:" comes from packages/shared journalReportsHtml.ts (stop-zone).
			assert.equal(cleaningHtml.includes("/ Главный врач /"), false);
			assert.equal(cleaningHtml.includes("/ Главная медсестра /"), false);
			assert.equal(cleaningHtml.includes("Главная медсестра"), false);
			assert.equal(cleaningHtml.includes("undefined"), false);
			assert.equal(cleaningHtml.includes("null"), false);
		} finally {
			DentePrintEngine.printHtml = originalPrintHtml;
			useDocumentBrandingStore.setState({ clinicName: originalBranding });
			useAppStore.setState({ dashboard: originalDashboard });
		}
	});
});
