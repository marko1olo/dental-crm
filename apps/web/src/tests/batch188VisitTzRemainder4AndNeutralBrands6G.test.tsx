/**
 * Batch188 — Honest 6G Regression Suite:
 * 1) Remainder of `effectiveClinicTimezone` SSOT across 4 `visit/` components:
 *    - CitoEmergencyIntakeModal (`executeCitoEmergencyIntake` + React SSR)
 *    - PatientMemoPrintModal
 *    - VisitSummaryModalContent (direct render)
 *    - ClinicalSupportModals (`resolveClinicalSupportClinicTimezone`, `buildCompletedStagesForWarranty`, React SSR)
 *    Strict priority: explicit > activeBranch (QueryClient) > dashboard.clinicSettings.profile > clinicProfileDraft > DEFAULT_CLINIC_TIMEZONE
 *    Boundary instant: `2026-12-31T20:30:00.000Z` -> MSK 31.12.2026 23:30 | SAMT 01.01.2027 00:30 | VLAT 01.01.2027 06:30
 * 2) Brand-neutral visible UI across 5 residual files from Batch168:
 *    - CopilotSettingsModal (radiology tab quick paths)
 *    - ResultWorkstationSection (capture fallback + fiscal fallback, dynamic appName & routing preserved)
 *    - DicomImportManagerModal (subtitle + no ellipsis on scanning button)
 *    - DicomImportHeader (subtitle)
 *    - ImagingStageButtons (RVG button title)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE, type Dashboard } from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import {
	CitoEmergencyIntakeModal,
	executeCitoEmergencyIntake,
} from "../components/visit/CitoEmergencyIntakeModal.js";
import { PatientMemoPrintModal } from "../components/visit/PatientMemoPrintModal.js";
import { VisitSummaryModalContent } from "../components/visit/summaryModal/VisitSummaryModalContent.js";
import type { VisitSummaryModalState } from "../components/visit/summaryModal/useVisitSummaryModalState.js";
import {
	ClinicalSupportModals,
	buildCompletedStagesForWarranty,
	resolveClinicalSupportClinicTimezone,
} from "../components/visit/view/viewModalsModules/ClinicalSupportModals.js";
import { CopilotSettingsModal } from "../components/copilot/CopilotSettingsModal.js";
import { renderWorkstationSection } from "../components/copilot/resultCards/ResultWorkstationSection.js";
import { DicomImportManagerModal } from "../components/imaging/DicomImportManagerModal.js";
import { DicomImportHeader } from "../components/imaging/dicomImportModal/DicomImportHeader.js";
import { ImagingStageButtons } from "../components/imaging/stage/ImagingStageButtons.js";

const ORG_ID = "01960f00-1234-7000-8000-000000000188";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b188";
const PAT_ID = "01960f00-1234-7000-8000-00000000a188";
const DOCTOR_ID = "01960f00-1234-7000-8000-00000000d188";
const CHAIR_ID = "01960f00-1234-7000-8000-00000000c188";

// 2026-12-31T20:30:00Z -> Europe/Moscow: 31.12.2026 23:30 | Europe/Samara: 01.01.2027 00:30 | Asia/Vladivostok: 01.01.2027 06:30
const NEW_YEAR_BOUNDARY_ISO = "2026-12-31T20:30:00.000Z";
const NEW_YEAR_BOUNDARY_DATE = new Date(NEW_YEAR_BOUNDARY_ISO);

const BANNED_UI_BRANDS = /Vatech|Planmeca|Romexis|Sidexis|KaVo|Ez3D|EzSensor|Атол/i;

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

function makeQueryClientWithVladBranch(organizationId = ORG_ID): QueryClient {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	qc.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
	]);
	return qc;
}

function makeStubSummaryState(): VisitSummaryModalState {
	const noop = () => {};
	return {
		isNextStageModalOpen: false,
		setIsNextStageModalOpen: noop,
		nextVisitDraft: null,
		zoomImage: null,
		setZoomImage: noop,
		isProtocolGeneratorOpen: false,
		setIsProtocolGeneratorOpen: noop,
		synthesizedDiaryPreview: null,
		setSynthesizedDiaryPreview: noop,
		isMemoModalOpen: false,
		setIsMemoModalOpen: noop,
		isDocsDropupOpen: false,
		setIsDocsDropupOpen: noop,
		docsDropupRef: { current: null },
		isPaymentModalOpen: false,
		setIsPaymentModalOpen: noop,
		selectedPaymentMethod: "sbp_qr",
		isVisitPaid: false,
		paidAmountRub: 0,
		paidTenderMethod: "sbp_qr",
		effectiveTotalDueRub: 0,
		effectiveDepositRub: 0,
		effectiveFamilyBalanceRub: 0,
		mappedOdontogramTeeth: [],
		patientName: "Тестов А.Б.",
		patientBirth: "",
		patientCard: "",
		patientPassport: "",
		patientOms: "",
		patientSnils: "",
		doctorSpecialty: "Терапевт",
		abnormalTeeth: [],
		isCompleting: false,
		handleOpenPaymentModal: noop,
		handleScheduleNextStage: noop,
		handleSaveNextStageAppointment: async () => {},
		handlePaymentSuccessCallback: noop,
		handleCompleteVisitAction: async () => {},
		consumablesReconciliation: {
			expectedItems: [],
			billedItems: [],
			unbilledItems: [],
			totalUnbilledRub: 0,
		} as VisitSummaryModalState["consumablesReconciliation"],
		handleAddAllUnbilledToBill: noop,
		appendedServices: [],
		effectiveChairsideServices: [],
		canUseChairsidePos: false,
	};
}

function makeCitoMockFetch(onStartsAt: (value: string) => void): typeof fetch {
	return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = String(input);
		if (url === "/api/patients") {
			return new Response(
				JSON.stringify({ id: PAT_ID, fullName: "Тестов Пётр", phone: "+79990001122", status: "active" }),
				{ status: 201 },
			);
		}
		if (url === "/api/appointments") {
			const parsed: unknown = init?.body ? JSON.parse(String(init.body)) : {};
			if (typeof parsed === "object" && parsed !== null && "startsAt" in parsed && typeof parsed.startsAt === "string") {
				onStartsAt(parsed.startsAt);
			}
			return new Response(
				JSON.stringify({ id: "appt-188", patientId: PAT_ID, status: "in_treatment" }),
				{ status: 201 },
			);
		}
		return new Response(
			JSON.stringify({ success: true, visit: { id: "visit-188", patientId: PAT_ID, appointmentId: "appt-188" } }),
			{ status: 200 },
		);
	}) as typeof fetch;
}

describe("Batch188 — visit/ effectiveClinicTimezone remainder (4 files) & brand-neutral UI (5 files)", () => {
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

	it("1. CitoEmergencyIntakeModal: activeBranch (Vladivostok) beats profile (Moscow) at New Year boundary and handles invalid profile safely", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: NEW_YEAR_BOUNDARY_DATE });
		const qc = makeQueryClientWithVladBranch();

		// 1a. activeBranch = Asia/Vladivostok beats dashboard profile = Europe/Moscow
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		let vladStartsAt = "";
		await executeCitoEmergencyIntake({
			fullName: "Тестов Пётр",
			phone: "+79990001122",
			complaint: "Острая боль",
			dashboard: buildDashboard("Europe/Moscow"),
			initialContext: { dateKey: "2027-01-01", doctorUserId: DOCTOR_ID, chairId: CHAIR_ID },
			fetchImpl: makeCitoMockFetch((v) => {
				vladStartsAt = v;
			}),
			queryClient: qc,
		});
		// At 2026-12-31T20:30:00Z, VLAT wall clock is 06:30 -> 2027-01-01T06:30+10:00 = 2026-12-31T20:30:00.000Z
		assert.equal(vladStartsAt, "2026-12-31T20:30:00.000Z", "Vladivostok activeBranch must override Moscow profile");

		// 1b. No activeBranch -> dashboard profile (Europe/Moscow) beats stale draft (Asia/Vladivostok)
		useAppStore.setState({
			activeClinicId: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		let mskStartsAt = "";
		await executeCitoEmergencyIntake({
			fullName: "Тестов Пётр",
			phone: "+79990001122",
			complaint: "Острая боль",
			dashboard: buildDashboard("Europe/Moscow"),
			initialContext: { dateKey: "2027-01-01" },
			fetchImpl: makeCitoMockFetch((v) => {
				mskStartsAt = v;
			}),
			queryClient: qc,
		});
		// At 2026-12-31T20:30:00Z, MSK wall clock is 23:30 -> 2027-01-01T23:30+03:00 = 2027-01-01T20:30:00.000Z
		assert.equal(mskStartsAt, "2027-01-01T20:30:00.000Z", "Moscow profile must beat stale Vladivostok draft");

		// 1c. Invalid profile timezone falls back cleanly to draft (Asia/Vladivostok) without passing invalid tz to fromDateTimeLocalValue
		let fallbackVladStartsAt = "";
		await executeCitoEmergencyIntake({
			fullName: "Тестов Пётр",
			phone: "+79990001122",
			complaint: "Острая боль",
			dashboard: buildDashboard("Mars/Bad-b188"),
			initialContext: { dateKey: "2027-01-01" },
			fetchImpl: makeCitoMockFetch((v) => {
				fallbackVladStartsAt = v;
			}),
			queryClient: qc,
		});
		assert.equal(fallbackVladStartsAt, "2026-12-31T20:30:00.000Z", "Invalid profile must fall back to valid draft timezone");

		// 1d. SSR smoke inside QueryClientProvider
		const ssrHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(CitoEmergencyIntakeModal, {
					open: true,
					onClose: () => {},
					dashboard: buildDashboard("Europe/Moscow"),
				}),
			),
		);
		assert.ok(ssrHtml.includes('data-testid="cito-start-visit-btn"'));
		qc.clear();
	});

	it("2. PatientMemoPrintModal: activeBranch (Vladivostok) beats profile (Moscow) when clinicTimezone prop is absent or invalid, explicit still wins", () => {
		const qc = makeQueryClientWithVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});

		const branchHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(PatientMemoPrintModal, {
					isOpen: true,
					onClose: () => {},
					referenceDate: NEW_YEAR_BOUNDARY_DATE,
				}),
			),
		);
		assert.ok(branchHtml.includes("01.01.2027"), "Vladivostok branch must format 2026-12-31T20:30Z as 01.01.2027");
		assert.equal(branchHtml.includes("31.12.2026"), false);

		const invalidPropHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(PatientMemoPrintModal, {
					isOpen: true,
					onClose: () => {},
					clinicTimezone: "Mars/Bad-b188",
					referenceDate: NEW_YEAR_BOUNDARY_DATE,
				}),
			),
		);
		assert.ok(invalidPropHtml.includes("01.01.2027"), "Invalid explicit tz must fall back to activeBranch");

		const explicitMskHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(PatientMemoPrintModal, {
					isOpen: true,
					onClose: () => {},
					clinicTimezone: "Europe/Moscow",
					referenceDate: NEW_YEAR_BOUNDARY_DATE,
				}),
			),
		);
		assert.ok(explicitMskHtml.includes("31.12.2026"), "Valid explicit tz must win over activeBranch");

		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		const profileBeatsDraftHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(PatientMemoPrintModal, {
					isOpen: true,
					onClose: () => {},
					referenceDate: NEW_YEAR_BOUNDARY_DATE,
				}),
			),
		);
		assert.ok(profileBeatsDraftHtml.includes("31.12.2026"), "Live profile timezone must beat stale draft");
		qc.clear();
	});

	it("3. VisitSummaryModalContent (direct render): activeBranch beats profile, invalid explicit falls back to activeBranch, valid explicit wins", () => {
		const qc = makeQueryClientWithVladBranch();
		const baseDiary = {
			complaints: "",
			anamnesis: "",
			statusLocalis: "",
			diagnosisIcd10: "K02.1",
			diagnosisTooth: "16",
			treatmentDescription: "",
			complications: "",
			comorbidities: "",
		};
		const renderContent = (clinicTimezone?: string | null) =>
			renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(VisitSummaryModalContent, {
						props: {
							isOpen: true,
							onClose: () => {},
							patient: { id: PAT_ID, fullName: "Тестов А.Б." },
							diary: baseDiary,
							isLocked: true,
							diaryHash: "hash188",
							lockedAt: NEW_YEAR_BOUNDARY_ISO,
							...(clinicTimezone !== undefined ? { clinicTimezone } : {}),
						},
						state: makeStubSummaryState(),
					}),
				),
			);

		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const vladHtml = renderContent(undefined);
		assert.ok(vladHtml.includes("01.01.2027 06:30"), "Vladivostok activeBranch must override Moscow profile");
		assert.equal(vladHtml.includes("31.12.2026 23:30"), false);

		const invalidHtml = renderContent("Mars/Bad-b188");
		assert.ok(invalidHtml.includes("01.01.2027 06:30"), "Invalid explicit tz must fall back to activeBranch");

		const explicitHtml = renderContent("Europe/Moscow");
		assert.ok(explicitHtml.includes("31.12.2026 23:30"), "Valid explicit tz must win over activeBranch");

		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Samara"),
		});
		const samaraHtml = renderContent(undefined);
		assert.ok(samaraHtml.includes("01.01.2027 00:30"), "Samara profile must render 01.01.2027 00:30 without activeBranch");
		qc.clear();
	});

	it("4. ClinicalSupportModals: resolves activeBranch over profile (incl. org fallback), stamps warranty stages in clinicTz, and mounts SSR", () => {
		const qc = makeQueryClientWithVladBranch();

		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		assert.equal(
			resolveClinicalSupportClinicTimezone(
				{ timezone: "Europe/Moscow" },
				{ id: ORG_ID },
				qc,
			),
			"Asia/Vladivostok",
			"activeBranch looked up via organization.id must beat profile.timezone",
		);

		useAppStore.setState({
			activeClinicId: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(
			resolveClinicalSupportClinicTimezone({ timezone: "Europe/Moscow" }, { id: ORG_ID }, qc),
			"Europe/Moscow",
			"profile.timezone must beat stale draft when activeClinicId is null",
		);

		const stagesVlad = buildCompletedStagesForWarranty(
			[
				null,
				{ name: "Пломба", tooth: 16, code: "A16.07.002" },
				{ name: "Коронка", tooth: 26, date: "2026-10-15" },
			],
			"Asia/Vladivostok",
			NEW_YEAR_BOUNDARY_DATE,
		);
		assert.equal(stagesVlad.length, 2);
		assert.equal(stagesVlad[0]?.performedAt, "2027-01-01");
		assert.equal(stagesVlad[1]?.performedAt, "2026-10-15");

		const stagesMsk = buildCompletedStagesForWarranty(
			[{ name: "Пломба", tooth: 16 }],
			"Europe/Moscow",
			NEW_YEAR_BOUNDARY_DATE,
		);
		assert.equal(stagesMsk[0]?.performedAt, "2026-12-31");

		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const modalHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ClinicalSupportModals, {
					effectiveActiveModal: "warranty_passport",
					isEmergencyModalOpen: false,
					setIsEmergencyModalOpen: () => {},
					isVoiceDictationModalOpen: false,
					setIsVoiceDictationModalOpen: () => {},
					isWarrantyModalOpen: true,
					setIsWarrantyModalOpen: () => {},
					isDoctorShiftModalOpen: false,
					setIsDoctorShiftModalOpen: () => {},
					isInformedConsentModalOpen: false,
					setIsInformedConsentModalOpen: () => {},
					activePatient: { id: PAT_ID, fullName: "Тестова Анна" },
					activeDoctor: { id: DOCTOR_ID, fullName: "Д-р Смирнов" },
					dashboard: buildDashboard("Europe/Moscow"),
					activeAppointment: {
						id: "appt-188",
						completedServices: [{ name: "Пломба", tooth: 16 }],
					},
					appendToEMKField: () => {},
				}),
			),
		);
		assert.ok(modalHtml.includes("Завершенные этапы плана лечения (1 поз.)"));
		qc.clear();
	});

	it("5. All 5 UI files render brand-neutral clinical copy without commercial equipment brands", () => {
		const copilotSettingsHtml = renderToStaticMarkup(
			React.createElement(CopilotSettingsModal, {
				isOpen: true,
				embedded: true,
				initialTab: "radiology",
				onClose: () => {},
			}),
		);
		assert.ok(copilotSettingsHtml.includes('data-testid="copilot-settings-radiology-tab"'));
		assert.ok(copilotSettingsHtml.includes("Аппарат КЛКТ"));
		assert.ok(copilotSettingsHtml.includes("Визиограф"));
		assert.equal(BANNED_UI_BRANDS.test(copilotSettingsHtml), false, "CopilotSettingsModal radiology tab leaked a brand");

		const captureFallbackHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				renderWorkstationSection("workstation.capture_screen", {}, {}, "desktop_native"),
			),
		);
		assert.ok(captureFallbackHtml.includes("Визиограф (рабочая станция)"));
		assert.equal(BANNED_UI_BRANDS.test(captureFallbackHtml), false, "ResultWorkstationSection capture fallback leaked a brand");

		// Dynamic appName passed from live OS window and technical tool-name routing stay intact
		const captureDynamicHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				renderWorkstationSection(
					"capture_romexis_roi",
					{ screen_capture: { appName: "Пользовательское окно 3D" } },
					{},
					"web_browser",
				),
			),
		);
		assert.ok(captureDynamicHtml.includes("Пользовательское окно 3D"));

		const fiscalFallbackHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				renderWorkstationSection("hardware.fiscal_status", { fiscal_device: {} }, {}, "web_browser"),
			),
		);
		assert.ok(fiscalFallbackHtml.includes("Фискальный регистратор"));
		assert.equal(BANNED_UI_BRANDS.test(fiscalFallbackHtml), false, "ResultWorkstationSection fiscal fallback leaked a brand");

		const dicomModalHtml = renderToStaticMarkup(
			React.createElement(DicomImportManagerModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.ok(dicomModalHtml.includes("Наблюдение за папками аппаратов КЛКТ с автопривязкой к карте"));
		assert.equal(BANNED_UI_BRANDS.test(dicomModalHtml), false, "DicomImportManagerModal leaked a brand");

		const dicomHeaderHtml = renderToStaticMarkup(
			React.createElement(DicomImportHeader, {
				isScanning: true,
				onScanNow: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(dicomHeaderHtml.includes("Наблюдение за папками аппаратов КЛКТ с автопривязкой к карте"));
		assert.ok(dicomHeaderHtml.includes("Сканируем"));
		assert.equal(dicomHeaderHtml.includes("Сканирование..."), false);
		assert.equal(BANNED_UI_BRANDS.test(dicomHeaderHtml), false, "DicomImportHeader leaked a brand");

		const stageButtonsHtml = renderToStaticMarkup(
			React.createElement(ImagingStageButtons, {
				onPickFiles: () => {},
				onPickFolder: () => {},
				onOpenRvgCapture: () => {},
				onCaptureCamera: () => {},
			}),
		);
		assert.ok(stageButtonsHtml.includes('title="Прямой захват с визиографа"'));
		assert.equal(BANNED_UI_BRANDS.test(stageButtonsHtml), false, "ImagingStageButtons leaked a brand");
	});
});
