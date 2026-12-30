/**
 * Batch199 — Honest 6G Regression Suite:
 * 1) `effectiveClinicTimezone` Part 5 across 11 `visit/` files (+ `workflowEstimateAssembler` wiring):
 *    - consents: `formatConsentTimestampInClinicTz`, `useConsentActions`, `useConsentAddendumActions`, `useConsentBackendSync`
 *    - cryptoPro: `formatCertValidToLabel`, `CryptoProCertSelectSection`
 *    - emkTabModules: `formatRecentVisitDateLabel`, `formatSlotChipLabel`, `EmkInlineFollowupChips`
 *    - fastPrint: `resolveFastPrintClinicTimezone`, `formatFastPrintDate`, `buildFastPrintDiarySheetHtml`,
 *      `buildMedicalCardDataFromFastPrintParams`, `executeFastPrintClinicalDiary`,
 *      `executeFastPrintInformedConsent`, `executeFastPrintCompletedAct`, `executeFastPrintTreatmentPlanEstimate`
 *    - `printVisitBillingEstimate`
 *    - `buildChairsideSmartProtocol`, `buildWorkflowStatusAndBanner`, `assembleClinicalVisitEstimate`
 *    Boundary instant: `2026-12-31T20:30:00.000Z` -> MSK 31.12.2026 23:30 | SAMT 01.01.2027 00:30 | VLAT 01.01.2027 06:30
 * 2) Brand-neutral UI: `CopilotSettingsGranularPermissions` (zero `Romexis`/`Ez3D`).
 * 3) Zero `"..."` ellipsis on loading buttons: `HardwareSensorGatewayCard` + `PriceImportModal` (file & text modes).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE, type Dashboard } from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import { hardwarePrinter } from "../services/hardware/HardwarePrinter.js";
import {
	formatConsentTimestampInClinicTz,
	useConsentBackendSync,
} from "../components/visit/consents/hooks/useConsentBackendSync.js";
import { useConsentActions } from "../components/visit/consents/hooks/useConsentActions.js";
import { useConsentAddendumActions } from "../components/visit/consents/hooks/useConsentAddendumActions.js";
import type { ConsentRecordState } from "../components/visit/consents/visitConsentTypes.js";
import {
	CryptoProCertSelectSection,
	formatCertValidToLabel,
} from "../components/visit/cryptoProModules/CryptoProCertSelectSection.js";
import { formatSlotChipLabel } from "../components/visit/emkTabModules/visitChairsideHabitsApi.js";
import {
	EmkInlineFollowupChips,
	EmkRecentVisitCopyButton,
	formatRecentVisitDateLabel,
} from "../components/visit/emkTabModules/VisitEmkHabitsControls.js";
import {
	buildFastPrintDiarySheetHtml,
	buildMedicalCardDataFromFastPrintParams,
	executeFastPrintClinicalDiary,
	formatFastPrintDate,
	resolveFastPrintClinicTimezone,
} from "../components/visit/view/fastPrintModules/fastPrintDiaryBuilder.js";
import {
	executeFastPrintCompletedAct,
	executeFastPrintInformedConsent,
	executeFastPrintTreatmentPlanEstimate,
} from "../components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder.js";
import { printVisitBillingEstimate } from "../components/visit/visitBillingPrint.js";
import { buildChairsideSmartProtocol } from "../components/visit/workflowModules/chairsideSmartProtocolBuilder.js";
import { buildWorkflowStatusAndBanner } from "../components/visit/workflowModules/workflowStatusBanner.js";
import { assembleClinicalVisitEstimate } from "../components/visit/workflowModules/workflowEstimateAssembler.js";
import { CopilotSettingsGranularPermissions } from "../components/copilot/settings/CopilotSettingsGranularPermissions.js";
import { CtSelectorDownloadsSection } from "../components/radiology/ctSelectorModal/sections/CtSelectorDownloadsSection.js";
import { HardwareSensorGatewayCard } from "../components/settings/hardware/HardwareSensorGatewayCard.js";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal.js";

const ORG_ID = "01960f00-1234-7000-8000-000000000199";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b199";
const PAT_ID = "01960f00-1234-7000-8000-00000000a199";
const DOC_ID = "01960f00-1234-7000-8000-00000000d199";

// 2026-12-31T20:30:00Z -> Europe/Moscow: 31.12.2026 23:30 | Europe/Samara: 01.01.2027 00:30 | Asia/Vladivostok: 01.01.2027 06:30
const NEW_YEAR_ISO = "2026-12-31T20:30:00.000Z";
const NEW_YEAR_DATE = new Date(NEW_YEAR_ISO);

const initialStoreState = useAppStore.getState();

function buildDashboard(timezone: string, organizationId = ORG_ID): Dashboard {
	const base = createOfflineFallbackDashboard();
	const currentSettings = base.clinicSettings;
	const currentProfile = currentSettings?.profile;
	const { todayIso: _ignoredTodayIso, ...baseWithoutTodayIso } = base;
	return {
		...baseWithoutTodayIso,
		patients: [],
		appointments: [],
		clinicSettings: {
			...currentSettings,
			profile: {
				...currentProfile,
				organizationId,
				clinicName: "Клиника Тест",
				timezone,
			},
		},
	};
}

function seedDefaultVladBranch(organizationId = ORG_ID): void {
	denteQueryClient.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
	]);
}

function makeQueryClientWithVladBranch(organizationId = ORG_ID): QueryClient {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	qc.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
	]);
	return qc;
}

function captureFastPrintIframe(run: () => void): string {
	let captured = "";
	const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fakeIframe = {
		style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
		title: "",
		onload: null as null | (() => void),
		contentWindow: {
			document: {
				open() {},
				write(chunk: string) {
					captured = chunk;
				},
				close() {},
			},
			focus() {},
			print() {},
		},
	};
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			createElement: () => fakeIframe,
			body: {
				appendChild() {},
				contains: () => false,
				removeChild() {},
			},
		},
	});
	try {
		run();
	} finally {
		if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
		else Reflect.deleteProperty(globalThis, "document");
	}
	return captured;
}

function extractButtonTexts(html: string): string[] {
	const matches = html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi);
	const texts: string[] = [];
	for (const match of matches) {
		const raw = (match[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
		if (raw) texts.push(raw);
	}
	return texts;
}

describe("Batch199 — visit/ effectiveClinicTimezone Part 5, brand-neutral permissions & zero ellipsis buttons (6G)", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. Consent hooks & formatConsentTimestampInClinicTz enforce explicit > activeBranch > profile > draft at New Year boundary", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: NEW_YEAR_DATE });
		seedDefaultVladBranch();

		// activeBranch Vladivostok beats Moscow profile
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		assert.equal(formatConsentTimestampInClinicTz(NEW_YEAR_ISO), "01.01.2027, 06:30");
		assert.equal(formatConsentTimestampInClinicTz(NEW_YEAR_ISO, "Mars/Bad-b199"), "01.01.2027, 06:30");
		assert.equal(formatConsentTimestampInClinicTz(NEW_YEAR_ISO, "Europe/Samara"), "01.01.2027, 00:30");
		assert.equal(formatConsentTimestampInClinicTz("bad-date"), "");

		// Exercise real hooks inside QueryClientProvider
		const qc = makeQueryClientWithVladBranch();
		let savedByActions: Record<string, ConsentRecordState> | null = null;
		let savedByAddendum: Record<string, ConsentRecordState> | null = null;
		let capturedActions: ReturnType<typeof useConsentActions> | null = null;
		let capturedAddendum: ReturnType<typeof useConsentAddendumActions> | null = null;

		const Probe: React.FC = () => {
			useConsentBackendSync({
				patientId: PAT_ID,
				storageKey: "test-b199-consents",
				substitutionContext: { patientName: "Тест", doctorName: "Врач" } as Parameters<typeof useConsentBackendSync>[0]["substitutionContext"],
				setConsentRecords: () => {},
			});
			capturedActions = useConsentActions({
				patientId: PAT_ID,
				consentRecords: {},
				unsignedRequiredItems: [{ key: "CONSENT_THERAPY", title: "Терапия" }],
				signedConsentKeys: [],
				requiredFlags: { CONSENT_THERAPY: true },
				substitutionContext: { patientName: "Тест", doctorName: "Врач" } as Parameters<typeof useConsentActions>[0]["substitutionContext"],
				saveConsentRecords: (next) => {
					savedByActions = next;
				},
				persistConsentToBackend: async () => {},
			});
			capturedAddendum = useConsentAddendumActions({
				patientId: PAT_ID,
				consentRecords: {},
				consentScopeMismatch: {
					hasMismatch: true,
					uncoveredTemplateKeys: ["CONSENT_SURGERY_IMPLANT"],
					uncoveredProcedures: [],
					summaryRu: "",
				} as Parameters<typeof useConsentAddendumActions>[0]["consentScopeMismatch"],
				doctorName: "Врач",
				saveConsentRecords: (next) => {
					savedByAddendum = next;
				},
				persistConsentToBackend: async () => {},
				handlePrintSingleFilled: () => {},
				handlePrintTodayPackage: () => {},
			});
			return React.createElement("span", null, "ok");
		};

		// Branch Vladivostok (+10) -> 01.01.2027, 06:30
		renderToStaticMarkup(React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)));
		assert.ok(capturedActions);
		assert.ok(capturedAddendum);
		capturedActions.handleMarkAllRequiredTodaySigned();
		capturedAddendum.handleMarkAddendumSigned();
		assert.equal(savedByActions?.CONSENT_THERAPY?.signedAt, "01.01.2027, 06:30");
		assert.equal(savedByAddendum?.CONSENT_SURGERY_IMPLANT?.signedAt, "01.01.2027, 06:30");

		// No branch -> Moscow profile beats stale Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		savedByActions = null;
		savedByAddendum = null;
		renderToStaticMarkup(React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)));
		capturedActions.handleTogglePaperSigned("CONSENT_THERAPY", "Терапия");
		capturedAddendum.handleMarkAddendumSigned();
		assert.equal(savedByActions?.CONSENT_THERAPY?.signedAt, "31.12.2026, 23:30");
		assert.equal(savedByAddendum?.CONSENT_SURGERY_IMPLANT?.signedAt, "31.12.2026, 23:30");
		qc.clear();
	});

	it("2. CryptoProCertSelectSection & habits controls format dates strictly in clinicTimezone (and keep date-only safe)", () => {
		const qc = makeQueryClientWithVladBranch();
		seedDefaultVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});

		assert.equal(formatCertValidToLabel(NEW_YEAR_ISO), "01.01.2027");
		assert.equal(formatCertValidToLabel("2027-01-01", "Europe/Moscow"), "01.01.2027");
		assert.equal(formatCertValidToLabel("not-a-date"), "—");

		const certVladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(CryptoProCertSelectSection, {
					cryptoSigningUnavailable: false,
					selectedCert: "tp-1",
					setSelectedCert: () => {},
					setFailureText: () => {},
					isLoadingCerts: false,
					lockInProgress: false,
					certificates: [{ thumbprint: "tp-1", name: "Тестов А.А.", validTo: NEW_YEAR_ISO, subjectName: "", issuerName: "", validFrom: "" }],
					certificatesLoaded: true,
					loadCertificates: () => {},
					needsTokenPin: false,
					pinCode: "",
					setPinCode: () => {},
				}),
			),
		);
		assert.ok(certVladHtml.includes("(до 01.01.2027)"));
		assert.equal(certVladHtml.includes("(до 31.12.2026)"), false);

		const slot = {
			offsetDays: 7,
			targetDate: "2027-01-01",
			actualDate: "2027-01-01",
			startsAt: NEW_YEAR_ISO,
			endsAt: "2026-12-31T21:00:00.000Z",
			localTime: "06:30",
			durationMinutes: 30,
			chairId: "ch-1",
			chairName: "Кресло 1",
			doctorId: DOC_ID,
			doctorName: "Врач Тест",
		};
		assert.equal(formatSlotChipLabel(slot), "Через 7 дн · 01.01 06:30");
		assert.equal(formatSlotChipLabel({ ...slot, offsetDays: 180 }), "Через 6 мес · 01.01 06:30");
		assert.equal(formatSlotChipLabel(slot, "Europe/Moscow"), "Через 7 дн · 31.12 06:30");

		assert.equal(formatRecentVisitDateLabel(NEW_YEAR_ISO), "01.01.2027");
		assert.equal(formatRecentVisitDateLabel("2027-01-01", "Europe/Moscow"), "01.01.2027");
		assert.equal(formatRecentVisitDateLabel("bad-date"), "bad-date");

		const chipsVladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(EmkInlineFollowupChips, {
					slots: [slot],
					bookingSlotKey: null,
					onBookSlot: async () => {},
				}),
			),
		);
		assert.ok(chipsVladHtml.includes("01.01 06:30"));

		const recentBtnHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(EmkRecentVisitCopyButton, {
					recentVisits: [
						{
							id: "rv-1",
							appointmentId: null,
							status: "signed",
							visitDate: NEW_YEAR_ISO,
							signedAt: NEW_YEAR_ISO,
							diagnosis: "K02.1",
							complaint: null,
							objectiveStatus: null,
							treatmentPlan: null,
							recommendations: null,
							services: [],
						},
					],
					onCopyRecentVisit: () => {},
				}),
			),
		);
		assert.ok(recentBtnHtml.includes('data-testid="btn-copy-recent-visit"'));

		// No branch -> Moscow profile beats stale Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(formatCertValidToLabel(NEW_YEAR_ISO), "31.12.2026");
		assert.equal(formatSlotChipLabel(slot), "Через 7 дн · 31.12 06:30");
		assert.equal(formatRecentVisitDateLabel(NEW_YEAR_ISO), "31.12.2026");
		qc.clear();
	});

	it("3. fastPrint builders resolve clinicTimezone (activeBranch > profile > draft) for New Year boundary & fallback dates", () => {
		const qc = makeQueryClientWithVladBranch();
		seedDefaultVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Samara",
			},
		});

		assert.equal(resolveFastPrintClinicTimezone(buildDashboard("Europe/Moscow"), undefined, qc), "Asia/Vladivostok");
		assert.equal(resolveFastPrintClinicTimezone(buildDashboard("Europe/Moscow"), "Mars/Bad-b199", qc), "Asia/Vladivostok");
		assert.equal(resolveFastPrintClinicTimezone(buildDashboard("Europe/Moscow"), "Europe/Moscow", qc), "Europe/Moscow");
		assert.equal(formatFastPrintDate(NEW_YEAR_ISO, "Asia/Vladivostok"), "01.01.2027");
		assert.equal(formatFastPrintDate(NEW_YEAR_ISO, "Europe/Moscow"), "31.12.2026");
		assert.equal(formatFastPrintDate("2027-01-01", "Europe/Moscow"), "01.01.2027");

		const sheetVlad = buildFastPrintDiarySheetHtml({
			activePatient: { fullName: "Тестов А.Б." },
			visitDate: NEW_YEAR_ISO,
		});
		assert.ok(sheetVlad.includes("01.01.2027"));
		assert.equal(sheetVlad.includes("31.12.2026"), false);

		const cardVlad = buildMedicalCardDataFromFastPrintParams({
			activePatient: { fullName: "Тестов А.Б." },
			activeAppointment: { startsAt: NEW_YEAR_ISO },
			dashboard: buildDashboard("Europe/Moscow"),
		});
		assert.equal(cardVlad.visitDate, "01.01.2027");

		const diaryVlad = captureFastPrintIframe(() => {
			executeFastPrintClinicalDiary({
				activePatient: { fullName: "Тестов А.Б." },
				dashboard: buildDashboard("Europe/Moscow"),
				referenceDate: NEW_YEAR_DATE,
			});
		});
		assert.ok(diaryVlad.includes("01.01.2027"));

		const consentVlad = captureFastPrintIframe(() => {
			executeFastPrintInformedConsent({
				activePatient: { fullName: "Тестов А.Б." },
				dashboard: buildDashboard("Europe/Moscow"),
				referenceDate: NEW_YEAR_DATE,
			});
		});
		assert.ok(consentVlad.includes("Дата: 01.01.2027"));

		const actVlad = captureFastPrintIframe(() => {
			executeFastPrintCompletedAct({
				activePatient: { fullName: "Тестов А.Б." },
				activeAppointment: { startsAt: NEW_YEAR_ISO },
				dashboard: buildDashboard("Europe/Moscow"),
			});
		});
		assert.ok(actVlad.includes("от 01.01.2027"));

		const estVlad = captureFastPrintIframe(() => {
			executeFastPrintTreatmentPlanEstimate({
				activePatient: { fullName: "Тестов А.Б." },
				dashboard: buildDashboard("Europe/Moscow"),
				referenceDate: NEW_YEAR_DATE,
			});
		});
		assert.ok(estVlad.includes("от 01.01.2027"));

		// No branch -> Moscow profile beats Samara draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		const consentMsk = captureFastPrintIframe(() => {
			executeFastPrintInformedConsent({
				activePatient: { fullName: "Тестов А.Б." },
				dashboard: buildDashboard("Europe/Moscow"),
				referenceDate: NEW_YEAR_DATE,
			});
		});
		assert.ok(consentMsk.includes("Дата: 31.12.2026"));
		assert.equal(consentMsk.includes("01.01.2027"), false);
		qc.clear();
	});

	it("4. printVisitBillingEstimate, chairsideSmartProtocolBuilder, workflowStatusBanner & workflowEstimateAssembler use clinicTimezone", () => {
		seedDefaultVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});

		let billingHtmlVlad = "";
		let billingHtmlMsk = "";
		const spy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", (html: string) => {
			if (!billingHtmlVlad) billingHtmlVlad = html;
			else billingHtmlMsk = html;
			return Promise.resolve({ printed: true });
		});
		try {
			printVisitBillingEstimate({
				services: [{ id: "s1", code804n: "A16.07.002", title: "Пломба", quantity: 1, unitPriceRub: 3500 }],
				totals: { rawTotalRub: 3500, discountRub: 0, totalDueRub: 3500, effectiveDiscountPercent: 0, isWarranty100: false, itemsCount: 1 },
				clinicLegalName: "Клиника Тест",
				patientName: "Тестов А.Б.",
				doctorName: "Врач Тест",
				referenceDate: NEW_YEAR_DATE,
			});
			printVisitBillingEstimate({
				services: [{ id: "s1", code804n: "A16.07.002", title: "Пломба", quantity: 1, unitPriceRub: 3500 }],
				totals: { rawTotalRub: 3500, discountRub: 0, totalDueRub: 3500, effectiveDiscountPercent: 0, isWarranty100: false, itemsCount: 1 },
				clinicLegalName: "Клиника Тест",
				patientName: "Тестов А.Б.",
				doctorName: "Врач Тест",
				clinicTimezone: "Europe/Moscow",
				referenceDate: NEW_YEAR_DATE,
			});
		} finally {
			spy.mock.restore();
		}
		assert.ok(billingHtmlVlad.includes("<strong>Дата:</strong> 01.01.2027"));
		assert.ok(billingHtmlMsk.includes("<strong>Дата:</strong> 31.12.2026"));

		const protoVlad = buildChairsideSmartProtocol("caries", 16, { isLocked: true, referenceDate: NEW_YEAR_DATE });
		assert.ok(protoVlad.treatmentPlan.includes("[Исправленному верить: 01.01.2027, 06:30]"));
		const protoMsk = buildChairsideSmartProtocol("caries", 16, { isLocked: true, clinicTimezone: "Europe/Moscow", referenceDate: NEW_YEAR_DATE });
		assert.ok(protoMsk.treatmentPlan.includes("[Исправленному верить: 31.12.2026, 23:30]"));

		const bannerVlad = buildWorkflowStatusAndBanner("rescheduled", 0, "Отпуск", NEW_YEAR_ISO);
		assert.ok(bannerVlad.statusBannerText.includes("на 01.01.2027:"));
		const bannerMsk = buildWorkflowStatusAndBanner("rescheduled", 0, "Отпуск", NEW_YEAR_ISO, "Europe/Moscow");
		assert.ok(bannerMsk.statusBannerText.includes("на 31.12.2026:"));
		const bannerDateOnly = buildWorkflowStatusAndBanner("rescheduled", 0, "Отпуск", "2027-01-01", "America/New_York");
		assert.ok(bannerDateOnly.statusBannerText.includes("на 01.01.2027:"));
		const bannerInvalid = buildWorkflowStatusAndBanner("rescheduled", 0, "Отпуск", "not-a-date");
		assert.ok(bannerInvalid.statusBannerText.includes("на согласованную дату:"));

		const assembledMsk = assembleClinicalVisitEstimate({
			patientId: PAT_ID,
			diary: {},
			completionMode: "rescheduled",
			rescheduledDateIso: NEW_YEAR_ISO,
			clinicTimezone: "Europe/Moscow",
			referenceDate: NEW_YEAR_DATE,
		});
		assert.ok(assembledMsk.statusBannerText.includes("на 31.12.2026:"));
	});

	it("5. CopilotSettingsGranularPermissions hides commercial brands (Romexis/Ez3D)", () => {
		const html = renderToStaticMarkup(
			React.createElement(CopilotSettingsGranularPermissions, {
				granularPermissions: {
					autoApproveFileReads: true,
					autoApproveFileWrites: false,
					autoApproveClinicalMutations: true,
					autoApproveFinancialDrafts: true,
					autoApproveExternalSoftware: true,
				},
				setGranularPermissions: () => {},
			}),
		);
		assert.ok(html.includes("Запуск внешнего ПО рентген-диагностики"));
		assert.equal(/romexis|ez3d/i.test(html), false, "Commercial radiology brands must not leak into UI");
	});

	it("6. CtSelectorDownloadsSection, HardwareSensorGatewayCard & PriceImportModal render active progress verbs with zero '...' ellipsis on buttons", () => {
		const ctHtml = renderToStaticMarkup(
			React.createElement(CtSelectorDownloadsSection, {
				downloads: [],
				isScanningDownloads: true,
				refreshDownloads: () => {},
				launchStudy: () => {},
			}),
		);
		assert.ok(ctHtml.includes("Сканируем"));
		assert.equal(ctHtml.includes("Сканирование..."), false);
		for (const label of extractButtonTexts(ctHtml)) {
			assert.equal(label.includes("..."), false, `CT downloads button contains ellipsis: ${label}`);
		}

		const hwHtml = renderToStaticMarkup(
			React.createElement(HardwareSensorGatewayCard, {
				activeGatewaySensorId: "demo-sensor",
				isDetectingSensor: true,
				gatewayStatusMessage: "Поиск",
				onSensorSelect: () => {},
				onAutoDetect: () => {},
				onTestHealth: () => {},
			}),
		);
		assert.ok(hwHtml.includes("Сканируем"));
		assert.equal(hwHtml.includes("Сканирование..."), false);
		for (const label of extractButtonTexts(hwHtml)) {
			assert.equal(label.includes("..."), false, `Button contains ellipsis: ${label}`);
		}

		const priceFileHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "file",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: { name: "price.xlsx", size: 2048, base64: "dGVzdA==" },
				scannerText: "",
				setScannerText: () => {},
				scannerCollisionStrategy: "update_existing",
				setScannerCollisionStrategy: () => {},
				isScanningPricelist: true,
				scannerError: null,
				nativeFileInputRef: { current: null },
				onProcessScannerFile: () => {},
				onRunScannerRequest: () => {},
				isMappingDiffOpen: false,
				onCloseMappingDiff: () => {},
				mappingDiffItems: [],
				setMappingDiffItems: () => {},
				handleCommitPricelistDiff: async () => {},
				isCommittingImport: true,
				existingCatalogReferences: [],
				onDirectFlatImport: () => {},
			}),
		);
		assert.ok(priceFileHtml.includes("Импортируем"));
		assert.equal(priceFileHtml.includes("Импорт..."), false);
		for (const label of extractButtonTexts(priceFileHtml)) {
			assert.equal(label.includes("..."), false, `File-mode button contains ellipsis: ${label}`);
		}

		const priceTextHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "text",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "Пломба 4500",
				setScannerText: () => {},
				scannerCollisionStrategy: "update_existing",
				setScannerCollisionStrategy: () => {},
				isScanningPricelist: true,
				scannerError: null,
				nativeFileInputRef: { current: null },
				onProcessScannerFile: () => {},
				onRunScannerRequest: () => {},
				isMappingDiffOpen: false,
				onCloseMappingDiff: () => {},
				mappingDiffItems: [],
				setMappingDiffItems: () => {},
				handleCommitPricelistDiff: async () => {},
				isCommittingImport: true,
				existingCatalogReferences: [],
				onDirectFlatImport: () => {},
			}),
		);
		assert.ok(priceTextHtml.includes("Импортируем"));
		assert.ok(priceTextHtml.includes("Сканируем"));
		assert.equal(priceTextHtml.includes("Импорт..."), false);
		assert.equal(priceTextHtml.includes("Сканирование..."), false);
		for (const label of extractButtonTexts(priceTextHtml)) {
			assert.equal(label.includes("..."), false, `Text-mode button contains ellipsis: ${label}`);
		}
	});
});
