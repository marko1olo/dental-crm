import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import { useAppStore } from "../../../store/appStore.js";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import { handleGenerateMonthlySterilizationLog } from "../autoclaveMonthlyJournalPrint.js";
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
import { mapRawSterilizersAndCycles } from "../sanpinConsolidatedMappers.js";

describe("SanPiN consolidated & print helpers Zero-Mock + TZ + XSS", () => {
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

	it("mapRawSterilizersAndCycles drops phantom defaults and keeps Europe/Samara date boundary", () => {
		const ctx: FetchSanpinContext = { appLogic: { clinicTimezone: "Europe/Samara" } };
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
		assert.equal(samaraMapped.form257Records[0]?.status, "rejected_defect");
		assert.equal(samaraMapped.form257Records[0]?.operatorStaffFullName, "");
		assert.equal(samaraMapped.form257Records[0]?.actualTemperatureCelsius, 0);

		const missingEq = mapRawSterilizersAndCycles(
			[],
			[{ id: "cyc-2", timestamp: samaraBoundaryIso }],
			{ appLogic: { clinicTimezone: "Europe/Moscow" } },
		);
		assert.equal(missingEq.form257Records[0]?.date, "2026-12-31");
		assert.equal(missingEq.form257Records[0]?.status, "quarantine");
		assert.equal(JSON.stringify(missingEq).includes("SN-EUR-99824"), false);
		assert.equal(JSON.stringify(missingEq).includes("Медсестра ЦСО"), false);
	});

	it("fetchLiveConsolidatedSanpinData returns empty clinic actors when unconfigured and handles HTTP errors safely", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = async () => new Response(JSON.stringify({ message: "fail" }), { status: 500 });
		try {
			const data = await fetchLiveConsolidatedSanpinData({
				appLogic: { clinicTimezone: "Europe/Samara" },
			});
			assert.equal(data.clinicInfo?.name, "");
			assert.equal(data.clinicInfo?.chiefDoctor, "");
			assert.equal(data.clinicInfo?.headNurse, "");
			assert.equal(data.form257Records?.length, 0);
			assert.equal(data.sterilizerEquipments?.length, 0);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("printConsolidatedBinderAction and exportConsolidatedCsvAction warn user with exact failed section names on partial fetch failure", async () => {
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
			if (url.includes("/api/sanpin/sterilization/equipments")) {
				return new Response(JSON.stringify({ message: "unavailable" }), { status: 503 });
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
			assert.equal(report.failedSections.length, 1);
			assert.equal(report.failedSections[0]?.sectionTitleRu, "Оборудование стерилизации");

			await printConsolidatedBinderAction({
				appLogic: { clinicTimezone: "Europe/Moscow" },
			});
			assert.equal(printedHtmls.length, 1);
			const warningToast = capturedToasts.find((t) => t.type === "warning");
			assert.ok(warningToast);
			assert.ok(warningToast.text.includes("Оборудование стерилизации"));

			capturedToasts.length = 0;
			Object.defineProperty(globalThis, "document", {
				value: {
					createElement: () => ({ setAttribute: () => {}, click: () => {} }),
					body: { appendChild: () => {}, removeChild: () => {} },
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
			assert.ok(csvWarning);
			assert.equal(capturedToasts.some((t) => t.type === "success"), false);
		} finally {
			unsubToast();
			globalThis.fetch = originalFetch;
			DentePrintEngine.printHtml = originalPrintHtml;
			if (originalDocumentDesc) Object.defineProperty(globalThis, "document", originalDocumentDesc);
			else Reflect.deleteProperty(globalThis, "document");
			if (originalUrlDesc) Object.defineProperty(globalThis, "URL", originalUrlDesc);
			else Reflect.deleteProperty(globalThis, "URL");
		}
	});

	it("handleGenerateMonthlySterilizationLog prints only real records without synthetic daily rows or DEFAULT_CLINIC_LEGAL", () => {
		const captured: string[] = [];
		const originalPrintHtml = DentePrintEngine.printHtml;
		const originalBranding = useDocumentBrandingStore.getState();
		const originalDashboard = useAppStore.getState().dashboard;

		DentePrintEngine.printHtml = (html: string) => {
			captured.push(html);
			return { printed: true, method: "iframe" };
		};
		useDocumentBrandingStore.setState({ clinicName: "", clinicLegalName: "", clinicInn: "", clinicOgrn: "", clinicAddress: "" });
		useAppStore.setState({
			dashboard: { clinicSettings: { profile: { timezone: "Europe/Samara" } } } as typeof originalDashboard,
		});

		try {
			handleGenerateMonthlySterilizationLog("dev-1", [], []);
			const emptyHtml = captured.at(-1) ?? "";
			assert.ok(emptyHtml.includes("Записи циклов стерилизации отсутствуют"));
			assert.equal(emptyHtml.includes("auto-20"), false, "Must NOT synthesize fake daily rows");
			assert.equal(emptyHtml.includes("undefined"), false);
			assert.equal(emptyHtml.includes("null"), false);
		} finally {
			DentePrintEngine.printHtml = originalPrintHtml;
			useDocumentBrandingStore.setState({
				clinicName: originalBranding.clinicName,
				clinicLegalName: originalBranding.clinicLegalName,
				clinicInn: originalBranding.clinicInn,
				clinicOgrn: originalBranding.clinicOgrn,
				clinicAddress: originalBranding.clinicAddress,
			});
			useAppStore.setState({ dashboard: originalDashboard });
		}
	});

	it("ROT-037: UUIDv7 IDs sharing the same 48-bit timestamp prefix produce distinct stamp hashes", () => {
		const idA = "01a00000-0000-7000-8000-00000000aa11";
		const idB = "01a00000-0000-7000-8000-00000000bb22";

		const mapped = mapRawSterilizersAndCycles(
			[],
			[
				{ id: idA, timestamp: "2026-12-31T12:00:00Z" },
				{ id: idB, timestamp: "2026-12-31T12:00:00Z" },
			],
			{ appLogic: { clinicTimezone: "Europe/Moscow" } },
		);
		const stampA = mapped.form257Records[0]?.digitalStampHash ?? "";
		const stampB = mapped.form257Records[1]?.digitalStampHash ?? "";
		assert.notEqual(stampA, stampB);
		assert.ok(stampA.endsWith("0000AA11"));
		assert.ok(stampB.endsWith("0000BB22"));
	});
});
