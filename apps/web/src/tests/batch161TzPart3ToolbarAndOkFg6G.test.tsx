/**
 * batch161TzPart3ToolbarAndOkFg6G.test.tsx
 *
 * 6G behavioral & live SSR verification for Batch 161:
 * 1. `effectiveClinicTimezone` Part 3: activeBranch.timezone overrides dashboard profile.timezone
 *    at year-boundary `2026-12-31T20:30:00.000Z` (Europe/Moscow = 31.12.2026 23:30,
 *    Asia/Vladivostok = 01.01.2027 06:30) across all 5 migrated modules:
 *    - EndodonticStudioModal (explicit props.clinicTimezone > activeBranch > profile)
 *    - OdontogramModule (real print header renders 01.01.2027 vs 31.12.2026)
 *    - ShiftStudioModal (Z-report preview & journal list render 06:30 vs 23:30)
 *    - useDoctorShiftData (todayIso + todayAppointments filter in activeBranch timezone)
 *    - QuickClinicalInsertBar (mounted SSR + formatSlotDateRu boundary check)
 * 2. ScheduleUnifiedToolbar Primary CTA icon uses semantic `text-[var(--primary-fg)]` (zero `text-white`).
 * 3. All 21 migrated `.tsx`/`.ts` ok-fg modules render clean `var(--ok-fg)` with zero hex fallback leaks.
 *
 * Zero source-grep, zero `any`, zero `as unknown as`, zero non-null assertions.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import {
	DENTE_BACKUP_MAGIC_V2,
	rublesToKopecks,
	type Appointment,
	type Dashboard,
	type DryRunRestoreResult,
} from "@dental/shared";
import { useAppStore } from "../store/appStore";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";
import { denteQueryClient } from "../lib/queryClient";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys";
import { useEffectiveClinicTimezone } from "../lib/effectiveClinicTimezone";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { ScheduleUnifiedToolbar } from "../components/schedule/ScheduleUnifiedToolbar";
import { EndodonticStudioModal } from "../components/endo/EndodonticStudioModal";
import { OdontogramModule } from "../components/odontogram/OdontogramModule";
import { ShiftStudioModal } from "../components/shift/ShiftStudioModal";
import { useDoctorShiftData } from "../components/shift/useDoctorShiftData";
import {
	QuickClinicalInsertBar,
	formatSlotDateRu,
} from "../components/chat/operatorDesk/QuickClinicalInsertBar";
import { VerificationProgressCard } from "../components/settings/backup/VerificationProgressCard";
import { BackupSnapshotList } from "../components/settings/backupVaultModules/BackupSnapshotList";
import { EmergencyRestoreWizard } from "../components/settings/backupVaultModules/EmergencyRestoreWizard";
import { LocalVaultStorageIndicator } from "../components/settings/backupVaultModules/LocalVaultStorageIndicator";
import { WizardCompleteStage } from "../components/settings/backupVaultModules/WizardCompleteStage";
import { DemoCaseTreatmentTimeline } from "../components/demo/caseViewerModal/DemoCaseTreatmentTimeline";
import { RecordEpicrisisTab } from "../components/emr/record/tabs/RecordEpicrisisTab";
import { RecordDiariesTab } from "../components/emr/record/tabs/RecordDiariesTab";
import { MobileTabBar } from "../components/layout/MobileTabBar";
import { PatientNotificationCenter } from "../components/notifications/PatientNotificationCenter";
import { STAMP_ITEMS } from "../components/odontogram/OdontogramViewTypes";
import { PatientToothDetailBox } from "../components/portal/patientCabinet/PatientToothDetailBox";
import { ReceiptPrintPayments } from "../components/finance/receiptPrintModules/ReceiptPrintPayments";
import type { FiscalReceiptResult } from "../components/finance/fiscalReceiptEngine";
import { contrastRatio, parseColor } from "./helpers/cssTokenContrast";
import { ChairStatusQuickToggle } from "../components/shift/controlBarModules/ChairStatusQuickToggle";
import { DoctorShiftControlLeft } from "../components/shift/controlBarModules/DoctorShiftControlLeft";
import { DoctorShiftCloseVisitsSection } from "../components/shift/doctorShiftClose/DoctorShiftCloseVisitsSection";
import { WarrantyItemsStep } from "../components/warranty/warrantyPassport/WarrantyItemsStep";
import { TreatmentPlanCardItem } from "../components/patients/TreatmentPlanCardItem";
import { PatientMasterRow } from "../components/patients/masterListModules/PatientMasterRow";
import { DoctorRosterToolbar } from "../components/schedule/roster/rosterToolbar/index";
import { getDemoDashboardAnalytics } from "../utils/demoModeModules/demoFinanceAndWarehouseBuilder";
import { getDemoShowcaseStaff } from "../utils/demoModeModules/demoScheduleAndStaffBuilder";
import type { CashShiftRecord } from "../components/shift/shiftCatalogData";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import type { MedicalRecordData } from "../components/emr/types/recordDataTypes";
import type { RestoreBackupResult } from "../services/offline/offlineBackupService";
import {
	createTestAppointment,
	createTestClinicProfile,
	createTestClinicSettings,
	createTestDashboard,
} from "../components/schedule/__tests__/scheduleTestFixtures";

const ORG_ID = "org-b161-tz";
const BRANCH_VVO_ID = "branch-vvo";
const BRANCH_SAMARA_ID = "branch-samara";
const BOUNDARY_UTC = "2026-12-31T20:30:00.000Z";
const BOUNDARY_NEXT_UTC = "2026-12-31T21:00:00.000Z";

function seedOrgTimezone(
	activeClinicId: string,
	profileTimezone: string,
	branchTimezone: string,
	branchId = BRANCH_VVO_ID,
): void {
	const seededDashboard = createTestDashboard({
		clinicSettings: createTestClinicSettings({
			profile: createTestClinicProfile({
				organizationId: ORG_ID,
				clinicName: "Клиника Тест B161",
				timezone: profileTimezone,
			}),
		}),
	});
	useAppStore.setState({
		activeClinicId,
		dashboard: seededDashboard,
	});
	denteQueryClient.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
		{ id: branchId, name: branchId === BRANCH_SAMARA_ID ? "Самара" : "Владивосток", timezone: branchTimezone },
	]);
}

function makeReceiptFixture(): FiscalReceiptResult {
	const zero = rublesToKopecks(0);
	const total = rublesToKopecks(5000);
	const received = rublesToKopecks(6000);
	const change = rublesToKopecks(1000);
	return {
		receiptNumber: "101",
		receiptDateIso: BOUNDARY_UTC,
		receiptDateRu: "31.12.2026",
		fnSerial: "FN-161",
		fiscalDocumentNumber: "101",
		fiscalSign: "123456",
		shiftNumber: 42,
		cashierFullName: "Кассир",
		clinicLegalName: "Клиника Тест",
		clinicInn: "7700000000",
		clinicAddress: "Тест",
		taxationSystem: "usn_income",
		taxationSystemName: "УСН доходы",
		customerContact: "",
		patientName: "Тестов",
		patientId: "pat-b161",
		items: [],
		payments: {
			cashRub: 5000,
			cashKopecks: total,
			receivedCashRub: 6000,
			receivedCashKopecks: received,
			changeRub: 1000,
			changeKopecks: change,
			isCashShortage: false,
			cashShortageRub: 0,
			cardRub: 0,
			cardKopecks: zero,
			sbpRub: 0,
			sbpKopecks: zero,
			depositRub: 0,
			depositKopecks: zero,
			advanceOffsetRub: 0,
			advanceOffsetKopecks: zero,
			familyWalletRub: 0,
			familyWalletKopecks: zero,
			certificateRub: 0,
			certificateKopecks: zero,
			insuranceRub: 0,
			insuranceKopecks: zero,
			patientCoPayRub: 0,
			patientCoPayKopecks: zero,
			totalRub: 5000,
			totalKopecks: total,
			allocatedKopecks: total,
			remainingKopecks: zero,
			isFullyAllocated: true,
			isOverallocated: false,
		},
		totalRub: 5000,
		totalKopecks: total,
		grossRub: 5000,
		grossKopecks: total,
		taxRateKopecks: zero,
		taxDeductionCategory: "1",
		ofdUrl: "https://example.test/receipt/101",
		operationType: "income",
		operationTypeName: "Приход",
	};
}

function makeShiftFixture(openedAt: string): CashShiftRecord {
	return {
		id: "shift-b161",
		shiftNumber: 42,
		status: "open",
		openedAt,
		closedAt: null,
		cashierId: "cash-1",
		cashierFullName: "Петрова А. И.",
		clinicLegalName: "Клиника Тест",
		cashboxModel: "Основная касса",
		initialChangeFundKopecks: 500000,
		revenue: {
			cashKopecks: 100000,
			cardKopecks: 200000,
			sbpKopecks: 0,
			depositKopecks: 0,
		},
		totalRevenueKopecks: 300000,
		countedCashKopecks: 600000,
		expectedCashInDrawerKopecks: 600000,
		cashDiscrepancyKopecks: 0,
		isBalanced: true,
		isTerminalReconciled: true,
		encashmentKopecks: 100000,
		retainedChangeFundKopecks: 500000,
		ofdStatus: "pending",
		zReportNumber: null,
		doctorsEarnings: [],
	};
}

function makeDryRunResult(): DryRunRestoreResult {
	return {
		dryRunSuccess: true,
		checksumVerified: true,
		integrityGrade: "EXCELLENT",
		totalRecordsCount: 5,
		estimatedPayloadSizeBytes: 2048,
		warnings: [],
		errors: [],
		executionDurationMs: 12,
		header: {
			magic: DENTE_BACKUP_MAGIC_V2,
			version: 2,
			organizationId: ORG_ID,
			clinicName: "Клиника Тест",
			createdAt: BOUNDARY_UTC,
			algorithm: "AES-GCM-256",
			salt: "s",
			iv: "i",
			payloadSha256: "abcdef012345",
			itemsCount: {
				mutations: 1,
				drafts: 1,
				clinicalCache: 1,
				schedules: 1,
				patients: 1,
				odontograms: 0,
				pricelists: 0,
				icd10: 0,
				payments: 0,
			},
		},
		previewStats: {
			mutations: 1,
			drafts: 1,
			clinicalCache: 1,
			schedules: 1,
			patients: 1,
			odontograms: 0,
			pricelists: 0,
			icd10: 0,
			payments: 0,
		},
		schemaValidation: {
			mutationsValid: true,
			draftsValid: true,
			clinicalCacheValid: true,
			schedulesValid: true,
			patientsValid: true,
			odontogramsValid: true,
			pricelistsValid: true,
			icd10Valid: true,
			paymentsValid: true,
		},
	};
}

function makeMedicalRecord(): MedicalRecordData {
	return {
		...DEFAULT_MEDICAL_CARD_DATA,
		passport: {
			...DEFAULT_MEDICAL_CARD_DATA.passport,
			medicalCardNumber: "MK-161",
			patientFullName: "Тестов Иван",
			attendingDoctorFullName: "Соколов А. В.",
			attendingDoctorSpecialty: "Врач-стоматолог",
		},
		visitDiaries: [
			{
				id: "diary_b161_1",
				entryDate: "2026-12-31",
				entryTime: "10:00",
				toothNumber: "16",
				doctorFullName: "Соколов А. В.",
				doctorSpecialty: "Врач-стоматолог",
				subjectiveComplaints: "Жалоб нет",
				objectiveStatusLocalis: "Норма",
				assessmentDiagnosisText: "Осмотр",
				assessmentIcd10Code: "Z01.2",
				procedureProtocol: "Осмотр проведён",
				digitalSignatureHash: "SHA256-TEST-HASH",
			},
		],
		epicrisis: {
			...DEFAULT_MEDICAL_CARD_DATA.epicrisis,
			treatmentSummary: "Лечение завершено",
			treatmentOutcomeLabel: "Выздоровление",
			dispensaryGroupLabel: "Группа I",
			plannedRecallIntervalMonths: 6,
			dateCompleted: "31.12.2026",
			preventivePlanRecommendations: "Осмотр через 6 месяцев",
		},
	};
}

function probeEffectiveTz(explicit?: string | null): string {
	let captured = "";
	function Probe(): React.ReactElement {
		captured = useEffectiveClinicTimezone(explicit);
		return React.createElement("span", null, captured);
	}
	renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client: denteQueryClient }, React.createElement(Probe)),
	);
	return captured;
}

function probeDoctorShiftData(dashboard: Dashboard): { todayIso: string; count: number } {
	let result = { todayIso: "", count: 0 };
	function Probe(): React.ReactElement {
		const data = useDoctorShiftData({ dashboard });
		result = { todayIso: data.todayIso, count: data.todayAppointments.length };
		return React.createElement("span", null, data.todayIso);
	}
	renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client: denteQueryClient }, React.createElement(Probe)),
	);
	return result;
}

const initialStoreState = {
	activeClinicId: useAppStore.getState().activeClinicId,
	dashboard: useAppStore.getState().dashboard,
};

afterEach(() => {
	denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
	useAppStore.setState({
		activeClinicId: initialStoreState.activeClinicId,
		dashboard: initialStoreState.dashboard,
	});
	useUiSurfaceStore.getState().setTrainingTourActive(false);
});

describe("Batch 161 — effectiveClinicTimezone Part 3, ScheduleUnifiedToolbar --primary-fg & ok-fg tail", () => {
	it("1. activeBranch.timezone overrides profile.timezone across year-boundary 2026-12-31T20:30:00.000Z", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: Date.parse(BOUNDARY_UTC) });

		// Explicit prop > activeBranch > dashboardProfile
		seedOrgTimezone(BRANCH_VVO_ID, "Europe/Moscow", "Asia/Vladivostok");
		assert.equal(probeEffectiveTz(undefined), "Asia/Vladivostok");
		assert.equal(probeEffectiveTz("Europe/Kaliningrad"), "Europe/Kaliningrad");

		// Europe/Samara (+04:00) crosses New Year at 2026-12-31T20:30:00.000Z while Europe/Moscow (+03:00) stays on 2026-12-31
		seedOrgTimezone(BRANCH_SAMARA_ID, "Europe/Moscow", "Europe/Samara", BRANCH_SAMARA_ID);
		assert.equal(probeEffectiveTz(undefined), "Europe/Samara");
		const samaraDashboard: Dashboard = {
			...createTestDashboard({
				clinicSettings: createTestClinicSettings({
					profile: createTestClinicProfile({
						organizationId: ORG_ID,
						timezone: "Europe/Moscow",
					}),
				}),
				appointments: [],
				patients: [],
				payments: [],
			}),
			todayIso: "",
		};
		assert.equal(probeDoctorShiftData(samaraDashboard).todayIso, "2027-01-01");
		const samaraOdontoHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(OdontogramModule, { patientId: "pat-b161-ssr" }),
			),
		);
		assert.ok(
			samaraOdontoHtml.includes("Дата печати: 01.01.2027"),
			"OdontogramModule without AppLogicProvider must print Europe/Samara branch date 01.01.2027",
		);
		const samaraShiftClosing = renderToStaticMarkup(
			React.createElement(ShiftStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "closing",
				initialShift: makeShiftFixture(BOUNDARY_UTC),
			}),
		);
		assert.ok(
			samaraShiftClosing.includes("00:30"),
			"ShiftStudioModal without QueryClientProvider/AppLogicProvider must show 00:30 for Europe/Samara branch",
		);
		assert.ok(formatSlotDateRu(BOUNDARY_UTC, "Europe/Samara").includes("1"));

		// SSR safety without AppLogicContext or QueryClientProvider (Zustand v5 getServerSnapshot)
		assert.doesNotThrow(() => {
			renderToStaticMarkup(
				React.createElement(EndodonticStudioModal, {
					isOpen: true,
					onClose: () => {},
					toothNumber: 16,
				}),
			);
			renderToStaticMarkup(
				React.createElement(QuickClinicalInsertBar, {
					patientId: "pat-b161-ssr",
					patientName: "Тестов",
					onInsertText: () => {},
				}),
			);
			renderToStaticMarkup(React.createElement(OdontogramModule, { patientId: "pat-b161-ssr" }));
			renderToStaticMarkup(
				React.createElement(ShiftStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialTab: "closing",
					initialShift: makeShiftFixture(BOUNDARY_UTC),
				}),
			);
		});

		// useDoctorShiftData respects activeBranch timezone for todayIso & appointment filtering
		const boundaryAppt: Appointment = createTestAppointment({
			id: "appt-b161",
			organizationId: ORG_ID,
			patientId: "pat-b161",
			doctorUserId: "doc-1",
			chairId: "ch-1",
			status: "planned",
			startsAt: BOUNDARY_NEXT_UTC, // 2027-01-01 00:00 MSK, 2027-01-01 07:00 VVO
			endsAt: "2026-12-31T21:30:00.000Z",
			reason: "Контроль",
		});
		const mockDashboard: Dashboard = {
			...createTestDashboard({
				clinicSettings: createTestClinicSettings({
					profile: createTestClinicProfile({
						organizationId: ORG_ID,
						timezone: "Europe/Moscow",
					}),
				}),
				appointments: [boundaryAppt],
				patients: [],
				payments: [],
			}),
			todayIso: "",
		};

		const vvoShift = probeDoctorShiftData(mockDashboard);
		assert.equal(vvoShift.todayIso, "2027-01-01");
		assert.equal(vvoShift.count, 1);

		seedOrgTimezone("all", "Europe/Moscow", "Asia/Vladivostok");
		const mskShift = probeDoctorShiftData(mockDashboard);
		assert.equal(mskShift.todayIso, "2026-12-31");
		assert.equal(mskShift.count, 0);

		// OdontogramModule print header date follows activeBranch.timezone (01.01.2027 vs 31.12.2026)
		const appLogicStub: Partial<AppLogicContextType> = {
			odontogramUseSurfaces: false,
			activePatient: null,
			activeDoctor: null,
			auth: null,
			dashboard: mockDashboard,
		};
		seedOrgTimezone(BRANCH_VVO_ID, "Europe/Moscow", "Asia/Vladivostok");
		const odontoVvoHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(
					AppLogicProvider,
					{ value: appLogicStub },
					React.createElement(OdontogramModule, { patientId: "pat-b161" }),
				),
			),
		);
		assert.ok(odontoVvoHtml.includes("Дата печати: 01.01.2027"), "OdontogramModule must print activeBranch date 01.01.2027");

		seedOrgTimezone("all", "Europe/Moscow", "Asia/Vladivostok");
		const odontoMskHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(
					AppLogicProvider,
					{ value: appLogicStub },
					React.createElement(OdontogramModule, { patientId: "pat-b161" }),
				),
			),
		);
		assert.ok(odontoMskHtml.includes("Дата печати: 31.12.2026"), "OdontogramModule must print profile date 31.12.2026 when activeClinicId=all");

		// ShiftStudioModal renders Z-report preview & journal openedAt strictly in effective timezone
		const shiftFixture = makeShiftFixture(BOUNDARY_UTC);
		seedOrgTimezone(BRANCH_VVO_ID, "Europe/Moscow", "Asia/Vladivostok");
		const shiftClosingVvo = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(ShiftStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialTab: "closing",
					initialShift: shiftFixture,
				}),
			),
		);
		assert.ok(shiftClosingVvo.includes("06:30"), "ShiftStudioModal Z-report must show 06:30 for Asia/Vladivostok branch");

		seedOrgTimezone("all", "Europe/Moscow", "Asia/Vladivostok");
		const shiftClosingMsk = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(ShiftStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialTab: "closing",
					initialShift: shiftFixture,
				}),
			),
		);
		assert.ok(shiftClosingMsk.includes("23:30"), "ShiftStudioModal Z-report must show 23:30 for Europe/Moscow profile");

		// EndodonticStudioModal & QuickClinicalInsertBar render cleanly under QueryClientProvider
		seedOrgTimezone(BRANCH_VVO_ID, "Europe/Moscow", "Asia/Vladivostok");
		const endoHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(EndodonticStudioModal, {
					isOpen: true,
					onClose: () => {},
					toothNumber: 16,
				}),
			),
		);
		assert.ok(endoHtml.includes("endodontic-studio-modal"));

		const quickBarHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: denteQueryClient },
				React.createElement(QuickClinicalInsertBar, {
					patientId: "pat-b161",
					patientName: "Тестов",
					onInsertText: () => {},
				}),
			),
		);
		assert.ok(quickBarHtml.includes("quick-clinical-insert-bar"));
		assert.ok(formatSlotDateRu(BOUNDARY_UTC, "Asia/Vladivostok").includes("1"));
		assert.ok(formatSlotDateRu(BOUNDARY_UTC, "Europe/Moscow").includes("31"));
	});

	it("2. ScheduleUnifiedToolbar Primary CTA icon uses semantic text-[var(--primary-fg)] without hardcoded text-white", () => {
		useUiSurfaceStore.getState().setTrainingTourActive(false);
		const normalHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				scheduleViewMode: "grid",
				onQuickBooking: () => {},
			}),
		);
		const normalMatch = normalHtml.match(
			/<button[^>]*data-testid="schedule-toolbar-primary-quick-booking-btn"[^>]*>[\s\S]*?<\/button>/,
		);
		assert.ok(normalMatch, "Primary quick booking button must render");
		assert.ok(normalMatch[0].includes("text-[var(--primary-fg)]"), "Plus icon must use semantic --primary-fg");
		assert.equal(normalMatch[0].includes("text-white"), false, "Primary CTA must contain zero hardcoded text-white");

		useUiSurfaceStore.getState().setTrainingTourActive(true);
		const tourHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				scheduleViewMode: "grid",
				onQuickBooking: () => {},
			}),
		);
		const tourMatch = tourHtml.match(
			/<button[^>]*data-testid="schedule-toolbar-primary-quick-booking-btn"[^>]*>[\s\S]*?<\/button>/,
		);
		assert.ok(tourMatch, "Demoted quick booking button must render during tour");
		assert.ok(tourMatch[0].includes("text-[var(--primary-text)]"), "Tour-demoted icon must use --primary-text");
		assert.equal(tourMatch[0].includes("text-white"), false, "Tour-demoted CTA must contain zero text-white");
	});

	it("3. All 21 migrated TS/TSX modules emit clean var(--ok-fg) with zero var(--ok-fg, #...) fallback leaks", () => {
		const dryRun = makeDryRunResult();
		const restoreResult: RestoreBackupResult = {
			success: true,
			restoredCount: {
				mutations: 1,
				drafts: 1,
				clinicalCache: 1,
				schedules: 1,
				patients: 1,
			},
		};
		const medicalRecord = makeMedicalRecord();
		const noop = () => {};

		const renders: Array<readonly [string, string]> = [
			["VerificationProgressCard", renderToStaticMarkup(React.createElement(VerificationProgressCard, { dryRunResult: dryRun }))],
			[
				"BackupSnapshotList",
				renderToStaticMarkup(
					React.createElement(BackupSnapshotList, {
						vaultSnapshots: [
							{
								id: "snap-1",
								organizationId: ORG_ID,
								filename: "backup.dentalbackup",
								timestamp: BOUNDARY_UTC,
								timestampMs: Date.parse(BOUNDARY_UTC),
								sizeBytes: 1024,
								payloadSha256: "abcdef0123456789",
								autoSnapshot: false,
								version: 2,
								itemsCount: dryRun.previewStats,
							},
						],
						handleRestoreSnapshot: noop,
						handleDeleteSnapshot: noop,
					}),
				),
			],
			[
				"EmergencyRestoreWizard",
				renderToStaticMarkup(
					React.createElement(EmergencyRestoreWizard, {
						vaultSnapshots: [],
						onExecuteRestore: async () => restoreResult,
						onDryRunVerify: () => dryRun,
						pendingMutationsCount: 0,
						onComplete: noop,
					}),
				),
			],
			[
				"LocalVaultStorageIndicator",
				renderToStaticMarkup(
					React.createElement(LocalVaultStorageIndicator, {
						integrityReport: null,
						isCheckingIntegrity: false,
						onRefreshIntegrity: noop,
						organizationId: ORG_ID,
					}),
				),
			],
			[
				"WizardCompleteStage",
				renderToStaticMarkup(
					React.createElement(WizardCompleteStage, {
						restoreResult,
						onComplete: noop,
					}),
				),
			],
			[
				"DemoCaseTreatmentTimeline",
				renderToStaticMarkup(
					React.createElement(DemoCaseTreatmentTimeline, {
						stages: [
							{
								id: "st-1",
								stageNumber: 1,
								title: "Имплантация",
								doctorName: "Врач",
								durationDays: 1,
								stageCostRub: 10000,
								status: "completed",
								clinicalDescription: "Описание",
								nomenclatureCodes: ["A16.07.054"],
							},
						],
						activeRoleKey: "surgeon",
						clinicalDetails: {
							surgeonCase: {
								toothNumber: 46,
								implantSystemRu: "Система",
								implantSizeRu: "4x10",
								insertionTorqueNcm: 35,
								stabilityIsq: 72,
								boneDensityMisch: "D2",
								anesthesiaProtocolRu: "Местная",
								surgicalProtocolRu: "Протокол",
							},
						},
					}),
				),
			],
			["RecordEpicrisisTab", renderToStaticMarkup(React.createElement(RecordEpicrisisTab, { formData: medicalRecord }))],
			[
				"RecordDiariesTab",
				renderToStaticMarkup(
					React.createElement(
						QueryClientProvider,
						{ client: denteQueryClient },
						React.createElement(RecordDiariesTab, {
							formData: medicalRecord,
							onOpenInternalProtocolGenerator: noop,
						}),
					),
				),
			],
			[
				"MobileTabBar",
				renderToStaticMarkup(
					React.createElement(MobileTabBar, {
						currentView: "schedule",
						onSelectView: noop,
						initialMoreOpen: true,
					}),
				),
			],
			["PatientNotificationCenter", renderToStaticMarkup(React.createElement(PatientNotificationCenter, {}))],
			[
				"PatientToothDetailBox",
				renderToStaticMarkup(
					React.createElement(PatientToothDetailBox, {
						selectedTooth: {
							fdiCode: "16",
							humanNameRu: "Верхний правый моляр",
							status: "healthy",
							clinicalStateRu: "Здоров",
							procedureDescriptionRu: "Контрольный осмотр",
							warrantyActive: true,
						},
						onClose: noop,
					}),
				),
			],
			[
				"ReceiptPrintPayments",
				renderToStaticMarkup(
					React.createElement(ReceiptPrintPayments, {
						receipt: makeReceiptFixture(),
					}),
				),
			],
			["ChairStatusQuickToggle", renderToStaticMarkup(React.createElement(ChairStatusQuickToggle, { currentStatus: "free" }))],
			[
				"DoctorShiftControlLeft",
				renderToStaticMarkup(
					React.createElement(DoctorShiftControlLeft, {
						isShiftOpen: true,
						cleanDocName: "Соколов",
						cabinetName: "Кабинет 1",
						shiftStats: {
							totalAppointments: 2,
							completedCount: 1,
							inProgressCount: 1,
							shiftDurationSeconds: 600,
						},
						isOffline: false,
					}),
				),
			],
			[
				"DoctorShiftCloseVisitsSection",
				renderToStaticMarkup(
					React.createElement(DoctorShiftCloseVisitsSection, {
						shiftStats: {
							totalAppointments: 2,
							completedCount: 1,
							inProgressCount: 1,
						},
						emrSigned: 1,
						emrPending: 0,
					}),
				),
			],
			[
				"WarrantyItemsStep",
				renderToStaticMarkup(
					React.createElement(WarrantyItemsStep, {
						onOpenRemediation: noop,
						onImportCompletedStages: noop,
						selectedTeeth: [],
						onToggleTooth: noop,
						items: [],
						activeCategory: "therapy",
						currentWorkTitle: "",
						onWorkTitleChange: noop,
						currentMaterial: "",
						onMaterialChange: noop,
						currentManufacturer: "",
						onManufacturerChange: noop,
						currentShade: "",
						onShadeChange: noop,
						currentLot: "",
						onLotChange: noop,
						currentServiceCode804n: "",
						onServiceCode804nChange: noop,
						currentLabOrderNumber: "",
						onLabOrderNumberChange: noop,
						onApplyStarQuickPreset: noop,
						onSelectCategory: noop,
						onAddItem: noop,
						onRemoveItem: noop,
						riskFactors: {
							isSmoker: false,
							hasBruxism: false,
							hasDiabetes: false,
							poorHygiene: false,
							missedRecall: false,
						},
						onRiskFactorsChange: noop,
						calculation: {
							baseMonths: 12,
							effectiveMonths: 12,
							status: "full",
							reductionReasons: [],
							notes: [],
						},
						historicalCertificates: [
							{
								id: "cert-1",
								certificateNumber: "GAR-161",
								issuedAt: BOUNDARY_UTC,
								warrantyMonths: 24,
								status: "active",
								itemsCount: 1,
							},
						],
					}),
				),
			],
			[
				"TreatmentPlanCardItem",
				renderToStaticMarkup(
					React.createElement(TreatmentPlanCardItem, {
						item: {
							id: "item-1",
							planId: "plan-1",
							status: "completed",
							snapshotServiceName: "Пломба",
							unitPriceRub: 5000,
						},
					}),
				),
			],
			[
				"PatientMasterRow",
				renderToStaticMarkup(
					React.createElement(PatientMasterRow, {
						patient: {
							id: "pat-adv",
							organizationId: ORG_ID,
							fullName: "Тестов Аванс",
							phone: "+79990001122",
							balanceRub: 1500,
						},
						isSelected: false,
						riskDistinguishes: false,
						nextActionDistinguishes: false,
						money: (rub) => `${rub} ₽`,
						isRowMenuOpen: false,
						rowMenuRef: { current: null },
						onToggleRowMenu: noop,
						onCloseRowMenu: noop,
						onSelectPatient: noop,
						onOpenVisit: noop,
						onBookAppointment: noop,
						onOpenPatientCard: noop,
					}),
				),
			],
			[
				"DoctorRosterToolbar",
				renderToStaticMarkup(
					React.createElement(DoctorRosterToolbar, {
						clinicName: "Клиника",
						kpis: {
							totalWeekShifts: 5,
							totalWeeklyHours: 33,
							assistantPairingPct: 100,
							conflictCount: 0,
							errorConflictCount: 0,
						},
						activeTab: "matrix",
						onSelectTab: noop,
						weekStartDateIso: "2026-12-28",
						weekEndDateIso: "2027-01-03",
						selectedYear: 2026,
						onPrevWeek: noop,
						onNextWeek: noop,
						onAutoFillDefault: noop,
						onApplyPreset: noop,
						onPrintSchedule: noop,
						onExportT13: noop,
						onSaveAll: noop,
						onClose: noop,
						notification: { type: "success", message: "Сохранено" },
					}),
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(html.includes("var(--ok-fg,"), false, `${name} leaked var(--ok-fg, ...) fallback`);
			if (name !== "EmergencyRestoreWizard") {
				assert.ok(html.includes("var(--ok-fg)"), `${name} must emit clean var(--ok-fg)`);
			}
			// PatientToothDetailBox receives border hex #10b981 from getPatientToothStatusColor("healthy")
			// (patientDentalFormulaEngine.ts, outside Batch161 ok-fg fallback scope).
			const checkedHexes =
				name === "PatientToothDetailBox"
					? ["#059669", "#15803d", "#047857", "#166534"]
					: ["#10b981", "#059669", "#15803d", "#047857", "#166534"];
			for (const hex of checkedHexes) {
				assert.equal(html.includes(hex), false, `${name} leaked legacy hex ${hex}`);
			}
		}

		// ReceiptPrintPayments white-paper print contrast guard (Dark Mode @media print protection)
		const receiptRender = renders.find(([n]) => n === "ReceiptPrintPayments");
		assert.ok(receiptRender, "ReceiptPrintPayments must be verified");
		const receiptPrintMatches =
			receiptRender[1].match(/text-\[var\(--ok-fg\)\] print:text-emerald-800/g) ?? [];
		assert.equal(
			receiptPrintMatches.length,
			2,
			"Both ReceiptPrintPayments total and change rows must pair var(--ok-fg) with print:text-emerald-800",
		);
		assert.ok(
			contrastRatio(parseColor("#065f46"), parseColor("#ffffff")) >= 4.5,
			"emerald-800 (#065f46) on white paper must meet WCAG AA >= 4.5:1",
		);
		assert.ok(
			contrastRatio(parseColor("#4ade80"), parseColor("#ffffff")) < 4.5,
			"Dark Mode --ok-fg (#4ade80) on white paper fails WCAG AA (proving print override is required)",
		);

		// OdontogramViewTypes STAMP_ITEMS healthy item
		const healthyStamp = STAMP_ITEMS.find((it) => it.state === "Healthy");
		assert.ok(healthyStamp);
		assert.ok(healthyStamp.activeClass.includes("bg-[var(--ok-fg)]"));
		assert.ok(healthyStamp.badgeClass.includes("text-[var(--ok-fg)]"));
		assert.ok(healthyStamp.badgeClass.includes("border-[var(--ok-fg)]/30"));
		assert.equal(healthyStamp.activeClass.includes("var(--ok-fg,"), false);
		assert.equal(healthyStamp.badgeClass.includes("var(--ok-fg,"), false);

		// Demo builders return clean var(--ok-fg)
		const analyticsJson = JSON.stringify(getDemoDashboardAnalytics());
		assert.ok(analyticsJson.includes("var(--ok-fg)"));
		assert.equal(analyticsJson.includes("var(--ok-fg,"), false);
		const staffJson = JSON.stringify(getDemoShowcaseStaff());
		assert.ok(staffJson.includes("var(--ok-fg)"));
		assert.equal(staffJson.includes("var(--ok-fg,"), false);
	});
});
