/**
 * batch382ShiftCashierPatientNullBalanceRecall44px6G.test.tsx
 *
 * Live React 19 SSR + runtime mapper 6G verification for Batch382:
 * 1. ShiftStudioModal:
 *    - `mapApiJournalShiftRowToRecord` preserves "" (never phantom "Кассир клиники")
 *      when API returns blank/missing `cashierName`.
 *    - `parseShiftApiMoneyKopecks` / `mapApiReconciliationSnapshotToShift` /
 *      `mapApiJournalShiftRowToRecord` throw RangeError on `null`, `NaN`, `Infinity`,
 *      non-integer kopecks, or unsafe bigint/float overflow instead of silently turning them into `0`.
 *    - SSR header subtitle omits blank cashier cleanly without dangling `" •  • "`.
 * 2. PatientDetailsPanel -> PatientTopHeader & PatientOverviewTab:
 *    - `balanceRub: null` / `undefined` / `NaN` renders `"—"` ("Баланс не рассчитан") in `PatientTopHeader`,
 *      never masks unknown balance as `0` (hidden badge).
 *    - `balanceRub: 0` stays hidden (`0px` noise).
 *    - `balanceRub: -12500` renders `"Долг 12 500 ₽"` in header and `"−12 500 ₽"` in overview widget.
 * 3. PatientRecallsTaskCallCard:
 *    - Secondary `<a>` «Позвонить» carries `max-md:h-11 max-md:min-h-[44px]` and does NOT lock
 *      mobile height via `sm:min-h-[36px]`.
 * 4. PatientRecallsHubModal:
 *    - Never leaks phantom `"Стоматологическая клиника"` outside demo mode;
 *      renders clean recall copy without empty quotes `"«»"` when clinicName is omitted.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext.js";
import { PatientDetailsPanel } from "../components/patients/PatientDetailsPanel.js";
import { PatientFamilyAndInsuranceWidget } from "../components/patients/PatientFamilyAndInsuranceWidget.js";
import {
	PatientRecallsHubModal,
	resolveRecallClinicName,
} from "../components/recalls/PatientRecallsHubModal.js";
import {
	generatePdnProtectedRecallMessage,
	generateSmsRecallMessage,
	generateWhatsAppRecallMessage,
	type PatientRecallRecord,
} from "../components/recalls/patientRecallEngine.js";
import { PatientRecallsTaskCallCard } from "../components/recalls/PatientRecallsTaskCallCard.js";
import {
	mapApiJournalShiftRowToRecord,
	mapApiReconciliationSnapshotToShift,
	parseShiftApiMoneyKopecks,
	ShiftStudioModal,
} from "../components/shift/ShiftStudioModal.js";
import { usePatientStore } from "../store/patientStore.js";

const NOOP = () => undefined;

const BASE_PATIENT: Patient = {
	id: "pat-b382-1",
	organizationId: "org-b382",
	fullName: "Соколова Елена Андреевна",
	phone: "+79991112233",
	birthDate: "1990-05-12",
	allergies: "",
	balanceRub: 0,
};

const RECALL_CANDIDATE: PatientRecallRecord = {
	id: "rec-b382-1",
	patientId: "pat-b382-1",
	fullName: "Соколова Елена Андреевна",
	phone: "+79991112233",
	cycleType: "standard_prophylaxis",
	lastVisitDate: "2026-06-15",
	dueDate: "2026-12-15",
	daysOverdue: 16,
	urgencyStatus: "due_now",
	status: "due_now",
	attendingDoctorName: "Петров И. С.",
};

function renderPatientDetails(patient: Patient): string {
	const prevPatientId = usePatientStore.getState().selectedPatientId;
	usePatientStore.setState({ selectedPatientId: patient.id });
	const logicStub: Partial<AppLogicContextType> = {
		selectedPatient: patient,
		dashboard: null,
		patients: [patient],
	};
	try {
		return renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: logicStub },
				React.createElement(PatientDetailsPanel, {
					selectedPatient: patient,
					onBackToList: NOOP,
					onOpenVisit: NOOP,
					onOpenPatientCardModal: NOOP,
					onOpenLoyaltyModal: NOOP,
					patientCoreDraft: {
						fullName: patient.fullName,
						phone: patient.phone ?? "",
						birthDate: patient.birthDate ?? "",
						email: "",
						allergies: "",
						notes: "",
					},
					updatePatientCoreDraft: NOOP,
					patientCoreSaveState: "idle",
					patientCoreDirty: false,
					savePatientCore: NOOP,
					patientCoreSaveGuidance: null,
					patientCoreSaveGuidanceId: "core-guide",
					patientAdministrativeProfileDraft: {
						passportSeries: "",
						passportNumber: "",
						passportIssuedBy: "",
						passportIssuedAt: "",
						registrationAddress: "",
						actualAddress: "",
						snils: "",
						inn: "",
						preferredChannel: "phone",
						source: "",
						curatorId: "",
						preferredWorkingDays: [],
						preferredTimeRange: "",
						marketingConsent: false,
						notes: "",
					},
					updatePatientAdministrativeProfileDraft: NOOP,
					patientAdministrativeProfileSaveState: "idle",
					patientAdministrativeProfileDirty: false,
					patientAdministrativeProfileValidationMessage: null,
					savePatientAdministrativeProfile: NOOP,
					patientAdministrativeSaveGuidance: null,
					patientAdministrativeSaveGuidanceId: "admin-guide",
					weekdayOptions: [],
					normalizeOptionalWorkingDaysDraft: (days) => days,
					executePatientSomaticNorm: NOOP,
					executeBookAppointment: NOOP,
				}),
			),
		);
	} finally {
		usePatientStore.setState({ selectedPatientId: prevPatientId });
	}
}

describe("Batch382 — Shift cashier/strict money, PatientDetailsPanel null balance, Recall 44px & clinicName", () => {
	it("1. ShiftStudioModal mapper drops phantom 'Кассир клиники' and rejects null/NaN/overflow money", () => {
		const mappedBlank = mapApiJournalShiftRowToRecord({
			id: "sh-b382-blank",
			shiftNumber: 7,
			status: "closed",
			openedAt: "2026-12-30T09:00:00.000Z",
			closedAt: "2026-12-30T18:00:00.000Z",
			cashierName: "   ",
			startBalanceKopecks: 500_000,
			incomeCashRub: 1200.5,
			incomeElectronicRub: 300,
			incomeSbpRub: 0,
			advanceOffsetRub: 0,
		});
		assert.equal(mappedBlank.cashierFullName, "");
		assert.equal(mappedBlank.cashierFullName.includes("Кассир клиники"), false);
		assert.equal(mappedBlank.initialChangeFundKopecks, 500_000);
		assert.equal(mappedBlank.totalRevenueKopecks, 150_050);

		const mappedMissing = mapApiJournalShiftRowToRecord({
			id: "sh-b382-missing",
			shiftNumber: 8,
			status: "open",
			openedAt: "2026-12-31T09:00:00.000Z",
		});
		assert.equal(mappedMissing.cashierFullName, "");

		const mappedNamed = mapApiJournalShiftRowToRecord({
			id: "sh-b382-named",
			shiftNumber: 9,
			status: "open",
			openedAt: "2026-12-31T09:00:00.000Z",
			cashierName: "Иванова Мария",
			startBalanceRub: 2000,
			incomeCashRub: 500,
		});
		assert.equal(mappedNamed.cashierFullName, "Иванова Мария");
		assert.equal(mappedNamed.expectedCashInDrawerKopecks, 250_000);

		// Strict money parsing — never swallow null/NaN/overflow to 0
		assert.equal(parseShiftApiMoneyKopecks(undefined, undefined, "opt"), 0);
		assert.equal(parseShiftApiMoneyKopecks(125_000, undefined, "kop"), 125_000);
		assert.equal(parseShiftApiMoneyKopecks(undefined, 1250.25, "rub"), 125_025);
		assert.throws(() => parseShiftApiMoneyKopecks(undefined, null, "nullRub"), RangeError);
		assert.throws(() => parseShiftApiMoneyKopecks(undefined, Number.NaN, "nanRub"), RangeError);
		assert.throws(
			() => parseShiftApiMoneyKopecks(undefined, Number.POSITIVE_INFINITY, "infRub"),
			RangeError,
		);
		assert.throws(
			() => parseShiftApiMoneyKopecks(Number.MAX_SAFE_INTEGER + 2, undefined, "overKop"),
			RangeError,
		);
		assert.throws(() => parseShiftApiMoneyKopecks(12.5, undefined, "floatKop"), RangeError);
		assert.throws(
			() =>
				mapApiReconciliationSnapshotToShift({
					hasOpenShift: true,
					shiftId: "s-bad",
					shiftNumber: 1,
					startingBalanceRub: Number.NaN,
				}),
			RangeError,
		);
		assert.throws(
			() =>
				mapApiJournalShiftRowToRecord({
					id: "s-bad-row",
					shiftNumber: 1,
					status: "open",
					openedAt: "2026-12-31T09:00:00.000Z",
					incomeCashRub: null,
				}),
			RangeError,
		);

		const headerHtml = renderToStaticMarkup(
			React.createElement(ShiftStudioModal, {
				isOpen: true,
				onClose: NOOP,
				initialShift: mappedBlank,
			}),
		);
		assert.equal(headerHtml.includes("Кассир клиники"), false);
		assert.equal(headerHtml.includes("•  •"), false);
	});

	it("2. PatientDetailsPanel preserves null/NaN balanceRub as '—' and never masks it as 0", () => {
		const nullPatient: Patient = { ...BASE_PATIENT };
		Reflect.set(nullPatient, "balanceRub", null);
		const nullHtml = renderPatientDetails(nullPatient);
		assert.ok(nullHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.ok(nullHtml.includes("Баланс не рассчитан"));
		assert.ok(nullHtml.includes("—"));
		assert.equal(nullHtml.includes('data-testid="patient-quick-balance-btn"'), false);

		const undefPatient: Patient = { ...BASE_PATIENT };
		Reflect.deleteProperty(undefPatient, "balanceRub");
		const undefHtml = renderPatientDetails(undefPatient);
		assert.ok(undefHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.ok(undefHtml.includes("Баланс не рассчитан"));

		const nanPatient: Patient = { ...BASE_PATIENT, balanceRub: Number.NaN };
		const nanHtml = renderPatientDetails(nanPatient);
		assert.ok(nanHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.ok(nanHtml.includes("Баланс не рассчитан"));

		const zeroHtml = renderPatientDetails({ ...BASE_PATIENT, balanceRub: 0 });
		assert.equal(zeroHtml.includes('data-testid="patient-workspace-balance-badge"'), false);
		assert.equal(zeroHtml.includes('data-testid="patient-quick-balance-btn"'), false);

		const debtHtml = renderPatientDetails({ ...BASE_PATIENT, balanceRub: -12500 });
		assert.ok(debtHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.match(debtHtml, /Долг\s12[\s\u00A0]500\s?₽/);

		// Direct PatientFamilyAndInsuranceWidget checks (avoids Zustand SSR getServerSnapshot returning null for selectedPatientId)
		const widgetNullHtml = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, {
				patient: BASE_PATIENT,
				patientBalance: null,
			}),
		);
		assert.ok(widgetNullHtml.includes('data-testid="patient-family-and-insurance-widget"'));
		assert.equal(widgetNullHtml.includes('data-testid="patient-quick-balance-btn"'), false);

		const widgetZeroHtml = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, {
				patient: BASE_PATIENT,
				patientBalance: 0,
			}),
		);
		assert.equal(widgetZeroHtml.includes('data-testid="patient-quick-balance-btn"'), false);

		const widgetDebtHtml = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, {
				patient: BASE_PATIENT,
				patientBalance: -12500,
			}),
		);
		const quickIdx = widgetDebtHtml.indexOf("patient-quick-balance-btn");
		assert.ok(quickIdx !== -1, "Expected patient-quick-balance-btn in widget");
		assert.match(
			widgetDebtHtml.slice(quickIdx, quickIdx + 240),
			/−(?:<!-- -->)?12[\s\u00A0]500\s?₽/,
		);
	});

	it("3. PatientRecallsTaskCallCard «Позвонить» <a> enforces >=44px on <=768px via max-md:h-11 max-md:min-h-[44px]", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallCard, {
				candidate: RECALL_CANDIDATE,
				taskType: "preventive_inspection",
				isScriptActive: false,
				onToggleScript: NOOP,
				onWhatsApp: NOOP,
				onTelegram: NOOP,
				onBook: NOOP,
				onStatusUpdate: NOOP,
			}),
		);
		const anchorMatch = html.match(/<a[^>]*data-testid="btn-call-phone-rec-b382-1"[^>]*>/);
		assert.ok(anchorMatch, "Expected Позвонить anchor");
		assert.ok(anchorMatch[0].includes("max-md:h-11"));
		assert.ok(anchorMatch[0].includes("max-md:min-h-[44px]"));
		assert.equal(anchorMatch[0].includes("sm:min-h-[36px]"), false);
	});

	it("4. PatientRecallsHubModal & recall message builders drop phantom 'Стоматологическая клиника' and dangling «»", () => {
		const nonDemoClinic = resolveRecallClinicName({ isDemo: false });
		assert.equal(nonDemoClinic, "");
		assert.equal(nonDemoClinic.includes("Стоматологическая клиника"), false);
		assert.equal(resolveRecallClinicName({ isDemo: true }), "Клиника ДЕНТЕ");
		assert.equal(
			resolveRecallClinicName({ clinicName: "  Смайл  ", isDemo: false }),
			"Смайл",
		);
		assert.equal(
			resolveRecallClinicName({ profileClinicName: "  Дентал Про  ", isDemo: false }),
			"Дентал Про",
		);
		assert.equal(
			resolveRecallClinicName({ dashboardClinicName: "  Альфа  ", isDemo: false }),
			"Альфа",
		);

		const html = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				onClose: NOOP,
				initialCandidates: [RECALL_CANDIDATE],
			}),
		);
		assert.equal(html.includes("Стоматологическая клиника"), false);
		assert.equal(html.includes("«»"), false);

		for (const msg of [
			generatePdnProtectedRecallMessage(RECALL_CANDIDATE, { clinicName: nonDemoClinic }),
			generateWhatsAppRecallMessage(RECALL_CANDIDATE, { clinicName: nonDemoClinic }),
			generateSmsRecallMessage(RECALL_CANDIDATE, { clinicName: nonDemoClinic }),
		]) {
			assert.equal(msg.includes("«»"), false, `Dangling empty quotes in: ${msg}`);
			assert.equal(msg.includes("в клинике «»"), false, `Dangling clinic phrase in: ${msg}`);
			assert.equal(msg.includes("Стоматологическая клиника"), false);
		}
	});
});
