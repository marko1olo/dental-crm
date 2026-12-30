/**
 * Batch164 — Honest 6G Regression Suite for `effectiveClinicTimezone` Part 4 across all 9 visit files.
 *
 * Verifies:
 * - Strict priority: explicit -> activeBranch (QueryClient) -> dashboard.clinicSettings.profile -> clinicProfileDraft (Day 1) -> Europe/Moscow
 * - `activeBranch.timezone` beats `profile.timezone` across New Year midnight `2026-12-31T20:30:00.000Z`
 *   (`Europe/Moscow` 31.12 23:30 vs `Europe/Samara` 01.01 00:30 vs `Asia/Vladivostok` 01.01 06:30)
 * - Midnight appointment filtering does NOT drop UTC ISO timestamps (`startsAt.slice(0, 10)` bug fixed)
 * - SSR safety without `AppLogicContext` / `QueryClientProvider` (Zustand v5 + React 19 `useSyncExternalStore`)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_CLINIC_TIMEZONE,
	type Appointment,
	type Dashboard,
} from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import { VisitIntakeCockpit } from "../components/visit/VisitIntakeCockpit.js";
import { VisitSummaryModal } from "../components/visit/VisitSummaryModal.js";
import { useConsentContextBuilder } from "../components/visit/consents/hooks/useConsentContextBuilder.js";
import {
	VisitEmkModals,
	buildInitialVisitDiaryEntry,
} from "../components/visit/emkTab/VisitEmkModals.js";
import { ChairsideProtocolsSection } from "../components/visit/mobileChairside/ChairsideProtocolsSection.js";
import {
	VisitSummarySequentialFlow,
	resolveSequentialFlowTimezone,
} from "../components/visit/summaryModal/VisitSummarySequentialFlow.js";
import { buildNextStageAppointmentDraft } from "../components/visit/summaryModal/useVisitSummaryModalState.js";
import {
	buildFastPrintVisitData,
	scheduleNextVisitFromFooterAction,
} from "../components/visit/view/VisitActionFooter.js";
import {
	selectContinuityPatientId,
	useVisitProtocolSync,
} from "../components/visit/view/viewStateModules/useVisitProtocolSync.js";

const ORG_ID = "01960f00-1234-7000-8000-000000000164";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b164";
const BRANCH_SAMARA_ID = "01960f00-1234-7000-8000-00000000b165";
const DOCTOR_ID = "01960f00-1234-7000-8000-00000000d164";
const CHAIR_ID = "01960f00-1234-7000-8000-00000000c164";
const PAT_OLD_DAY_ID = "01960f00-1234-7000-8000-00000000a101";
const PAT_NEW_DAY_ID = "01960f00-1234-7000-8000-00000000a102";

const INSTANT_SAMARA_NEW_YEAR = new Date("2026-12-31T20:30:00.000Z");
// 2026-12-31T20:30:00Z -> MSK: 2026-12-31 23:30 | SAMT: 2027-01-01 00:30 | VLAT: 2027-01-01 06:30
const INSTANT_VLAD_NEW_YEAR = new Date("2026-12-31T14:30:00.000Z");
// 2026-12-31T14:30:00Z -> MSK: 2026-12-31 17:30 | SAMT: 2026-12-31 18:30 | VLAT: 2027-01-01 00:30

const initialStoreState = useAppStore.getState();

function buildDashboard(
	timezone: string,
	appointments: Appointment[] = [],
	organizationId = ORG_ID,
): Dashboard {
	const base = createOfflineFallbackDashboard();
	const currentSettings = base.clinicSettings;
	const currentProfile = currentSettings?.profile;
	const { todayIso: _ignoredTodayIso, ...baseWithoutTodayIso } = base;
	return {
		...baseWithoutTodayIso,
		appointments,
		patients: [],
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

function makeQueryClientWithBranches(organizationId = ORG_ID): QueryClient {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	qc.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
		{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
	]);
	return qc;
}

function seedBranchesOnDefaultClient(organizationId = ORG_ID): void {
	denteQueryClient.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
		{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
	]);
}

describe("Batch164 Part 4: effectiveClinicTimezone across 9 visit files", () => {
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

	it("1. VisitIntakeCockpit filters UTC ISO midnight appointments by activeBranch timezone (no slice drift)", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: INSTANT_SAMARA_NEW_YEAR });
		const qc = makeQueryClientWithBranches();
		const apptVladOnlyToday: Appointment = {
			id: "appt-ny-1",
			organizationId: ORG_ID,
			patientId: PAT_NEW_DAY_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			startsAt: "2026-12-31T20:15:00.000Z", // MSK 31.12 23:15, SAMT 01.01 00:15, VLAT 01.01 06:15
			endsAt: "2026-12-31T20:45:00.000Z",
			status: "planned",
			reason: "Ночной осмотр",
			comment: null,
		};

		// Branch Vladivostok overrides profile Moscow: at 2026-12-31T20:30Z,
		// Vladivostok today is 2027-01-01 while Moscow today is 2026-12-31.
		// 1) 2026-12-31T12:00Z is 2026-12-31 22:00 in Vladivostok (YESTERDAY) vs 2026-12-31 15:00 in Moscow (TODAY).
		//    If activeBranch were dropped, btn-intake-start-next would wrongly APPEAR!
		const apptMskOnlyToday: Appointment = {
			...apptVladOnlyToday,
			id: "appt-msk-only",
			startsAt: "2026-12-31T12:00:00.000Z",
			endsAt: "2026-12-31T12:30:00.000Z",
		};
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow", [apptMskOnlyToday]),
		});
		const vladExcludesYesterdayHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(VisitIntakeCockpit, {
					dashboard: buildDashboard("Europe/Moscow", [apptMskOnlyToday]),
					onSelectPatient: () => {},
					onEmergencyIntake: () => {},
				}),
			),
		);
		assert.equal(
			vladExcludesYesterdayHtml.includes('id="btn-intake-start-next"'),
			false,
			"Vladivostok branch (today 2027-01-01) must exclude 2026-12-31T12:00Z (31.12 22:00 VLAT), unlike Moscow profile (31.12 15:00 MSK)",
		);

		// 2) 2026-12-31T20:15Z is 2027-01-01 06:15 in Vladivostok -> MUST stay included (catches startsAt.slice(0, 10) bug!)
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow", [apptVladOnlyToday]),
		});
		const vladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(VisitIntakeCockpit, {
					dashboard: buildDashboard("Europe/Moscow", [apptVladOnlyToday]),
					onSelectPatient: () => {},
					onEmergencyIntake: () => {},
				}),
			),
		);
		assert.ok(vladHtml.includes('id="btn-intake-start-next"'), "Vladivostok branch sees 2026-12-31T20:15Z as 2027-01-01 today");

		// Switch to Europe/Samara profile (no branch) at 2026-12-31T20:30Z -> appt 2026-12-31T14:30Z is YESTERDAY (31.12 18:30)
		const apptDec31Samara: Appointment = {
			...apptVladOnlyToday,
			id: "appt-dec31-sam",
			startsAt: "2026-12-31T14:30:00.000Z",
			endsAt: "2026-12-31T15:00:00.000Z",
		};
		useAppStore.setState({ activeClinicId: null });
		const samaraHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(VisitIntakeCockpit, {
					dashboard: buildDashboard("Europe/Samara", [apptDec31Samara]),
					onSelectPatient: () => {},
					onEmergencyIntake: () => {},
				}),
			),
		);
		assert.equal(samaraHtml.includes('id="btn-intake-start-next"'), false, "Samara live excludes 2026-12-31T14:30Z when today is 2027-01-01");

		// HQ mode "all" ignores branch cache and honors live profile.timezone = Europe/Moscow
		useAppStore.setState({ activeClinicId: "all" });
		const hqMskHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(VisitIntakeCockpit, {
					dashboard: buildDashboard("Europe/Moscow", [apptDec31Samara]),
					onSelectPatient: () => {},
					onEmergencyIntake: () => {},
				}),
			),
		);
		assert.ok(hqMskHtml.includes('id="btn-intake-start-next"'), "HQ mode 'all' keeps Moscow today 2026-12-31");
		qc.clear();
	});

	it("2. VisitSummaryModal propagates activeBranch timezone to VisitSummaryModalContent (signature stamp) and supports SSR without AppLogicContext", () => {
		const qc = makeQueryClientWithBranches();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Samara"),
		});
		const diary = {
			complaints: "",
			anamnesis: "",
			statusLocalis: "",
			diagnosisIcd10: "K02.1",
			diagnosisTooth: "16",
			treatmentDescription: "",
			complications: "",
			comorbidities: "",
		};
		const patient = { id: PAT_NEW_DAY_ID, fullName: "Тестов А.Б." };

		// Branch Vladivostok beats AppLogic profile Samara -> 01.01.2027 06:30
		const vladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppLogicProvider, {
					value: { dashboard: buildDashboard("Europe/Samara") },
					children: React.createElement(VisitSummaryModal, {
						isOpen: true,
						onClose: () => {},
						patient,
						diary,
						isLocked: true,
						diaryHash: "abc123def456",
						lockedAt: INSTANT_SAMARA_NEW_YEAR.toISOString(),
					}),
				}),
			),
		);
		assert.ok(vladHtml.includes("01.01.2027 06:30"), `Expected Vladivostok 01.01.2027 06:30, got: ${vladHtml}`);
		assert.equal(vladHtml.includes("01.01.2027 00:30"), false);

		// Without activeBranch, profile Samara -> 01.01.2027 00:30 (works with empty AppLogicProvider and without QueryClientProvider)
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Samara"),
		});
		const bareSsrHtml = renderToStaticMarkup(
			React.createElement(AppLogicProvider, {
				value: {},
				children: React.createElement(VisitSummaryModal, {
					isOpen: true,
					onClose: () => {},
					patient,
					diary,
					isLocked: true,
					diaryHash: "abc123def456",
					lockedAt: INSTANT_SAMARA_NEW_YEAR.toISOString(),
				}),
			}),
		);
		assert.ok(bareSsrHtml.includes("01.01.2027 00:30"), `Expected Samara 01.01.2027 00:30 without QueryClientProvider, got: ${bareSsrHtml}`);

		// Explicit invalid timezone falls back safely to activeBranch (never throws)
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID });
		const invalidExplicitHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppLogicProvider, {
					value: {},
					children: React.createElement(VisitSummaryModal, {
						isOpen: true,
						onClose: () => {},
						patient,
						diary,
						clinicTimezone: "Mars/Phobos-b164",
						isLocked: true,
						diaryHash: "abc123def456",
						lockedAt: INSTANT_SAMARA_NEW_YEAR.toISOString(),
					}),
				}),
			),
		);
		assert.ok(invalidExplicitHtml.includes("01.01.2027 06:30"));
		qc.clear();
	});

	it("3. useConsentContextBuilder favors activeBranch timezone over dashboard.profile & dashboard.organization at New Year midnight", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: INSTANT_SAMARA_NEW_YEAR });
		const qc = makeQueryClientWithBranches();

		const ConsentProbe: React.FC<{
			readonly dashboard: {
				clinicSettings?: { profile?: { organizationId?: string; timezone?: string } };
				organization?: { id?: string; timezone?: string };
			};
		}> = ({ dashboard }) => {
			const { substitutionContext } = useConsentContextBuilder({
				dashboard,
				consentRecords: {},
				isVisitClosed: false,
			});
			return React.createElement("span", { "data-date": substitutionContext.date }, substitutionContext.date);
		};

		// Branch Vladivostok (+10) -> 01.01.2027 even when dashboard profile & organization say Europe/Moscow (+3 -> 31.12.2026)
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID });
		const vladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ConsentProbe, {
					dashboard: {
						clinicSettings: { profile: { organizationId: ORG_ID, timezone: "Europe/Moscow" } },
						organization: { id: ORG_ID, timezone: "Europe/Moscow" },
					},
				}),
			),
		);
		assert.ok(vladHtml.includes('data-date="01.01.2027"'), `Expected 01.01.2027 for Vladivostok branch, got: ${vladHtml}`);

		// No branch -> dashboard.profile Europe/Moscow beats stale Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		const mskHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ConsentProbe, {
					dashboard: {
						clinicSettings: { profile: { organizationId: ORG_ID, timezone: "Europe/Moscow" } },
					},
				}),
			),
		);
		assert.ok(mskHtml.includes('data-date="31.12.2026"'), `Expected 31.12.2026 for Moscow live profile, got: ${mskHtml}`);
		qc.clear();
	});

	it("4. VisitEmkModals formats entryDate & entryTime in clinicTimezone (no local OS time drift) and renders cleanly SSR", () => {
		const vladEntry = buildInitialVisitDiaryEntry({
			activeVisitId: "v-164",
			diagnosisTooth: "36",
			doctorFullName: "Врач Тест",
			doctorSpecialty: "Терапевт",
			visitNoteForm: { complaint: "Боль" },
			clinicTimezone: "Asia/Vladivostok",
			now: INSTANT_SAMARA_NEW_YEAR,
		});
		assert.equal(vladEntry.entryDate, "2027-01-01");
		assert.equal(vladEntry.entryTime, "06:30");

		const samaraEntry = buildInitialVisitDiaryEntry({
			activeVisitId: "v-164",
			diagnosisTooth: "36",
			doctorFullName: "Врач Тест",
			doctorSpecialty: "Терапевт",
			visitNoteForm: { complaint: "Боль" },
			clinicTimezone: "Europe/Samara",
			now: INSTANT_SAMARA_NEW_YEAR,
		});
		assert.equal(samaraEntry.entryDate, "2027-01-01");
		assert.equal(samaraEntry.entryTime, "00:30");

		const mskEntry = buildInitialVisitDiaryEntry({
			activeVisitId: "v-164",
			diagnosisTooth: "36",
			doctorFullName: "Врач Тест",
			doctorSpecialty: "Терапевт",
			visitNoteForm: { complaint: "Боль" },
			clinicTimezone: "Europe/Moscow",
			now: INSTANT_SAMARA_NEW_YEAR,
		});
		assert.equal(mskEntry.entryDate, "2026-12-31");
		assert.equal(mskEntry.entryTime, "23:30");

		// SSR safety without QueryClientProvider
		const html = renderToStaticMarkup(
			React.createElement(VisitEmkModals, {
				isSbpQrModalOpen: true,
				setIsSbpQrModalOpen: () => {},
				completionResult: {
					visitId: "v-164",
					invoiceId: "inv-164",
					receiptNumber: "00164",
					status: "ready_for_payment",
					totalGrossRub: 1000,
					totalNetRub: 1000,
					totalNetKop: 100000,
					sbpQrUrl: "",
					sbpQrPayload: "https://qr.nspk.ru/AD1000164",
					items: [],
				},
				activePatient: { id: PAT_NEW_DAY_ID, fullName: "Тест" },
				activeDoctor: null,
				isStarProtocolsOpen: false,
				setIsStarProtocolsOpen: () => {},
				isSoapTemplatesModalOpen: false,
				setIsSoapTemplatesModalOpen: () => {},
				isConsentModalOpen: false,
				setIsConsentModalOpen: () => {},
				isPrintModalOpen: false,
				setIsPrintModalOpen: () => {},
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				isSignedVisit: false,
				dashboard: buildDashboard("Europe/Samara"),
				onApplyCatalogPatch: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="visit-sbp-qr-modal"'));
	});

	it("5. ChairsideProtocolsSection switches mixed vs adult dentition boundary using activeBranch timezone (SSR safe without providers)", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: INSTANT_SAMARA_NEW_YEAR });
		seedBranchesOnDefaultClient();

		const boundaryChild = {
			id: PAT_NEW_DAY_ID,
			organizationId: ORG_ID,
			fullName: "Граница Возраста",
			birthDate: "2015-01-01", // On 2026-12-31 (MSK) age=11 (mixed), on 2027-01-01 (SAMT/VLAT) age=12 (adult)
		};

		// Vladivostok branch beats Moscow profile -> age 12 -> adult dentition
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const vladHtml = renderToStaticMarkup(
			React.createElement(ChairsideProtocolsSection, {
				currentStep: "exam",
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				activePatient: boundaryChild,
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: {},
				setToothState: () => {},
				billingItems: [],
				totalBillingAmountRub: 0,
				onAddBillingItem: () => {},
				onRemoveBillingItem: () => {},
				isCheckoutSheetOpen: false,
				onCloseCheckoutSheet: () => {},
				onConfirmCheckout: () => {},
			}),
		);
		assert.ok(vladHtml.includes("Q1 (18–11)"), `Expected adult Q1 in Vladivostok branch, got: ${vladHtml}`);
		assert.equal(vladHtml.includes("Q5 (16+55–51)"), false);

		// No active branch, Moscow profile -> age 11 -> mixed pediatric dentition
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const mskHtml = renderToStaticMarkup(
			React.createElement(ChairsideProtocolsSection, {
				currentStep: "exam",
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				activePatient: boundaryChild,
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: {},
				setToothState: () => {},
				billingItems: [],
				totalBillingAmountRub: 0,
				onAddBillingItem: () => {},
				onRemoveBillingItem: () => {},
				isCheckoutSheetOpen: false,
				onCloseCheckoutSheet: () => {},
				onConfirmCheckout: () => {},
			}),
		);
		assert.ok(mskHtml.includes("Q5 (16+55–51)"), `Expected mixed Q5 in Moscow profile, got: ${mskHtml}`);
	});

	it("6. VisitSummarySequentialFlow & buildNextStageAppointmentDraft prioritize activeBranch over profile.timezone and stale draft", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: INSTANT_SAMARA_NEW_YEAR });
		const qc = makeQueryClientWithBranches();
		seedBranchesOnDefaultClient();

		// Branch Vladivostok overrides Samara/Moscow
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Moscow",
			},
		});
		assert.equal(
			resolveSequentialFlowTimezone({ dashboard: buildDashboard("Europe/Samara") }, qc),
			"Asia/Vladivostok",
		);
		const draftVlad = buildNextStageAppointmentDraft({
			patientId: PAT_NEW_DAY_ID,
			diagnosisIcd10: "K02.1",
			appLogic: { dashboard: buildDashboard("Europe/Moscow") },
		});
		assert.ok(draftVlad.comment?.includes("01.01.2027"), `Expected 01.01.2027 in draft comment, got: ${draftVlad.comment}`);
		assert.equal(draftVlad.startsAt, "2027-01-06T00:00:00.000Z", "10:00 Vladivostok on 2027-01-06 is 00:00Z");

		// No branch -> Moscow profile beats Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(
			resolveSequentialFlowTimezone({ dashboard: buildDashboard("Europe/Moscow") }, qc),
			"Europe/Moscow",
		);
		const draftMsk = buildNextStageAppointmentDraft({
			patientId: PAT_NEW_DAY_ID,
			diagnosisIcd10: "K02.1",
			appLogic: { dashboard: buildDashboard("Europe/Moscow") },
		});
		assert.ok(draftMsk.comment?.includes("31.12.2026"), `Expected 31.12.2026 in draft comment, got: ${draftMsk.comment}`);
		assert.equal(draftMsk.startsAt, "2027-01-05T07:00:00.000Z", "10:00 Moscow on 2027-01-05 is 07:00Z");

		// SSR check of VisitSummarySequentialFlow with no active overlay
		const emptyFlow = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(VisitSummarySequentialFlow, {
					props: {
						isOpen: true,
						onClose: () => {},
						patient: null,
						diary: {
							complaints: "",
							anamnesis: "",
							statusLocalis: "",
							diagnosisIcd10: "",
							diagnosisTooth: "",
							treatmentDescription: "",
							complications: "",
							comorbidities: "",
						},
					},
					state: {
						isProtocolGeneratorOpen: false,
						isNextStageModalOpen: false,
						isPaymentModalOpen: false,
						setIsProtocolGeneratorOpen: () => {},
						setIsNextStageModalOpen: () => {},
						setIsPaymentModalOpen: () => {},
						setSynthesizedDiaryPreview: () => {},
						nextVisitDraft: null,
						abnormalTeeth: [],
						patientName: "—",
						effectiveChairsideServices: [],
						selectedPaymentMethod: "sbp_qr",
						effectiveTotalDueRub: 0,
						effectiveDepositRub: 0,
						effectiveFamilyBalanceRub: 0,
						handlePaymentSuccessCallback: () => {},
					} as Parameters<typeof VisitSummarySequentialFlow>[0]["state"],
				}),
			),
		);
		assert.equal(emptyFlow, "");
		qc.clear();
	});

	it("7. VisitActionFooter (buildFastPrintVisitData & scheduleNextVisitFromFooterAction) honors activeBranch timezone", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: INSTANT_SAMARA_NEW_YEAR });
		seedBranchesOnDefaultClient();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Samara"),
		});

		const printDataVlad = buildFastPrintVisitData(null, {});
		assert.equal(printDataVlad.date, "01.01.2027");

		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		const printDataMsk = buildFastPrintVisitData(null, {});
		assert.equal(printDataMsk.date, "31.12.2026");

		// Verify scheduleNextVisitFromFooterAction overrides dashboard.profile (Samara +4) with activeBranch (Vladivostok +10)
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Samara"),
		});
		let capturedStartsAt = "";
		const prevFetch = globalThis.fetch;
		t.after(() => {
			globalThis.fetch = prevFetch;
		});
		globalThis.fetch = async (_input: string | URL | Request, init?: RequestInit) => {
			const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {};
			if (typeof body === "object" && body !== null && "startsAt" in body && typeof body.startsAt === "string") {
				capturedStartsAt = body.startsAt;
			}
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						appointment: {
							id: "created-b164",
							organizationId: ORG_ID,
							patientId: PAT_NEW_DAY_ID,
							doctorUserId: DOCTOR_ID,
							chairId: CHAIR_ID,
							status: "planned",
							startsAt: capturedStartsAt,
							endsAt: "2027-01-08T00:30:00.000Z",
							reason: "Контроль",
							comment: "",
						},
					},
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		};
		const bookingRes = await scheduleNextVisitFromFooterAction({
			activeAppointment: {
				id: "parent-b164",
				patientId: PAT_NEW_DAY_ID,
				doctorUserId: DOCTOR_ID,
				chairId: CHAIR_ID,
				startsAt: "2027-01-01T00:00:00.000Z",
				status: "in_treatment",
				reason: "Контроль",
			},
			dashboard: buildDashboard("Europe/Samara"),
			protocolKey: "interval_7d",
			customIntervalDays: 7,
		});
		assert.equal(bookingRes.success, true);
		assert.equal(
			capturedStartsAt,
			"2027-01-08T00:00:00.000Z",
			"10:00 Vladivostok (activeBranch UTC+10) on 2027-01-08 must be 00:00Z, NOT 06:00Z Samara",
		);
	});

	it("8. useVisitProtocolSync & selectContinuityPatientId select UTC midnight appointments in activeBranch timezone", () => {
		const apptVladOnlyToday: Appointment = {
			id: "appt-cont-1",
			organizationId: ORG_ID,
			patientId: PAT_NEW_DAY_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			startsAt: "2026-12-31T14:30:00.000Z", // MSK 31.12 17:30 | SAMT 31.12 18:30 | VLAT 01.01 00:30
			endsAt: "2026-12-31T15:00:00.000Z",
			status: "in_treatment",
			reason: "Острая боль",
			comment: null,
		};
		const dash = {
			...buildDashboard("Europe/Samara", [apptVladOnlyToday]),
			patients: [
				{
					id: PAT_OLD_DAY_ID,
					organizationId: ORG_ID,
					status: "active" as const,
					fullName: "Запасной Пациент",
					birthDate: null,
					gender: null,
					phone: null,
					email: null,
					notes: null,
					administrativeProfile: null,
					balanceRub: 0,
					createdAt: "2026-01-01T00:00:00.000Z",
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
			],
		};

		// At 2026-12-31T14:30Z: Vladivostok is 2027-01-01 -> apptVladOnlyToday IS today
		assert.equal(
			selectContinuityPatientId({
				dashboard: dash,
				clinicTimezone: "Asia/Vladivostok",
				now: INSTANT_VLAD_NEW_YEAR,
			}),
			PAT_NEW_DAY_ID,
		);
		// At 2026-12-31T20:30Z: Samara is 2027-01-01 -> apptVladOnlyToday (31.12 18:30 Samara) is YESTERDAY -> falls back to first patient
		assert.equal(
			selectContinuityPatientId({
				dashboard: dash,
				clinicTimezone: "Europe/Samara",
				now: INSTANT_SAMARA_NEW_YEAR,
			}),
			PAT_OLD_DAY_ID,
		);

		// SSR hook mount safety without AppLogicContext / QueryClientProvider
		const HookProbe: React.FC = () => {
			const { loadedTreatmentPlan } = useVisitProtocolSync({
				activePatient: null,
				activeAppointment: null,
				dashboard: dash,
				updateVisitNoteField: () => {},
				flushPendingVisitSaves: async () => {},
				isQueueCockpitForced: false,
			});
			return React.createElement("span", null, loadedTreatmentPlan ? "loaded" : "empty");
		};
		const html = renderToStaticMarkup(React.createElement(HookProbe));
		assert.equal(html, "<span>empty</span>");
	});
});
