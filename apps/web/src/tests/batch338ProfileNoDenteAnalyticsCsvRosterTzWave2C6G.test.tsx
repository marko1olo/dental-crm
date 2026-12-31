import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { QueryClient, QueryClientContext } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import { isPlainRecord } from "../lib/apiResponseHandler.js";
import { setRuntimeDemoMode } from "../lib/demoMode.js";
import { useAppStore } from "../store/appStore.js";
import { DEMO_CLINIC_LEGAL_REQUISITES } from "../utils/demoModeEngine.js";
import { emptyClinicProfileDraft } from "../utils/clinicProfileUtils.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";
import { useClinicProfileAndRulesLogic } from "../hooks/appLogic/settingsIntegrationsModules/useClinicProfileAndRulesLogic.js";
import {
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
} from "../components/analytics/analyticsCatalogData.js";
import { useRosterBulkOperations } from "../components/schedule/roster/rosterOperations/useRosterBulkOperations.js";
import { DentePrintEngine } from "../components/print/DentePrintEngine.js";
import {
	formatClinicRequisitesLine,
	resolveClinicDocumentMeta,
} from "../components/portal/patientCabinet/documents/clinicRequisitesHelper.js";
import { generateCompletedWorksActHtml } from "../components/portal/patientCabinet/documents/documentsCompletedWorksAct.js";
import { generateConsentPrintHtml } from "../components/portal/patientCabinet/documents/documentsConsentPrint.js";
import { generateDetailedReceiptHtml } from "../components/portal/patientCabinet/documents/documentsDetailedReceipt.js";
import { generateDocumentSnapshotHtml } from "../components/portal/patientCabinet/documents/documentsSnapshotPrint.js";
import { generatePaymentInvoiceHtml } from "../components/portal/patientCabinet/patientInvoiceDocuments.js";
import { generateMedicalCardExtractHtml } from "../components/portal/patientCabinet/patientMedicalCardExtractDocuments.js";
import { generatePrescription107PrintHtml } from "../components/portal/patientCabinet/patientPrescriptionDocuments.js";
import { generateTreatmentPlanEstimateHtml } from "../components/portal/patientCabinet/patientTreatmentPlanDocuments.js";
import { useCabinetCalculatedViews } from "../components/portal/patientCabinet/modal/hooks/useCabinetCalculatedViews.js";
import { generateCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine.js";
import type {
	GeneratedDocumentSummary,
	PatientInvoiceItem,
	PatientPersonalCabinetData,
	PatientPrescriptionItem,
	PatientStatutoryConsent,
	PatientTreatmentPlan,
} from "../components/portal/patientCabinet/patientCabinetEngine.js";
import { generateClinicalPackageHtml } from "../components/documents/clinicalPackagePrintEngine.js";
import { generatePrimaryIntakePackageHtml } from "../components/documents/primaryIntakePackagePrintEngine.js";
import { generateSurgicalOperationProtocolHtml } from "../components/documents/surgicalOperationProtocol/index.js";
import { generateSurgicalPackageHtml } from "../components/documents/surgicalPackagePrintEngine.js";
import { resolveInventoryClinicPrintMeta } from "../components/inventory/clinicDateHelpers.js";
import {
	generateInventoryAuditStatementHtml,
	generateInventoryDiscrepancyStatementHtml,
	generateWarehouseWriteoffActHtml,
} from "../components/inventory/warehouseInventoryPrintForms.js";
import { getDefaultClinicLegalInfo } from "../components/inventory/writeoff/presets/clinicLegalInfo.js";
import { generateFiscalReceipt54Fz } from "../components/finance/fiscalEngine/fiscalReceiptGenerator.js";

const ORIG_APP_STATE = useAppStore.getState();

function resetAppState(): void {
	setRuntimeDemoMode(null);
	useAppStore.setState(ORIG_APP_STATE, true);
}

afterEach(() => {
	resetAppState();
});

function createProdCabinetData(
	overrides?: Partial<PatientPersonalCabinetData>,
): PatientPersonalCabinetData {
	return {
		patientId: "pat-real-b338-001",
		fullName: "Орлова Марина Сергеевна",
		phone: "+79031112233",
		cardNumber: "MK-338",
		curatingDoctor: "Новикова Т. А.",
		loyaltyBonusBalance: 0,
		loyaltyTierRu: "Базовый",
		appointments: [],
		treatmentPlans: [],
		invoices: [],
		consents: [],
		warranties: [],
		documents: [],
		teeth: [],
		...overrides,
	};
}

function captureCsv(clinicName?: string): string {
	let blobContent = "";
	const prevBlob = globalThis.Blob;
	const prevUrl = globalThis.URL;
	const prevWindow = (globalThis as { window?: unknown }).window;
	const prevDocument = (globalThis as { document?: unknown }).document;

	class TestBlob {
		constructor(parts: BlobPart[]) {
			blobContent = parts.map((p) => String(p)).join("");
		}
	}

	(globalThis as { Blob: unknown }).Blob = TestBlob;
	(globalThis as { URL: unknown }).URL = {
		createObjectURL: () => "blob:b338-test",
		revokeObjectURL: () => {},
	};
	(globalThis as { window?: unknown }).window = globalThis;
	(globalThis as { document?: unknown }).document = {
		createElement: () => ({
			setAttribute: () => {},
			click: () => {},
		}),
		body: {
			appendChild: () => {},
			removeChild: () => {},
		},
	};

	try {
		exportAnalyticsToCsv(createEmptyAnalyticsState("month"), clinicName, "Europe/Moscow");
		return blobContent;
	} finally {
		globalThis.Blob = prevBlob;
		globalThis.URL = prevUrl;
		(globalThis as { window?: unknown }).window = prevWindow;
		(globalThis as { document?: unknown }).document = prevDocument;
	}
}

describe("Batch338: No Клиника DENTE / DENTE CRM / Roster TZ / Wave 2C portal clean empty headers (6G)", () => {
	it("1. useClinicProfileAndRulesLogic refuses empty/whitespace clinicName without 'Клиника DENTE' and saves legalName fallback", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{ url: string; body: string }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				url: typeof input === "string" ? input : input.toString(),
				body: typeof init?.body === "string" ? init.body : "",
			});
			return new Response(
				JSON.stringify({
					profile: {
						organizationId: "11111111-1111-4111-8111-111111111111",
						clinicName: "ООО Северная Улыбка",
						legalName: "ООО Северная Улыбка",
						timezone: "Europe/Moscow",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const toasts: Array<{ text: string; type: string }> = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail.text === "string" && typeof detail.type === "string") {
				toasts.push({ text: detail.text, type: detail.type });
			}
		});
		const errors: Array<string | null> = [];
		const queryClient = new QueryClient();
		const ctxMap = new Map<object, unknown>([[QueryClientContext, queryClient]]);

		const blankDraft = {
			...emptyClinicProfileDraft(),
			clinicName: "   ",
			legalName: "  ",
		};
		useAppStore.setState({
			clinicProfileDraft: blankDraft,
			clinicProfileSaveState: "idle",
			clinicProfileDirty: true,
		});

		const auth = {
			settingsAccessHeaders: (h?: Record<string, string>) => ({ ...(h ?? {}) }),
			denteClinicalReadHeaders: (h?: Record<string, string>) => ({ ...(h ?? {}) }),
			denteClinicalMutationHeaders: (h?: Record<string, string>) => ({ ...(h ?? {}) }),
		};
		let latestDashboard: Dashboard | null = null;
		const setDashboard: React.Dispatch<React.SetStateAction<Dashboard | null>> = (value) => {
			latestDashboard = typeof value === "function" ? value(latestDashboard) : value;
		};

		const runner = createHookRunner(
			(props: { dashboard: Dashboard | null }) =>
				useClinicProfileAndRulesLogic({
					auth,
					dashboard: props.dashboard,
					setDashboard,
					loadDashboard: async () => {},
					setError: (err) => errors.push(err),
				}),
			ctxMap,
		);

		try {
			const resEmpty = await runner.render({ dashboard: null }).saveClinicProfileFromDraft();
			assert.equal(resEmpty, false);
			assert.equal(calls.length, 0, "Empty clinic profile must not send PUT request");
			assert.equal(useAppStore.getState().clinicProfileSaveState, "error");
			assert.equal(errors.at(-1), "Укажите название клиники или юридическое наименование.");
			assert.ok(
				toasts.some((t) => t.type === "warning" && t.text === "Укажите название клиники или юридическое наименование."),
			);

			// Valid legalName fallback sends legalName without fabricating "Клиника DENTE"
			useAppStore.setState({
				clinicProfileDraft: {
					...emptyClinicProfileDraft(),
					clinicName: "",
					legalName: "ООО Северная Улыбка",
				},
				clinicProfileDirty: true,
			});
			const resWithLegal = await runner.rerender({ dashboard: null }).saveClinicProfileFromDraft();
			assert.equal(resWithLegal, true);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, "/api/settings/clinic/profile");
			assert.equal(calls[0]?.body.includes("Клиника DENTE"), false);
			const parsed: unknown = JSON.parse(calls[0]?.body ?? "{}");
			assert.ok(isPlainRecord(parsed));
			assert.equal(parsed.clinicName, "ООО Северная Улыбка");
		} finally {
			runner.unmount();
			unsubToast();
			queryClient.clear();
			globalThis.fetch = originalFetch;
		}
	});

	it("2. exportAnalyticsToCsv neutralizes formula injection, formats named clinic header, keeps 'Завершённых приёмов'", () => {
		const namedCsv = captureCsv("Северный Берег");
		assert.ok(namedCsv.startsWith("\uFEFF"));
		assert.equal(
			namedCsv.slice(1).split("\r\n")[0],
			"Северный Берег — Управленческая аналитика и финансовый отчёт",
		);
		assert.ok(namedCsv.includes("Завершённых приёмов:"));

		const formulaCsv = captureCsv("=cmd|'/C calc'!A0");
		const formulaLine = formulaCsv.slice(1).split("\r\n")[0] ?? "";
		assert.ok(formulaLine.startsWith("\"'=cmd") || formulaLine.startsWith("'=cmd"));
	});

	it("3. useRosterBulkOperations passes effective clinicTimezone into generatePrintableRosterHtml and week navigation (3-TZ midnight)", () => {
		const RealDate = globalThis.Date;
		let currentMs = RealDate.parse("2026-12-31T21:30:00.000Z");
		class FixedDate extends RealDate {
			constructor(value?: string | number | Date) {
				super(value === undefined ? currentMs : value);
			}
			static override now(): number {
				return currentMs;
			}
		}

		const originalPrintHtml = DentePrintEngine.printHtml;
		const capturedHtmls: string[] = [];
		Reflect.set(DentePrintEngine, "printHtml", (html: string) => {
			capturedHtmls.push(html);
			return { printed: true, method: "iframe", iframeId: "test", cleanup: () => {} };
		});

		const updatedDates: string[] = [];
		const runner = createHookRunner((props: { weekStartDateIso: string }) =>
			useRosterBulkOperations({
				weekStartDateIso: props.weekStartDateIso,
				setWeekStartDateIso: (d) => updatedDates.push(d),
				weekEndDateIso: "2027-01-03",
				staffList: [],
				cabinets: [],
				shifts: [],
				setShifts: () => {},
				clinicName: "Северный Берег",
				onClose: () => {},
				setNotification: () => {},
			}),
		);

		Reflect.set(globalThis, "Date", FixedDate);
		try {
			// At 2026-12-31T23:30Z: UTC is 31.12.2026; Europe/Moscow (+3), Europe/Samara (+4), Asia/Vladivostok (+10) are 01.01.2027
			currentMs = RealDate.parse("2026-12-31T23:30:00.000Z");
			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: { ...emptyClinicProfileDraft(), timezone: "UTC" },
			});
			runner.render({ weekStartDateIso: "" }).handlePrintSchedule();
			assert.ok(capturedHtmls[0]?.includes('Дата утверждения: "31.12.2026"'));
			runner.getResult().handlePrevWeek();
			assert.equal(updatedDates.at(-1), "2026-12-24");

			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: { ...emptyClinicProfileDraft(), timezone: "Europe/Moscow" },
			});
			runner.rerender({ weekStartDateIso: "" }).handlePrintSchedule();
			assert.ok(capturedHtmls[1]?.includes('Дата утверждения: "01.01.2027"'));
			runner.getResult().handlePrevWeek();
			assert.equal(updatedDates.at(-1), "2026-12-25");

			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: { ...emptyClinicProfileDraft(), timezone: "Europe/Samara" },
			});
			runner.rerender({ weekStartDateIso: "" }).handlePrintSchedule();
			assert.ok(capturedHtmls[2]?.includes('Дата утверждения: "01.01.2027"'));
			runner.getResult().handlePrevWeek();
			assert.equal(updatedDates.at(-1), "2026-12-25");

			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: { ...emptyClinicProfileDraft(), timezone: "Asia/Vladivostok" },
			});
			runner.rerender({ weekStartDateIso: "" }).handlePrintSchedule();
			assert.ok(capturedHtmls[3]?.includes('Дата утверждения: "01.01.2027"'));
			runner.getResult().handleNextWeek();
			assert.equal(updatedDates.at(-1), "2027-01-08");
		} finally {
			runner.unmount();
			globalThis.Date = RealDate;
			Reflect.set(DentePrintEngine, "printHtml", originalPrintHtml);
		}
	});

	it("4. clinicRequisitesHelper & all 8 portal print renderers omit phantom clinic name cleanly, preserve demo, and escape XSS", () => {
		setRuntimeDemoMode(false);
		const emptyData = createProdCabinetData({
			clinicInfo: { nameRu: "   ", legalName: "  ", inn: "   ", kpp: "  ", ogrn: "  ", licenseNumber: "  ", address: "   ", phone: "  " },
		});
		const metaEmpty = resolveClinicDocumentMeta(emptyData);
		assert.equal(metaEmpty.clinicName, "");
		assert.equal(metaEmpty.clinicInn, "");
		assert.equal(metaEmpty.clinicKpp, "");
		assert.equal(metaEmpty.clinicOgrn, "");
		assert.equal(metaEmpty.clinicLicense, "");
		assert.equal(metaEmpty.clinicAddress, "");
		assert.equal(metaEmpty.clinicPhone, "");
		assert.equal(formatClinicRequisitesLine(metaEmpty), "");

		const invoice: PatientInvoiceItem = {
			id: "inv-338",
			invoiceNumber: "СЧ-338",
			issueDateIso: "2026-12-20",
			dueDateIso: "2026-12-25",
			titleRu: "Терапевтический приём",
			totalAmountRub: 5000,
			paidAmountRub: 5000,
			remainingAmountRub: 0,
			status: "paid",
			items: [{ code: "A16.07.002", titleRu: "Пломба", quantity: 1, priceRub: 5000, totalRub: 5000 }],
		};
		const consent: PatientStatutoryConsent = {
			id: "c-338",
			code: "IDS-338",
			titleRu: "Согласие на осмотр",
			categoryRu: "Терапия",
			statutoryBasis: "323-ФЗ",
			status: "pending_signature",
			summaryTextRu: "Осмотр полости рта.",
			fullTextContent: "Текст согласия.",
		};
		const docSummary: GeneratedDocumentSummary = {
			id: "doc-338",
			kind: "other",
			title: "Справка",
			status: "issued",
			dateIso: "2026-12-20",
		};
		const rx: PatientPrescriptionItem = {
			id: "rx-338",
			medicationName: "Ибупрофен",
			dosageRu: "400 мг",
			instructionRu: "При боли",
			durationRu: "3 дня",
			doctorName: "Новикова Т. А.",
			dateIso: "2026-12-20",
			validityDays: 30,
		};
		const plan: PatientTreatmentPlan = {
			id: "plan-338",
			planNumber: "PL-338",
			titleRu: "План лечения",
			curatingDoctor: "Новикова Т. А.",
			totalCostRub: 5000,
			paidCostRub: 5000,
			remainingDueRub: 0,
			progressPercent: 100,
			stages: [{ id: "st-1", orderIndex: 1, titleRu: "Этап 1", categoryRu: "Терапия", costRub: 5000, status: "completed", teethFdi: ["16"], procedures: ["Осмотр"] }],
		};

		const emptyOutputs = [
			["act", generateCompletedWorksActHtml(invoice, emptyData)],
			["consent", generateConsentPrintHtml(consent, emptyData)],
			["receipt", generateDetailedReceiptHtml(invoice, emptyData)],
			["snapshot", generateDocumentSnapshotHtml(docSummary, emptyData)],
			["invoice", generatePaymentInvoiceHtml(invoice, emptyData)],
			["extract", generateMedicalCardExtractHtml({ ...docSummary, kind: "medical_card_extract_043" }, emptyData)],
			["rx", generatePrescription107PrintHtml(rx, emptyData)],
			["estimate", generateTreatmentPlanEstimateHtml(plan, emptyData)],
		] as const;

		for (const [label, html] of emptyOutputs) {
			assert.equal(html.includes("Стоматологическая клиника"), false, `${label}: phantom clinic leaked`);
			assert.equal(/<h[12][^>]*>\s*<\/h[12]>/.test(html), false, `${label}: empty heading tag leaked`);
			assert.equal(/<span>\s*<\/span>/.test(html), false, `${label}: empty span tag leaked`);
			assert.equal(html.includes("М.П. <"), false, `${label}: trailing space after М.П.`);
			assert.equal(html.includes(" — </title>"), false, `${label}: dangling em-dash in <title>`);
			assert.equal(html.includes("«»"), false, `${label}: empty quotes leaked`);
			assert.equal(html.includes("ИНН: , КПП: "), false, `${label}: dangling INN/KPP leaked`);
			assert.equal(/\bnull\b/.test(html), false, `${label}: literal null leaked`);
		}
		assert.equal(emptyOutputs[6][1].includes("Цифровой реестр DENTE"), false);
		assert.equal(emptyOutputs[7][1].includes("ЦЕНЫ DENTE"), false);
		assert.ok(emptyOutputs[3][1].includes("в медицинской информационной системе в соответствии"));
		assert.ok(emptyOutputs[4][1].includes("________________________________________"));
		assert.ok(emptyOutputs[6][1].includes("________________"));
		assert.ok(emptyOutputs[7][1].includes("Положением о гарантиях клиники."));
		assert.equal(/<div class="clinic-legal-info">\s*<br>/i.test(emptyOutputs[5][1]), false);

		// Demo mode preserves demo clinic requisites
		setRuntimeDemoMode(true);
		const demoMeta = resolveClinicDocumentMeta(createProdCabinetData({ clinicInfo: undefined }));
		assert.equal(demoMeta.clinicName, DEMO_CLINIC_LEGAL_REQUISITES.clinicFullName);

		// XSS escaping when real clinic name contains HTML
		setRuntimeDemoMode(false);
		const xssData = createProdCabinetData({
			clinicInfo: { nameRu: "Улыбка <script>alert(1)</script>", legalName: "" },
		});
		const xssSnapshot = generateDocumentSnapshotHtml(docSummary, xssData);
		assert.equal(xssSnapshot.includes("<script>"), false);
		assert.ok(xssSnapshot.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	});

	it("5. useCabinetCalculatedViews & generateCareMemo emit empty clinicName with zero dangling separators", () => {
		setRuntimeDemoMode(false);
		const holder: { views: ReturnType<typeof useCabinetCalculatedViews> | null } = { views: null };
		function Harness() {
			holder.views = useCabinetCalculatedViews(
				createProdCabinetData({
					curatingDoctor: "",
					clinicInfo: { nameRu: "   ", legalName: "" },
				}),
				2026,
			);
			return null;
		}
		renderToStaticMarkup(React.createElement(Harness));
		assert.ok(holder.views);
		const memo = holder.views.careMemo;
		assert.equal(memo.clinicName, "");
		assert.equal(memo.whatsAppText.includes("Стоматологическая клиника"), false);
		assert.equal(memo.whatsAppText.includes("Клиника: "), false);
		assert.equal(memo.whatsAppText.includes(" • "), false);
		assert.equal(memo.smsText.includes("Стоматологическая клиника"), false);
		assert.equal(memo.smsText.startsWith(": "), false);
		assert.equal(memo.printHtml.includes(" — </title>"), false);
		assert.equal(memo.printHtml.includes('class="clinic-title"'), false);

		const doctorOnly = generateCareMemo({
			patientName: "Анна",
			doctorName: "Петрова Е. А.",
			clinicName: "  ",
		});
		assert.ok(doctorOnly.whatsAppText.includes("Врач: Петрова Е. А.\n"));
		assert.equal(doctorOnly.whatsAppText.includes(" • "), false);

		const named = generateCareMemo({
			patientName: "Анна",
			doctorName: "Петрова Е. А.",
			clinicName: "Северный Берег",
		});
		assert.ok(named.whatsAppText.includes("Врач: Петрова Е. А. • Северный Берег"));
		assert.ok(named.smsText.startsWith("Северный Берег: Памятка"));
		assert.ok(named.printHtml.includes('<h1 class="clinic-title">Северный Берег</h1>'));
	});

	it("6. Remaining 11 Wave 2C files isolate 'Стоматологическая клиника' strictly behind demo mode", () => {
		setRuntimeDemoMode(false);
		useAppStore.setState({
			dashboard: null,
			clinicProfileDraft: emptyClinicProfileDraft(),
		});
		const docHtmls = [
			generateClinicalPackageHtml({ patient: null, clinic: null, doctorFullName: null }),
			generatePrimaryIntakePackageHtml({ patient: null, clinic: null, intakeNormApplied: true }),
			generateSurgicalOperationProtocolHtml({ patient: null, clinic: null, doctorFullName: null }),
			generateSurgicalPackageHtml({ patient: null, clinic: null, doctorFullName: null }),
		];
		for (const html of docHtmls) {
			assert.equal(html.includes("Стоматологическая клиника"), false);
		}
		const invMeta = resolveInventoryClinicPrintMeta();
		assert.equal(invMeta.clinicName.includes("Стоматологическая клиника"), false);
		assert.equal(getDefaultClinicLegalInfo(false).clinicNameRu, "");
		const emptyAudit = {
			id: "a1",
			documentNumber: "СВ-1",
			orderNumber: "",
			orderDate: "2026-12-20",
			auditStartDate: "2026-12-20",
			auditEndDate: "2026-12-20",
			auditDate: "2026-12-20",
			branchId: "b1",
			branchNameRu: "",
			warehouseNameRu: "",
			molFullName: "",
			molPosition: "",
			status: "reconciliation" as const,
			commission: [],
			items: [],
			organizationNameRu: "",
			organizationOkpo: "",
			organizationInn: "",
		};
		assert.equal(generateInventoryAuditStatementHtml(emptyAudit).includes("Стоматологическая клиника"), false);
		assert.equal(generateInventoryDiscrepancyStatementHtml(emptyAudit).includes("Стоматологическая клиника"), false);
		assert.equal(
			generateWarehouseWriteoffActHtml({
				id: "w1",
				actNumber: "АКТ-1",
				actDate: "2026-12-20",
				inventoryDocNumber: "СВ-1",
				branchNameRu: "",
				warehouseNameRu: "",
				molFullName: "",
				molPosition: "",
				reasonRu: "Списание",
				items: [],
				totalQuantity: 0,
				totalCostKopecks: 0,
				totalCostRubles: 0,
				organizationNameRu: "",
			}).includes("Стоматологическая клиника"),
			false,
		);
		const prodReceipt = generateFiscalReceipt54Fz({
			items: [],
			splitPayment: {},
			patientId: "",
			patientName: "",
			customerContact: "",
		});
		assert.equal(prodReceipt.clinicLegalName.includes("Стоматологическая клиника"), false);

		// Demo branch intact
		setRuntimeDemoMode(true);
		assert.ok(getDefaultClinicLegalInfo(true).clinicNameRu.includes("Стоматологическая клиника"));
		assert.ok(resolveInventoryClinicPrintMeta().clinicName.includes("Стоматологическая клиника"));
	});
});
