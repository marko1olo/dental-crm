/**
 * batch429RequiresResignLabTel44NdflAnalytics6G.test.tsx
 *
 * 6G behavioral regression suite for Batch429:
 * 1. requiresResign end-to-end client wiring (emrApi, saveOrReviseDiaryAction, DiaryRequiresResignBanner,
 *    VisitEmkCompletionSection, MedicalRecordStudioModal, RecordDiariesTab).
 * 2. Lab & Telephony 44px mobile touch targets across 640-767px (sm: -> md:).
 * 3. doctorPayslipHtmlExporter progressive NDFL label (no stale 13-15%).
 * 4. AnalyticsInsightsPanel / AnalyticsForecastLtvSubtab (no LTV jargon, no silent ?? 0 on Day 1).
 * 5. PnlMobileCards (no silent .slice(0, 6) drop — honest expand/collapse toggle).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DoctorPayrollResult } from "@dental/shared/payroll";
import type { ManagerialPnlReport } from "@dental/shared";
import {
	fetchVisitDiaryByVisitIdApi,
	parseDiarySaveOutcome,
} from "../services/emrApi";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage";
import { executeSaveOrReviseDiary } from "../components/visit/emkTabModules/saveOrReviseDiaryAction";
import { DiaryRequiresResignBanner } from "../components/emr/record/DiaryRequiresResignBanner";
import { VisitEmkCompletionSection } from "../components/visit/emkTab/VisitEmkCompletionSection";
import { MedicalRecordStudioModal } from "../components/emr/MedicalRecordStudioModal";
import { RecordDiariesTab } from "../components/emr/record/tabs/RecordDiariesTab";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import { LabOrderCardActions } from "../components/lab/orderCardModules/LabOrderCardActions";
import { DentalLab3dMasterGrid } from "../components/lab/shades/DentalLab3dMasterGrid";
import { DentalLabClassicalGrid } from "../components/lab/shades/DentalLabClassicalGrid";
import { DentalLabShadeHeader } from "../components/lab/shades/DentalLabShadeHeader";
import { LabTrackingPipelineStages } from "../components/lab/trackingDrawerModules/LabTrackingPipelineStages";
import { DentalLabKanbanCardMenuItem } from "../components/lab/kanbanModules/DentalLabKanbanCardMenuItem";
import type { DentalLabOrderData } from "../components/lab/labMath";
import { CallAudioPlaybackControls } from "../components/telephony/audioPlayer/CallAudioPlaybackControls";
import { CallAudioTranscriptView } from "../components/telephony/audioPlayer/CallAudioTranscriptView";
import { TelephonyPopoverDialer } from "../components/telephony/headerCapsule/TelephonyPopoverDialer";
import { TelephonyPopoverHistory } from "../components/telephony/headerCapsule/TelephonyPopoverHistory";
import { TelephonySoftphonePopover } from "../components/telephony/headerCapsule/TelephonySoftphonePopover";
import { IncomingCallActionFooter } from "../components/telephony/incomingCallPopupModules/IncomingCallActionFooter";
import type { IncomingCallPopupController } from "../components/telephony/incomingCallPopupModules/types";
import { generateDoctorPayslipHtml } from "../components/payroll/exports/doctorPayslipHtmlExporter";
import { AnalyticsInsightsPanel } from "../components/analytics/AnalyticsInsightsPanel";
import { AnalyticsForecastLtvSubtab } from "../components/analytics/insights/AnalyticsForecastLtvSubtab";
import { PnlMobileCards } from "../components/finance/pnl/dashboardModules/PnlMobileCards";

const VISIT_UUID = "01940000-0000-7000-8000-000000000101";
const PATIENT_UUID = "01940000-0000-7000-8000-000000000202";
const DIARY_UUID_1 = "01940000-0000-7000-8000-000000000301";
const DIARY_UUID_2 = "01940000-0000-7000-8000-000000000302";

const noop = () => {};
const asyncNoop = async () => {};

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => {
			store.set(k, v);
		},
		removeItem: (k: string) => {
			store.delete(k);
		},
		clear: () => store.clear(),
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

function makeSamplePayroll(overrides: Partial<DoctorPayrollResult> = {}): DoctorPayrollResult {
	return {
		doctorId: "doc-429",
		doctorName: "Врач Тестовый",
		specialtyTitleRu: "Стоматолог-терапевт",
		periodLabelRu: "2026-12-01 — 2026-12-31",
		taxRegime: "employee",
		payoutModel: "percentage",
		baseCommissionPercent: 30,
		totalGrossRevenueKop: 100_000_000,
		totalLabDeductionsKop: 0,
		totalMaterialDeductionsKop: 0,
		totalNetBaseKop: 100_000_000,
		totalRefundDeductionsKop: 0,
		totalRefundClawbackKop: 0,
		refundedServicesCount: 0,
		stornoItems: [],
		warrantyServicesCount: 0,
		earnedBaseCommissionKop: 30_000_000,
		kpiBonusPercent: 0,
		kpiBonusEarnedKop: 0,
		kpiTierBadgeRu: "Базовый",
		earnedRetailCommissionKop: 0,
		grossPayoutBeforeTaxKop: 30_000_000,
		ndfl13TaxKop: 3_120_000,
		ndfl15TaxKop: 900_000,
		ndflTaxKop: 4_020_000,
		isProgressiveTaxApplied: true,
		netPayoutToDoctorKop: 25_980_000,
		minimumGuaranteeApplied: false,
		manualAdjustmentKop: 0,
		serviceCount: 10,
		...overrides,
	};
}

function makeSamplePnl(expenseCount: number): ManagerialPnlReport {
	const statutoryExpenses = Array.from({ length: expenseCount }, (_, i) => ({
		reasonId: i + 1,
		titleRu: `Статья расхода ${i + 1}`,
		isLocked: false,
		amountRub: 10_000,
		shareOfExpensesPct: Number((100 / Math.max(1, expenseCount)).toFixed(1)),
		costNature: i % 3 === 0 ? ("direct_cogs" as const) : i % 3 === 1 ? ("opex" as const) : ("taxes" as const),
	}));
	return {
		period: { from: "2026-12-01", to: "2026-12-31" },
		clinicName: "Клиника Б429",
		grossRevenueRub: 500_000,
		departmentRevenue: [],
		cashBoxRevenue: [],
		directLabCostRub: 50_000,
		directMaterialsCostRub: 40_000,
		directDoctorPieceRateRub: 100_000,
		totalCogsRub: 190_000,
		grossProfitRub: 310_000,
		grossMarginPct: 62,
		adminStaffPayrollRub: 50_000,
		statutoryExpenses,
		totalOpexRub: 90_000,
		ebitdaRub: 220_000,
		ebitdaMarginPct: 44,
		taxesRub: 30_000,
		netProfitRub: 190_000,
		netMarginPct: 38,
		isProfitable: true,
		totalExpensesRub: 310_000,
		breakEven: {
			fixedCostsRub: 120_000,
			variableCostsRub: 190_000,
			contributionMarginRub: 310_000,
			contributionMarginRatio: 0.62,
			breakEvenRevenueRub: 193_548,
			breakEvenVisitsCount: 20,
			marginOfSafetyRub: 306_452,
			marginOfSafetyPct: 61.3,
			isBreakEvenReached: true,
		},
		chairEconomics: {
			activeChairsCount: 1,
			totalOperatingHours: 160,
			totalOccupiedHours: 100,
			chairOccupancyRatePct: 62.5,
			costPerAvailableChairHourRub: 1938,
			costPerOccupiedChairHourRub: 3100,
			revenuePerChairRub: 500_000,
			profitPerChairRub: 190_000,
			chairs: [],
		},
	};
}

function renderInteractivePnlMobileCards(report: ManagerialPnlReport, expandInitial: boolean): string {
	const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
	const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
	const prevH = internals.H;
	let clicked = false;
	const expand = (node: unknown, currentState: boolean): unknown => {
		if (Array.isArray(node)) return node.map((child) => expand(child, currentState));
		if (!React.isValidElement(node)) return node;
		const el = node as React.ReactElement<Record<string, unknown>>;
		if (el.type === PnlMobileCards) {
			internals.H = {
				useState: () => [
					currentState,
					(updater: boolean | ((prev: boolean) => boolean)) => {
						const next = typeof updater === "function" ? updater(currentState) : updater;
						clicked = next === !currentState;
					},
				],
				useRef: <T,>(init: T) => ({ current: init }),
				useMemo: <T,>(fn: () => T) => fn(),
				useCallback: <T,>(fn: T) => fn,
				useEffect: () => {},
				useLayoutEffect: () => {},
				useDebugValue: () => {},
				useId: () => "b429-pnl",
				useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
				useSyncExternalStore: <T,>(_sub: () => () => void, getSnap: () => T) => getSnap(),
			};
			const rendered = (el.type as (p: Record<string, unknown>) => unknown)(el.props);
			return expand(rendered, currentState);
		}
		if (typeof el.type === "function") {
			internals.H = {
				useState: <T,>(init: T | (() => T)) => [typeof init === "function" ? (init as () => T)() : init, noop],
				useRef: <T,>(init: T) => ({ current: init }),
				useMemo: <T,>(fn: () => T) => fn(),
				useCallback: <T,>(fn: T) => fn,
				useEffect: () => {},
				useLayoutEffect: () => {},
				useDebugValue: () => {},
				useId: () => "b429-pnl-inner",
				useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
				useSyncExternalStore: <T,>(_sub: () => () => void, getSnap: () => T) => getSnap(),
			};
			const rendered = (el.type as (p: Record<string, unknown>) => unknown)(el.props);
			return expand(rendered, currentState);
		}
		if (el.props["data-testid"] === "pnl-mobile-toggle-all-expenses" && typeof el.props.onClick === "function") {
			(el.props.onClick as () => void)();
		}
		if (el.props.children === undefined) return el;
		return { ...el, props: { ...el.props, children: expand(el.props.children, currentState) } };
	};
	try {
		const tree = expand(React.createElement(PnlMobileCards, { report }), expandInitial);
		if (expandInitial === false && report.statutoryExpenses.length > 6) {
			assert.equal(clicked, true, "Clicking pnl-mobile-toggle-all-expenses must flip state");
		}
		return renderToStaticMarkup(tree as React.ReactElement);
	} finally {
		internals.H = prevH;
	}
}

describe("Batch429 — requiresResign UI, Lab/Tel 44px, NDFL 2025, Analytics & PnL Mobile (6G)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	const originalLocalStorage = globalThis.localStorage;

	beforeEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const ls = createMemoryStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-tok",
		});
		Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: ls,
				location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" },
				dispatchEvent: () => true,
				setTimeout: globalThis.setTimeout,
				clearTimeout: globalThis.clearTimeout,
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
		else Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true, writable: true });
		if (originalLocalStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
		else Object.defineProperty(globalThis, "localStorage", { value: originalLocalStorage, configurable: true, writable: true });
	});

	it("1. emrApi reads requiresResign, diaryHash, lockedAt and parses upsert/revise outcomes safely", async () => {
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: {
						diary: {
							id: DIARY_UUID_1,
							isLocked: true,
							requiresResign: true,
							diaryHash: "sha256-abc",
							lockedAt: "2026-12-30T10:00:00.000Z",
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const found = await fetchVisitDiaryByVisitIdApi(VISIT_UUID);
		assert.deepEqual(found, {
			id: DIARY_UUID_1,
			isLocked: true,
			requiresResign: true,
			diaryHash: "sha256-abc",
			lockedAt: "2026-12-30T10:00:00.000Z",
		});

		assert.deepEqual(
			parseDiarySaveOutcome({ success: true, id: DIARY_UUID_1, hash: "h-1", requiresResign: true }),
			{ id: DIARY_UUID_1, hash: "h-1", requiresResign: true },
		);
		assert.deepEqual(
			parseDiarySaveOutcome({ success: true, hash: "h-2", revisionCount: 2, cryptoSignatureAttached: false }),
			{ hash: "h-2", cryptoSignatureAttached: false },
		);
		assert.deepEqual(parseDiarySaveOutcome("broken-payload"), {});
	});

	it("2. executeSaveOrReviseDiary reports requiresResign via onOutcome on both upsert and revise paths", async () => {
		globalThis.fetch = (async (input: URL | RequestInfo) => {
			const url = String(input);
			if (url.endsWith("/revise")) {
				return new Response(
					JSON.stringify({ success: true, hash: "rev-hash", revisionCount: 2, cryptoSignatureAttached: false }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ success: true, id: DIARY_UUID_1, hash: "upsert-hash", requiresResign: true }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		let upsertOutcome: ReturnType<typeof parseDiarySaveOutcome> | null = null;
		const upsertOk = await executeSaveOrReviseDiary({
			effectiveVisitId: VISIT_UUID,
			effectivePatientId: PATIENT_UUID,
			visitNoteForm: { complaint: "Боль", diagnosis: "K02.1", treatmentPlan: "Пломба" },
			effectiveActiveTooth: 16,
			isSignedVisit: false,
			isRevisingVisitNote: false,
			onOutcome: (o) => {
				upsertOutcome = o;
			},
		});
		assert.equal(upsertOk, true);
		assert.deepEqual(upsertOutcome, { id: DIARY_UUID_1, hash: "upsert-hash", requiresResign: true });

		let reviseOutcome: ReturnType<typeof parseDiarySaveOutcome> | null = null;
		const reviseOk = await executeSaveOrReviseDiary({
			effectiveVisitId: VISIT_UUID,
			effectivePatientId: PATIENT_UUID,
			visitNoteForm: { diaryId: DIARY_UUID_1, complaint: "Боль", diagnosis: "K02.1", treatmentPlan: "Пломба" },
			effectiveActiveTooth: 16,
			isSignedVisit: true,
			isRevisingVisitNote: true,
			onOutcome: (o) => {
				reviseOutcome = o;
			},
		});
		assert.equal(reviseOk, true);
		assert.deepEqual(reviseOutcome, { id: DIARY_UUID_1, hash: "rev-hash", cryptoSignatureAttached: false, requiresResign: true });
	});

	it("3. DiaryRequiresResignBanner, VisitEmkCompletionSection, MedicalRecordStudioModal, and RecordDiariesTab expose honest resign UI", () => {
		const bannerHtml = renderToStaticMarkup(
			React.createElement(DiaryRequiresResignBanner, {
				onResignClick: noop,
			}),
		);
		assert.ok(bannerHtml.includes("Требуется повторная подпись"));
		assert.ok(bannerHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(bannerHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(bannerHtml.includes("Подписать заново"));
		assert.equal(/\sdisabled(?==|[\s>])/.test(bannerHtml), false);

		const hiddenCompletion = renderToStaticMarkup(
			React.createElement(VisitEmkCompletionSection, {
				isSignedVisit: true,
				diaryRequiresResign: false,
				isRevisingVisitNote: false,
				setIsRevisingVisitNote: noop,
				handleSaveVisitNote: asyncNoop,
				handleCompleteVisitAndGenerateReceipt: asyncNoop,
				isCompletingVisit: false,
				completionResult: null,
				setIsSbpQrModalOpen: noop,
				activeEmkTab: "all",
				setActiveEmkTab: noop,
			}),
		);
		assert.equal(hiddenCompletion.includes("visit-diary-requires-resign-banner"), false);

		const resignCompletion = renderToStaticMarkup(
			React.createElement(VisitEmkCompletionSection, {
				isSignedVisit: true,
				diaryRequiresResign: true,
				resignDiaryMeta: { id: DIARY_UUID_1, hash: "h-1", lockedAt: null },
				ensureDiaryForResign: async () => ({ id: DIARY_UUID_1, hash: "h-1" }),
				onResignDiary: asyncNoop,
				isRevisingVisitNote: false,
				setIsRevisingVisitNote: noop,
				handleSaveVisitNote: asyncNoop,
				handleCompleteVisitAndGenerateReceipt: asyncNoop,
				isCompletingVisit: false,
				completionResult: null,
				setIsSbpQrModalOpen: noop,
				activeEmkTab: "all",
				setActiveEmkTab: noop,
			}),
		);
		assert.ok(resignCompletion.includes('data-testid="visit-diary-requires-resign-banner"'));
		assert.ok(resignCompletion.includes('data-testid="btn-visit-diary-resign"'));
		assert.ok(resignCompletion.includes("Подписать заново"));

		const modalHtml = renderToStaticMarkup(
			React.createElement(MedicalRecordStudioModal, {
				isOpen: true,
				onClose: noop,
				visitId: VISIT_UUID,
				patientId: PATIENT_UUID,
				isLocked: true,
				status: "signed",
				initialTab: "overview",
				initialData: {
					requiresResign: true,
					diaryId: DIARY_UUID_1,
					diaryHash: "h-modal",
				} as React.ComponentProps<typeof MedicalRecordStudioModal>["initialData"],
			}),
		);
		assert.ok(modalHtml.includes("Требуется повторная подпись"));
		assert.equal(modalHtml.includes("Подписано врачом"), false, "Must never lie as signed while requiresResign is true");
		assert.ok(modalHtml.includes('data-testid="emr-modal-requires-resign-banner"'));
		assert.ok(modalHtml.includes("Перейти к подписи"));

		const multiDiaryHtml = renderToStaticMarkup(
			React.createElement(RecordDiariesTab, {
				formData: {
					...DEFAULT_MEDICAL_CARD_DATA,
					visitDiaries: [
						{
							id: DIARY_UUID_1,
							entryDate: "2026-12-29",
							entryTime: "10:00",
							doctorFullName: "Врач А",
							doctorSpecialty: "Терапевт",
							toothNumber: "16",
							subjectiveComplaints: "Нет",
							objectiveStatusLocalis: "Норма",
							assessmentDiagnosisText: "Осмотр",
							assessmentIcd10Code: "Z01.2",
							procedureProtocol: "Осмотр",
							digitalSignatureHash: "sig-keep",
						},
						{
							id: DIARY_UUID_2,
							entryDate: "2026-12-30",
							entryTime: "11:00",
							doctorFullName: "Врач Б",
							doctorSpecialty: "Терапевт",
							toothNumber: "26",
							subjectiveComplaints: "Боль",
							objectiveStatusLocalis: "Кариес",
							assessmentDiagnosisText: "Кариес дентина",
							assessmentIcd10Code: "K02.1",
							procedureProtocol: "Пломбирование",
							digitalSignatureHash: "sig-stale",
						},
					],
				},
				requiresResign: true,
				resignDiaryId: DIARY_UUID_2,
				resignDiaryHash: "h-2",
				onOpenInternalProtocolGenerator: noop,
			}),
		);
		assert.equal(multiDiaryHtml.includes('data-testid="diary-requires-resign-banner-0"'), false, "Unrelated diary 0 must not be flagged");
		assert.ok(multiDiaryHtml.includes('data-testid="diary-requires-resign-banner-1"'));
		assert.ok(multiDiaryHtml.includes("sig-keep"));
		assert.equal(multiDiaryHtml.includes("Заверено УКЭП: sig-stale"), false, "Stale signature hash must be hidden when resign is required");
	});

	it("4. Lab and Telephony components enforce 44px touch targets across 640-767px (md: instead of sm:)", () => {
		const sampleOrder: DentalLabOrderData = {
			id: "ord-429",
			orderNumber: "ЗТЛ-429",
			patientId: "pt-1",
			patientName: "Пациент",
			doctorName: "Врач",
			toothNumber: 16,
			teeth: [16],
			constructionType: "single_crown",
			material: "zirconia_multilayer",
			shade: "A2",
			labName: "Лаб",
			status: "in_progress",
			currentStage: "in_progress",
			priceRub: 20000,
			labCostRub: 7000,
			dueDate: "2026-12-31",
			createdAt: "2026-12-20",
			secureToken: "tok-429",
		};

		const labHtml = [
			renderToStaticMarkup(
				React.createElement(LabOrderCardActions, {
					order: sampleOrder,
					openMenuOrderId: null,
					setOpenMenuOrderId: noop,
					handleOpenPrintOrder: noop,
					handleOpenTracking: noop,
					handleAttach3DScan: noop,
					handleAttachBitePhoto: noop,
					handleTechnicianComment: noop,
					handleRepeatFitting: noop,
					handleReclamation: noop,
					handleOpenEditOrder: noop,
					copyPortalLink: noop,
					handleOpenReadyInClinicPrompt: noop,
				}),
			),
			renderToStaticMarkup(React.createElement(DentalLab3dMasterGrid, { selectedShade: "2M2", onSelectShade: noop })),
			renderToStaticMarkup(React.createElement(DentalLabClassicalGrid, { selectedShade: "A2", onSelectShade: noop })),
			renderToStaticMarkup(React.createElement(DentalLabShadeHeader, { currentSystem: "classical", onSystemChange: noop, selectedShade: "A2", showBleachTab: true })),
			renderToStaticMarkup(React.createElement(LabTrackingPipelineStages, { activeStage: "in_progress", currentStageIndex: 1, handleAdvanceStage: noop })),
			renderToStaticMarkup(React.createElement(DentalLabKanbanCardMenuItem, { icon: React.createElement("span"), label: "Печать", onClick: noop })),
		].join("\n");

		assert.equal(/sm:(?:min-h-\[3|h-[89](?![0-9])|min-w-\[3|w-[89](?![0-9]))/.test(labHtml), false, "Lab controls must not shrink below 44px at sm:");
		assert.ok(labHtml.includes("md:min-h-[32px]"));
		assert.ok(labHtml.includes("md:min-h-[36px]"));
		assert.ok(labHtml.includes("md:min-h-[38px]"));

		const mockCall = {
			id: "call-1",
			callId: "call-1",
			phone: "+79990001122",
			direction: "inbound" as const,
			status: "ringing" as const,
			patientName: "Пациент",
			patientId: PATIENT_UUID,
			timestamp: new Date().toISOString(),
		};
		const mockCtrl: IncomingCallPopupController = {
			currentCall: mockCall,
			activeCall: mockCall,
			activeLineId: 1,
			secondaryLine: {
				lineId: 2,
				status: "idle",
				call: null,
			},
			elapsedSeconds: 0,
			resolvedPatient: null,
			patientInsight: null,
			financialSummary: {
				balanceRub: null,
				debtRub: null,
				bonusPoints: null,
				familyDepositRub: null,
				lastPaymentDate: null,
			},
			lastVisitSummary: null,
			upcomingAppointment: null,
			somaticAlerts: [],
			allergyAlerts: [],
			acutePainAlerts: [],
			activeTreatmentPlan: {
				hasActivePlan: false,
				remainingAmountRub: null,
				totalAmountRub: null,
				progressPercent: null,
				stagesCount: 0,
				nextStageTitle: null,
			},
			callAttribution: null,
			callerName: "Пациент",
			formattedPhone: "+7 999 000-11-22",
			initials: "П",
			avatarColors: { bg: "var(--paper-soft)", text: "var(--ink)" },
			isKnownPatient: true,
			patientCategory: "known",
			providerLabel: "АТС",
			isServerLookupLoading: false,
			isMuted: false,
			isDndActive: false,
			isConnected: true,
			isDoctorMode: false,
			suppressCallModal: false,
			isFullScreenStudioActive: false,
			isCallDrawerOpen: false,
			isPopupExpanded: false,
			isCallAnswered: false,
			isCallEnded: false,
			smsCopied: false,
			newPatientNameInput: "",
			showTransferPanel: false,
			transferType: "blind",
			showBadgeMoreMenu: false,
			showQuickBooking: false,
			showOutcomePanel: false,
			isCreatingPatient: false,
			isCapturingLead: false,
			quickSlots: [],
			currentView: "schedule",
			selectedWorkspaceRole: "administrator",
			setIsExpanded: noop,
			setNewPatientNameInput: noop,
			setShowTransferPanel: noop,
			setTransferType: noop,
			setShowBadgeMoreMenu: noop,
			setShowQuickBooking: noop,
			setShowOutcomePanel: noop,
			closeCallDrawer: noop,
			dismissCall: noop,
			toggleMute: noop,
			handleToggleCardDrawer: noop,
			handleOpenFullPatientView: noop,
			handleQuickBook: noop,
			handleQuickCreatePatient: asyncNoop,
			handleCaptureLead: asyncNoop,
			handleSendWhatsAppConfirmation: noop,
			handleCopySmsConfirmation: noop,
			handleAnswerCall: noop,
			handleReject: noop,
			handleEndCall: noop,
			handleSwitchAndAnswerSecondaryLine: noop,
			handleResumeSecondaryLine: noop,
			handleCopyPhone: noop,
			handleToggleDnd: noop,
			handleRecordOutcome: noop,
			handleStartQuickCreateFromMenu: noop,
		};

		const telHtml = [
			renderToStaticMarkup(
				React.createElement(CallAudioPlaybackControls, {
					isPlaying: false,
					onTogglePlay: noop,
					currentTime: 0,
					audioDuration: 60,
					onSkip: noop,
					playbackSpeed: 1,
					onSetPlaybackSpeed: noop,
					isMuted: false,
					onToggleMute: noop,
					recordingUrl: "https://example.invalid/rec.mp3",
					blobAudioSrc: null,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CallAudioTranscriptView, {
					transcriptUtterances: [],
					currentTime: 0,
					onSeekToUtterance: noop,
					showTranscript: true,
					onToggleShowTranscript: noop,
					copiedTranscript: false,
					onCopyTranscript: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(TelephonyPopoverDialer, {
					dialNumber: "123",
					onDialNumberChange: noop,
					onStartCall: noop,
					dialInputRef: { current: null },
				}),
			),
			renderToStaticMarkup(
				React.createElement(TelephonyPopoverHistory, {
					history: [
						{
							id: "h-1",
							callId: "h-1",
							phone: "+79990001122",
							direction: "inbound",
							status: "missed",
							timestamp: "2026-12-30T10:00:00Z",
						},
					],
					onRedial: noop,
					onOpenDrawer: noop,
				}),
			),
			renderToStaticMarkup(React.createElement(TelephonySoftphonePopover, { onClose: noop })),
			renderToStaticMarkup(React.createElement(IncomingCallActionFooter, { ctrl: mockCtrl })),
		].join("\n");

		assert.equal(/sm:(?:min-h-\[3|min-h-\[40px\]|h-[89](?![0-9])|min-w-\[3|w-[89](?![0-9]))/.test(telHtml), false, "Telephony controls must not shrink below 44px at sm:");
		assert.equal(telHtml.includes("min-h-[32px] md:min-h-[28px]"), false, "Speed buttons must be >=44px on mobile too");
		assert.ok(telHtml.includes("min-h-[44px] md:min-h-[28px]"));
		assert.ok(telHtml.includes("md:min-h-[32px]"));
		assert.ok(telHtml.includes("md:min-h-[38px]"));
		assert.ok(telHtml.includes("md:min-h-[40px]"));
	});

	it("5. doctorPayslipHtmlExporter prints honest progressive NDFL scale label without stale 13-15%", () => {
		const progressiveHtml = generateDoctorPayslipHtml(
			makeSamplePayroll({ isProgressiveTaxApplied: true }),
			"Клиника Б429",
		);
		assert.ok(progressiveHtml.includes("Удержан НДФЛ (прогрессивная шкала, ст. 224, п. 6 ст. 225 НК РФ):"));
		assert.equal(/13[-–]15%/.test(progressiveHtml), false, "Must never advertise obsolete 13-15% cap");

		const flatHtml = generateDoctorPayslipHtml(
			makeSamplePayroll({ isProgressiveTaxApplied: false, ndfl15TaxKop: 0 }),
			"Клиника Б429",
		);
		assert.ok(flatHtml.includes("Удержан НДФЛ 13% (п. 6 ст. 225 НК РФ):"));

		const selfEmployedHtml = generateDoctorPayslipHtml(
			makeSamplePayroll({ taxRegime: "self_employed", ndflTaxKop: 0, ndfl13TaxKop: 0, ndfl15TaxKop: 0 }),
			"Клиника Б429",
		);
		assert.ok(selfEmployedHtml.includes("ИП / Самозанятый"));
	});

	it("6. Analytics removes LTV jargon and silent ?? 0 on unloaded forecasts", () => {
		const panelHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: true,
				isSoloDoctor: false,
			}),
		);
		assert.ok(panelHtml.includes("Прогноз и доход"));
		assert.equal(/\bLTV\b/.test(panelHtml), false, "Visible RU analytics tab must not expose LTV jargon");

		const subtabHtml = renderToStaticMarkup(
			React.createElement(AnalyticsForecastLtvSubtab, { isSoloDoctor: false }),
		);
		assert.ok(subtabHtml.includes("Когорты и доход на пациента"));
		assert.equal(/\bLTV\b/.test(subtabHtml), false, "Visible RU analytics subtab must not expose LTV jargon");
		assert.ok(subtabHtml.includes("Когорт: —"));
		assert.equal(subtabHtml.includes("Когорт: 0"), false, "Must not show fake 0 cohorts before load");
		assert.equal(/0\s*₽/.test(subtabHtml), false, "Unloaded Day 1 forecast must render — instead of 0 ₽");
	});

	it("7. PnlMobileCards avoids silent .slice(0, 6) loss and toggles all rows honestly", () => {
		const pnl6 = makeSamplePnl(6);
		const html6 = renderToStaticMarkup(React.createElement(PnlMobileCards, { report: pnl6 }));
		assert.equal(html6.includes("pnl-mobile-toggle-all-expenses"), false);
		assert.ok(html6.includes("Статья расхода 6"));

		const pnl9 = makeSamplePnl(9);
		const collapsedHtml = renderInteractivePnlMobileCards(pnl9, false);
		assert.ok(collapsedHtml.includes("Статья расхода 6"));
		assert.equal(collapsedHtml.includes("Статья расхода 7"), false);
		assert.ok(collapsedHtml.includes("Показано 6 из 9 · ещё 3 статьи"));
		assert.ok(collapsedHtml.includes("Показать все 9"));

		const collapsed7 = renderInteractivePnlMobileCards(makeSamplePnl(7), false);
		assert.ok(collapsed7.includes("Показано 6 из 7 · ещё 1 статья"));

		const collapsed8 = renderInteractivePnlMobileCards(makeSamplePnl(8), false);
		assert.ok(collapsed8.includes("Показано 6 из 8 · ещё 2 статьи"));

		const collapsed11 = renderInteractivePnlMobileCards(makeSamplePnl(11), false);
		assert.ok(collapsed11.includes("Показано 6 из 11 · ещё 5 статей"));

		const expandedHtml = renderInteractivePnlMobileCards(pnl9, true);
		assert.ok(expandedHtml.includes("Статья расхода 7"));
		assert.ok(expandedHtml.includes("Статья расхода 9"));
		assert.ok(expandedHtml.includes("Свернуть список"));
	});
});
