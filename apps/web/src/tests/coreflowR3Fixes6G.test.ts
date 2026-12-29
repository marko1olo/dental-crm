import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computePatientDebtBreakdown, resolveEffectiveBillingSummary } from "../views/financeView/useFinanceView.js";
import { CashboxQuickCard } from "../views/financeView/CashboxQuickCard.js";
import { FinancePlanningOverview } from "../FinancePlanning.js";
import { FinanceToolbarActions } from "../components/finance/toolbar/FinanceToolbarActions.js";
import { PersonalBalanceCard } from "../components/patients/tabs/finance/PersonalBalanceCard.js";
import { PatientOpenInvoicesCard } from "../components/patients/tabs/finance/PatientOpenInvoicesCard.js";
import { MobilePatientFinanceTab } from "../components/patients/mobileProfile/MobilePatientFinanceTab.js";
import { TreatmentPlansSavedListSelector } from "../components/patients/tabs/treatmentPlans/TreatmentPlansSavedListSelector.js";
import { extractAllergy } from "../components/patients/mobile/patientFormatters.js";
import { computeClampedPopoverPosition } from "../components/settings/pricesTab/PricesFilterToolbar.js";
import { formatAnamnesisStrings } from "../components/visit/anamnesisTab/useAnamnesisAutosave.js";
import { formatSafetyProfileToDiaryText } from "../components/patients/safetyEvaluation/safetyDiaryFormatter.js";
import { ToothSomaticStatusBanner } from "../components/diagnostics/toothDrawer/ToothSomaticStatusBanner.js";
import { PatientAvatarAndInfoSection } from "../components/visit/view/visitHeaderModules/PatientAvatarAndInfoSection.js";
import { VisitEmkInteractiveStage } from "../components/visit/emkTab/canvasModules/VisitEmkInteractiveStage.js";
import {
	AppointmentGridCard,
	formatCompactSchedulePatientName,
} from "../components/schedule/AppointmentGridCard.js";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { money } from "../AppHelpers.js";
import { appointmentLabels } from "../workspaceUiLabels.js";

function normalizeNbsp(input: string): string {
	return input.replace(/\u00a0/g, " ");
}

describe("CoreFlow R3 52-PNG Audit Fixes (Finance SSOT, Patients, Pricelist, Visit, Schedule)", () => {
	it("1. Kuznetsov debt breakdown reconciles open invoices (32 700), unbilled plan (35 000), and total (67 700) without phantom 15 000", () => {
		const queue = [
			{
				patientId: "pat-kuz",
				patientName: "Кузнецов Михаил Викторович",
				invoiceId: "inv-1",
				receiptNumber: "СЧ-2026-F36DC8",
				services: [{ name: "Консультация", priceRub: 7700, quantity: 1 }],
				totalDueRub: 7700,
				totalDueKopecks: 770000,
			},
			{
				patientId: "pat-kuz",
				patientName: "Кузнецов Михаил Викторович",
				invoiceId: "inv-2",
				receiptNumber: "СЧ-2026-000003",
				services: [{ name: "Операция имплантации", priceRub: 25000, quantity: 1 }],
				totalDueRub: 25000,
				totalDueKopecks: 2500000,
			},
		];
		const breakdown = computePatientDebtBreakdown({
			patient: { id: "pat-kuz", balanceKopecks: -6770000, balanceRub: -67700 },
			pendingQueue: queue,
			billingSummary: { totalDueRub: 15000 },
		});
		assert.equal(breakdown.openInvoicesKopecks, 3270000);
		assert.equal(breakdown.openInvoicesCount, 2);
		assert.equal(breakdown.unbilledPlanKopecks, 3500000);
		assert.equal(breakdown.totalRemainingKopecks, 6770000);

		const reconciled = resolveEffectiveBillingSummary({
			billingSummary: { totalDueRub: 15000, totalPaidRub: 926290, totalPlannedRub: 941290 },
			pendingCheckout: queue[0],
			openInvoicesKopecks: breakdown.openInvoicesKopecks,
			patientBalanceKopecks: -6770000,
		});
		assert.equal(reconciled?.totalDueRub, 67700);

		const overviewHtml = normalizeNbsp(
			renderToStaticMarkup(
				React.createElement(FinancePlanningOverview, {
					activePaymentsCount: 4,
					billingSummary: reconciled,
					debtBreakdown: breakdown,
					money,
					onGoToVisit: () => {},
					priorityLabels: { high: "Высокий", medium: "Средний", low: "Низкий" },
					scenarios: [],
					strategyLabels: { conservative: "Консервативный", balanced: "Оптимум", comprehensive: "Премиум" },
				}),
			),
		);
		assert.ok(overviewHtml.includes("67 700 ₽"));
		assert.ok(overviewHtml.includes("К оплате сейчас: 32 700 ₽ (2 счёта)"));
		assert.ok(overviewHtml.includes("В плане: 35 000 ₽"));
		assert.ok(!overviewHtml.includes("15 000 ₽"));

		const toolbarHtml = normalizeNbsp(
			renderToStaticMarkup(
				React.createElement(FinanceToolbarActions, {
					billingSummary: reconciled,
					debtBreakdown: breakdown,
					onPayDebtQuick: () => {},
					money,
					onOpenInvoices: () => {},
				}),
			),
		);
		assert.ok(toolbarHtml.includes("Оплатить счета (32 700 ₽)"));

		const quickCardHtml = normalizeNbsp(
			renderToStaticMarkup(
				React.createElement(CashboxQuickCard, {
					summaryAmount: 7700,
					patientName: "Кузнецов Михаил Викторович",
					hasPatient: true,
					selectedInvoiceNumber: "СЧ-2026-F36DC8",
					debtBreakdown: breakdown,
					onOpenLoyaltyModal: () => {},
					onOpenPaymentModal: () => {},
					onOpenInvoices: () => {},
				}),
			),
		);
		assert.ok(quickCardHtml.includes("К оплате по счёту СЧ-2026-F36DC8"));
		assert.ok(quickCardHtml.includes("32 700"));
		assert.ok(quickCardHtml.includes("35 000"));
		assert.ok(quickCardHtml.includes("67 700"));
		assert.ok(quickCardHtml.includes("w-full sm:w-auto"));

		// Clean patient with zero debt produces 0 breakdown noise
		const zeroBreakdown = computePatientDebtBreakdown({
			patient: { id: "pat-clean", balanceKopecks: 0, balanceRub: 0 },
			pendingQueue: [],
			billingSummary: { totalDueRub: 0 },
		});
		assert.equal(zeroBreakdown.totalRemainingKopecks, 0);
		assert.equal(zeroBreakdown.openInvoicesKopecks, 0);
	});

	it("2. PersonalBalanceCard, PatientOpenInvoicesCard, MobilePatientFinanceTab and plan selector copy are truthful", () => {
		const debtHtml = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				fullName: "Кузнецов Михаил Викторович",
				personalBalance: -67700,
			}),
		);
		// Tracked patientFinanceDepositCards.test.tsx:97 (ACCEPT 9.6/9.6/9.6) explicitly rejects duplicate "(задолженность, к оплате)" next to the badge + footer hint.
		assert.ok(debtHtml.includes("Задолженность"));
		assert.ok(debtHtml.includes("Не оплачено по счетам и плану лечения"));
		assert.equal(debtHtml.includes("(задолженность, к оплате)"), false);
		assert.equal(debtHtml.includes("доступно для списания"), false);

		const zeroHtml = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				fullName: "Петрова Анна Сергеевна",
				personalBalance: 0,
			}),
		);
		assert.equal(zeroHtml.includes("доступно для списания"), false);
		assert.equal(zeroHtml.includes("задолженность, к оплате"), false);

		const positiveHtml = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				fullName: "Иванова Мария",
				personalBalance: 7500,
			}),
		);
		assert.ok(positiveHtml.includes("доступно для списания"));

		const invoicesHtml = normalizeNbsp(
			renderToStaticMarkup(
				React.createElement(PatientOpenInvoicesCard, {
					patientId: "pat-kuz",
					personalBalanceRub: -67700,
					initialInvoices: [
						{ id: "inv-1", invoiceNumber: "СЧ-2026-F36DC8", status: "issued", totalKopecks: 770000, remainingKopecks: 770000, createdAt: "2026-12-20T10:00:00.000Z" },
						{ id: "inv-2", invoiceNumber: "СЧ-2026-000003", status: "issued", totalKopecks: 2500000, remainingKopecks: 2500000, createdAt: "2026-12-21T10:00:00.000Z" },
					],
				}),
			),
		);
		assert.ok(invoicesHtml.includes("СЧ-2026-F36DC8"));
		assert.ok(invoicesHtml.includes("СЧ-2026-000003"));
		// Commit 65b94f565e (ACCEPT 9.6/9.6/9.6) renders human money without ",00" on whole rubles via formatKopecksHumanRu.
		assert.ok(invoicesHtml.includes("32 700 ₽"));
		assert.ok(invoicesHtml.includes("35 000 ₽"));
		assert.ok(invoicesHtml.includes("67 700 ₽"));

		const mobileFinHtml = renderToStaticMarkup(
			React.createElement(MobilePatientFinanceTab, {
				patient: createTestPatient({ id: "pat-kuz", fullName: "Кузнецов Михаил" }),
				patientInvoices: [{ id: "inv-1", number: "СЧ-2026-F36DC8", status: "issued", totalAmountRub: 7700 }],
				balanceRub: -67700,
				money: (v) => `${v} ₽`,
			}),
		);
		assert.ok(mobileFinHtml.includes("К оплате"));
		assert.equal(mobileFinHtml.includes(">Оплачен<"), false);

		const planSelectorHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlansSavedListSelector, {
				loadedPlans: [
					{ id: "pl-1", name: "Тотальная реконструкция окклюзии верхней и нижней челюсти", totalPrice: 450000, status: "Approved", items: [] },
					{ id: "pl-2", name: "Имплантация Straumann BLX и протезирование цирконием", totalPrice: 280000, status: "Draft", items: [] },
				],
				selectedPlanId: "pl-1",
				onSelectPlan: () => {},
				onNewPlan: () => {},
			}),
		);
		assert.ok(planSelectorHtml.includes("line-clamp-2"));
		assert.equal(planSelectorHtml.includes("truncate max-w-[200px]"), false);
	});

	it("3. extractAllergy never truncates allergen names with ellipsis", () => {
		const longAllergen = "лидокаин и сульфиты с отёком Квинке в анамнезе";
		const extracted = extractAllergy(`Аллергия на ${longAllergen}.`);
		assert.equal(extracted, longAllergen);
		assert.equal(extracted?.includes("…"), false);
	});

	it("4. Pricelist popover position clamps strictly inside 390px mobile viewport", () => {
		const leftEdge = computeClampedPopoverPosition({ left: 12, right: 84, bottom: 120 }, 390, 272, 12);
		assert.ok(leftEdge.left >= 12, `left must be >= 12, got ${leftEdge.left}`);
		assert.ok(leftEdge.left + leftEdge.width <= 378, `right edge must be <= 378, got ${leftEdge.left + leftEdge.width}`);

		const rightEdge = computeClampedPopoverPosition({ left: 300, right: 378, bottom: 120 }, 390, 272, 12);
		assert.ok(rightEdge.left >= 12);
		assert.ok(rightEdge.left + rightEdge.width <= 378);

		const desktopPos = computeClampedPopoverPosition({ left: 1120, right: 1200, bottom: 90 }, 1440, 272, 12);
		assert.equal(desktopPos.left, 928);
		assert.equal(desktopPos.width, 272);
	});

	it("5. Visit allergy badges never clip/contradict somatic status and VisitDiaryAnesthesiaBar is removed", () => {
		const formatted = formatAnamnesisStrings(
			{
				allergiesMap: {},
				risksList: [],
				antiName: "",
				bisName: "",
				pregTrim: "trimester_2",
				historyList: [],
				complaintsList: [],
				notesText: "",
			},
			"Лидокаин",
		);
		assert.ok(formatted.fullAnamnesisText.includes("Лидокаин"));
		assert.equal(formatted.fullAnamnesisText.includes("Соматически здоров. Норма"), false);
		assert.ok(formatted.fullAnamnesisText.includes("В остальном соматически без особенностей"));

		const diaryText = formatSafetyProfileToDiaryText({
			pregnancyTrimester: "none",
			hasLidocaineAllergy: true,
		});
		assert.ok(diaryText.includes("Лидокаин"));
		assert.equal(diaryText.toLowerCase().includes("аллергоанамнез не отягощен"), false);

		const bannerHtml = renderToStaticMarkup(
			React.createElement(ToothSomaticStatusBanner, {
				patient: { allergies: "Лидокаин" },
			}),
		);
		assert.ok(bannerHtml.includes('data-testid="tooth-somatic-risk-alert"'));
		assert.ok(bannerHtml.includes("Лидокаин"));
		assert.equal(bannerHtml.includes("Соматически здоров (ASA I)"), false);

		const headerHtml = renderToStaticMarkup(
			React.createElement(PatientAvatarAndInfoSection, {
				activePatient: { id: "p1", fullName: "Тестова Анна", allergies: "Лидокаин" },
				patientAge: "34 года",
				activeAppointment: null,
				activePeers: [],
				summaryText: null,
				activePatientCriticalBadges: [],
				consolidatedAllergyChip: "Аллергия: Лидокаин",
			}),
		);
		assert.ok(headerHtml.includes("break-words"));
		assert.equal(headerHtml.includes("hidden sm:inline-block whitespace-nowrap align-bottom"), false);

		for (const tab of ["all", "treatmentPlan"] as const) {
			const stageHtml = renderToStaticMarkup(
				React.createElement(
					React.Suspense,
					{ fallback: null },
					React.createElement(VisitEmkInteractiveStage, {
						activeEmkTab: tab,
						visitNoteForm: {},
						updateVisitNoteField: () => {},
						isLocked: false,
						effectiveActiveTooth: 36,
						activePatient: { id: "p1", fullName: "Тестова Анна", allergies: "Лидокаин" },
						dashboard: null,
						openVisitId: "v1",
						setIsSoapTemplatesModalOpen: () => {},
					}),
				),
			);
			assert.equal(stageHtml.includes("Вес пациента"), false, `Tab ${tab} must omit forbidden weight calculator (8y)`);
			assert.equal(stageHtml.includes("Кардиориск"), false, `Tab ${tab} must omit forbidden cardiorisk bar (8y)`);
		}
	});

	it("6. Schedule AppointmentGridCard adapts cleanly for 35m, 55m, and >60m slots with surname + initials", () => {
		assert.equal(formatCompactSchedulePatientName("Воронов Дмитрий Сергеевич", true), "Воронов Д.");
		assert.equal(formatCompactSchedulePatientName("Ковалева Анна Петровна", true), "Ковалева А.");

		const pat = createTestPatient({
			id: "pat-vor",
			fullName: "Воронов Дмитрий Сергеевич",
			notes: "Аллергия на лидокаин",
		});
		const doc = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович" });
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: { staff: [doc], chairs: [createTestChair({ id: "c1", name: "Кабинет 1" })] },
		});
		const commonProps = {
			gridStep: 30,
			baseSlotHeightPx: 76,
			chair: { id: "c1", name: "Кабинет 1" },
			effectiveChairs: [{ id: "c1", name: "Кабинет 1" }],
			doctors: [doc],
			patientLookupMap: new Map([[pat.id, pat]]),
			staffLookupMap: new Map([[doc.id, doc]]),
			collisionMap: new Map(),
			dashboard,
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16),
			appointmentLabels,
			isHovered: false,
			isStatusPickerOpen: false,
			isMenuOpen: false,
			isNearBottom: false,
			isNearRightEdge: false,
			onAppointmentClick: () => {},
			onSelectMobileAppt: () => {},
			onQuickStatusChange: () => {},
			onAdjustDuration: () => {},
			onShiftLateness: () => {},
			onReassignChair: () => {},
			onReassignDoctor: () => {},
			onFreeSlotToWaitlist: () => {},
			onMouseEnter: () => {},
			onMouseLeave: () => {},
			onKeepHovered: () => {},
			onToggleStatusPicker: () => {},
			onToggleMenu: () => {},
			onCloseStatusPicker: () => {},
			onCloseMenu: () => {},
		};

		const appt35 = createTestAppointment({
			id: "a-35",
			patientId: pat.id,
			doctorUserId: doc.id,
			chairId: "c1",
			startsAt: "2026-12-26T08:30:00.000Z",
			endsAt: "2026-12-26T09:05:00.000Z",
			status: "completed",
			reason: "Осмотр после пломбирования",
		});
		const html35 = renderToStaticMarkup(
			React.createElement(AppointmentGridCard, { ...commonProps, appointment: appt35, exactCardHeightPx: 58 }),
		);
		assert.ok(html35.includes("Воронов Д."));
		assert.ok(html35.includes('data-testid="appointment-allergy-badge-a-35"'));
		// adbc3f6d1a keeps compact h-[18px] footer row on tight 35m cards so allergy badge, procedure and quick CTA stay visible without signals-row overflow
		assert.ok(html35.includes("appointment-card-row-footer"), "35m card keeps compact footer row hosting procedure + allergy chip + CTA");
		assert.ok(html35.includes("!h-[18px]") && html35.includes("!max-h-[18px]"), "35m footer must use compact 18px controls");
		assert.equal(html35.includes("appointment-card-row-signals"), false, "35m card must NOT render separate signals row");

		const appt55 = createTestAppointment({
			id: "a-55",
			patientId: pat.id,
			doctorUserId: doc.id,
			chairId: "c1",
			startsAt: "2026-12-26T09:00:00.000Z",
			endsAt: "2026-12-26T09:55:00.000Z",
			status: "confirmed",
			reason: "Лечение кариеса 36",
		});
		const html55 = renderToStaticMarkup(
			React.createElement(AppointmentGridCard, { ...commonProps, appointment: appt55, exactCardHeightPx: 88 }),
		);
		assert.ok(html55.includes("Воронов Д."));
		assert.ok(html55.includes("appointment-card-row-footer"));
		// SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS enforces exact 28x28 square geometry (p-0).
		assert.ok(html55.includes("h-7 w-7 min-h-[28px] min-w-[28px] max-h-[28px] max-w-[28px]"));
		assert.ok(html55.includes("p-0"));
		assert.ok(html55.includes("Прибыл"));
	});
});
