import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, RecommendedAction } from "@dental/shared";
import { money } from "../AppHelpers";
import { ShiftTodoListSection } from "../components/shift/ShiftTodoListSection";
import { DoctorShiftInChairHero } from "../components/shift/heroCard/DoctorShiftInChairHero";
import { DoctorShiftHeroCard } from "../components/shift/DoctorShiftHeroCard";
import { DoctorShiftControlBar } from "../components/shift/DoctorShiftControlBar";
import { DoctorShiftEarningsCard } from "../components/shift/cashSection/DoctorShiftEarningsCard";
import { appointmentsCountLabel, STATUS_LABELS } from "../components/shift/visitsKpi/visitsKpiTypes";
import { MobileShiftCockpit } from "../components/shift/mobileCockpit/MobileShiftCockpitFacade";
import { MobileShiftBottomBar } from "../components/shift/mobileCockpit/MobileShiftBottomBar";
import { PatientsCategorySegmentedBar } from "../components/patients/filterToolbar/PatientsCategorySegmentedBar";
import { PatientsToolbarActions } from "../components/patients/filterToolbar/PatientsToolbarActions";
import { MobilePatientsGroupedList } from "../components/patients/mobile/MobilePatientsGroupedList";
import { PatientTopHeader } from "../components/patients/header/PatientTopHeader";
import {
	computeShiftChannelsTotals,
	FinanceShiftChannelsStrip,
	type ShiftChannelPaymentInput,
} from "../views/financeView/FinanceShiftChannelsStrip";
import { CashboxQuickCard } from "../views/financeView/CashboxQuickCard";
import { FinanceLedger } from "../FinanceLedger";
import { FinanceToolbarMenuItems } from "../components/finance/toolbar/FinanceToolbarMenuItems";

function cleanSsrHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ");
}

describe("Daily Slots Variant C Invariants (001 Shift / 003 Patients / 006 Finance)", () => {
	it("001 ShiftView: ShiftTodoListSection renders 0px noise when empty and renders action items when non-empty", () => {
		const emptyHtml = renderToStaticMarkup(
			<ShiftTodoListSection
				visibleRecommendedActions={[]}
				patientsById={new Map()}
				onRunRecommendedAction={() => {}}
			/>,
		);
		assert.equal(emptyHtml, "", "0 open tasks must produce 0px DOM output");

		const action: RecommendedAction = {
			id: "act-1",
			priority: "high",
			title: "Подписать дневник приёма",
			detail: "Визит завершён без подписи",
			section: "visit",
			source: "clinical_ops",
			actionLabel: "Открыть карту",
			patientId: "pat-1",
		};
		const populatedHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<ShiftTodoListSection
					visibleRecommendedActions={[action]}
					recommendedActionPriorityLabels={{ high: "Срочно" }}
					patientsById={new Map([["pat-1", { fullName: "Морозова Елена" }]])}
					onRunRecommendedAction={() => {}}
				/>,
			),
		);
		assert.ok(populatedHtml.includes("shift-todo-list-section"));
		assert.ok(populatedHtml.includes("Подписать дневник приёма"));
		assert.ok(populatedHtml.includes("Морозова Елена"));
		assert.ok(populatedHtml.includes("1 дело"));
	});

	it("001 ShiftView: DoctorShiftInChairHero exposes single Primary CTA 'Открыть приём' and clean clinical labels", () => {
		const html = cleanSsrHtml(
			renderToStaticMarkup(
				<DoctorShiftInChairHero
					currentPatient={{ id: "p-1", fullName: "Соколов Иван", phone: "+7 916 111-22-33" }}
					currentPatientHasCallablePhone={true}
					currentPatientCallablePhone="+79161112233"
					currentAppointmentReason="Лечение кариеса 16"
					onOpenVisit={() => {}}
					onOpenImaging={() => {}}
				/>,
			),
		);
		assert.ok(html.includes('data-testid="btn-shift-hero-open-visit"'));
		assert.ok(html.includes("Открыть приём"));
		assert.equal(html.includes("Открыть приём / ЭМК"), false, "No slash/abbreviation in primary CTA");
		assert.ok(html.includes("2. Медкарта"));
		assert.ok(html.includes("tabular-nums"));
		assert.ok(html.includes("+7 (916) 111-22-33"), "Phone must be formatted cleanly");
		assert.equal(html.includes("→"), false, "Status stepper must use hairline dividers instead of raw text arrows");
	});

	it("001 ShiftView Q-02: kills 0₽ 30d sparkline/duplicate right card, resolves closed-shift status conflict, formats typography, and flips Mobile HIG order", () => {
		assert.equal(appointmentsCountLabel(1), "1 приём");
		assert.equal(STATUS_LABELS.confirmed, "Подтверждён");

		// 0₽ + empty 30d series + hideDuplicateKpiGrid -> 0px DOM noise
		const hiddenZeroRightCard = renderToStaticMarkup(
			<DoctorShiftEarningsCard
				totalRevenueRub={0}
				estimatedDoctorPayoutRub={0}
				userRole="doctor"
				timeseries30d={[]}
				hideDuplicateKpiGrid={true}
			/>,
		);
		assert.equal(hiddenZeroRightCard, "", "Zero-revenue right-column card must render 0px when top bar already shows KPIs");

		const standaloneZeroCard = cleanSsrHtml(
			renderToStaticMarkup(
				<DoctorShiftEarningsCard
					totalRevenueRub={0}
					estimatedDoctorPayoutRub={0}
					userRole="doctor"
					timeseries30d={[]}
				/>,
			),
		);
		assert.equal(standaloneZeroCard.includes("doctor-30d-earnings-sparkline"), false, "0₽ 30d sparkline box must return null");
		assert.equal(standaloneZeroCard.includes("Обновление"), false, "Must never show ellipsis loading text when 0₽");

		// Closed shift Hero never claims "Сейчас в кресле"
		const closedHeroHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<DoctorShiftHeroCard
					isShiftOpen={false}
					isActuallyInChair={false}
					onToggleShift={() => {}}
					currentPatient={{ id: "p-1", fullName: "Смирнова Екатерина Васильевна", phone: "+79164421890" }}
					currentPatientHasCallablePhone={true}
					currentPatientCallablePhone="+79164421890"
					currentAppointmentReason="Лечение кариеса 36 зуба"
					nextAppointment={{ startsAt: "2026-12-21T14:00:00.000Z", reason: "Лечение кариеса 36 зуба" }}
					nextAppointmentPatient={{ id: "p-1", fullName: "Смирнова Екатерина Васильевна", phone: "+79164421890" }}
					todayAppointmentsCount={1}
					formatClockTime={() => "17:00"}
					onOpenVisit={() => {}}
					onOpenImaging={() => {}}
					onStartNextAppointment={() => {}}
					onOpenSchedule={() => {}}
				/>,
			),
		);
		assert.equal(closedHeroHtml.includes("Сейчас в кресле"), false, "Closed shift must never display 'Сейчас в кресле'");
		assert.ok(closedHeroHtml.includes("Подготовка к смене"));
		assert.ok(closedHeroHtml.includes("btn-shift-hero-open-shift"));
		assert.ok(closedHeroHtml.includes("+7 (916) 442-18-90"), "Closed hero must format raw phone number");

		// Mobile HIG flip: Hero CTA -> Queue -> Compact collapsible finance summary
		const mobileHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<MobileShiftCockpit
					isShiftOpen={false}
					onToggleShift={() => {}}
					doctorName="Орлов Алексей Викторович"
					cabinetName="Кабинет №1"
					totalAppointmentsCount={1}
					completedCount={0}
					inChairCount={0}
					totalRevenueRub={0}
					estimatedDoctorPayoutRub={0}
					userRole="doctor"
					appointments={[
						{
							id: "a-1",
							patientId: "p-1",
							patientName: "Смирнова Екатерина Васильевна",
							timeStart: "17:00",
							timeEnd: "18:00",
							serviceTitle: "Лечение кариеса 36 зуба",
							statusKey: "waiting",
							statusLabel: "Подтверждён",
							priceRub: 0,
						},
					]}
					onOpenPatientEmk={() => {}}
					onOpenSchedule={() => {}}
				/>,
			),
		);
		const heroPos = mobileHtml.indexOf('data-testid="mobile-shift-hero-action-card"');
		const queuePos = mobileHtml.indexOf("Пациенты сегодня (1)");
		const financePos = mobileHtml.indexOf('data-testid="mobile-shift-finance-summary"');
		assert.ok(heroPos > 0 && queuePos > heroPos && financePos > queuePos, "Mobile order must be Hero CTA -> Queue -> Finance summary");
		assert.ok(mobileHtml.includes('data-testid="btn-mobile-hero-primary-cta"'), "Mobile first screen must expose 1 Primary CTA");
		assert.equal(
			(mobileHtml.match(/Открыть смену/g) ?? []).length,
			1,
			"Closed mobile shift must render strictly 1 'Открыть смену' CTA (no bottom-bar duplicate)",
		);
		assert.equal(
			mobileHtml.includes('data-testid="btn-mobile-primary-shift-toggle"'),
			false,
			"Bottom bar must hide duplicate 'Открыть смену' while shift is closed",
		);
	});

	it("001 ShiftView: solo_doctor hides payroll controls and doctor mobile CTA hides cashier wording", () => {
		const soloBarHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<DoctorShiftControlBar
					isShiftOpen={true}
					onToggleShift={() => {}}
					onOpenPayrollModal={() => {}}
					onOpenT13Timesheet={() => {}}
					onCallAssistant={() => {}}
					hidePayrollControls={true}
					doctorName="Соколов А.В."
					shiftStats={{
						completedCount: 3,
						totalAppointments: 5,
						inProgressCount: 1,
						totalRevenueRub: 18500,
						doctorCommissionPct: null,
						estimatedDoctorPayoutRub: 18500,
					}}
				/>,
			),
		);
		assert.equal(soloBarHtml.includes("btn-shift-open-payroll"), false, "solo_doctor must not render payroll button");
		assert.ok(soloBarHtml.includes("Личный доход за смену"));
		assert.ok(soloBarHtml.includes("dente-money"));

		const doctorMobileFooter = cleanSsrHtml(
			renderToStaticMarkup(
				<MobileShiftBottomBar isShiftOpen={true} onToggleShift={() => {}} userRole="doctor" />,
			),
		);
		assert.ok(doctorMobileFooter.includes("Закрыть смену"));
		assert.equal(doctorMobileFooter.includes("сверить кассу"), false, "doctor role must not mention cash register");
		assert.equal(doctorMobileFooter.includes("и кассу"), false, "doctor role must not mention cash register");
	});

	it("003 PatientsView: replaces stigmatizing 'Должники' with 'С долгом', bans ellipsis, and renders actionable mobile Empty State", () => {
		const segHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<PatientsCategorySegmentedBar
					categoryFilter="debt"
					onCategoryFilterChange={() => {}}
					counts={{ countAll: 12, countTreatment: 4, countPrimary: 3, countDebt: 2, countArchive: 1 }}
				/>,
			),
		);
		assert.ok(segHtml.includes("С долгом (2)"));
		assert.equal(segHtml.includes("Должники"), false, "Stigmatizing label must be removed");

		const actionsHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<PatientsToolbarActions
					onOpenRecallsHub={() => {}}
					onOpenTactileSearch={() => {}}
					showLostPatientsOnly={false}
					onToggleLostPatients={() => {}}
					isLoadingLost={true}
					onOpenCreatePatient={() => {}}
				/>,
			),
		);
		assert.ok(actionsHtml.includes("Новый пациент"));
		assert.equal(actionsHtml.includes("..."), false, "No ellipsis in toolbar buttons");

		const emptyMobileHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<MobilePatientsGroupedList
					patients={[]}
					selectedPatientId={null}
					onSelectPatient={() => {}}
					onCreatePatient={() => {}}
					onOpenTactileSearch={() => {}}
					query=""
					onQueryChange={() => {}}
					onClearQuery={() => {}}
					money={money}
				/>,
			),
		);
		assert.ok(emptyMobileHtml.includes("Новый пациент"), "Empty mobile registry must provide direct CTA");

		const headerDebtHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<PatientTopHeader
					selectedPatient={{ id: "p-2", fullName: "Тихонов Павел", phone: "+79263017712" }}
					patientBalance={-13600}
					patientCoreSaveState="idle"
					patientCoreDirty={false}
					onSavePatientCore={() => {}}
					onOpenVisit={() => {}}
					onBookAppointment={() => {}}
					onOpenPatientCardModal={() => {}}
					onOpenLoyaltyModal={() => {}}
					onExecuteSomaticNorm={() => {}}
				/>,
			),
		);
		assert.ok(headerDebtHtml.includes("Долг 13 600 ₽"));
		assert.ok(headerDebtHtml.includes("dente-money"));
	});

	it("006 FinanceView: computes exact integer-kopeck shift channels, hides refunded/empty strips, and keeps clean CTA copy", () => {
		const emptyTotals = computeShiftChannelsTotals([]);
		assert.equal(emptyTotals.totalKopecks, 0);
		assert.equal(emptyTotals.paidCount, 0);

		const emptyStripHtml = renderToStaticMarkup(
			<FinanceShiftChannelsStrip dayPayments={[]} />,
		);
		assert.equal(emptyStripHtml, "", "Zero shift payments must render 0px noise");

		const payments: readonly ShiftChannelPaymentInput[] = [
			{ method: "card", amountRub: 18500.5, status: "paid" },
			{ method: "sbp", amountRub: 12000, status: "paid" },
			{ method: "cash", amountRub: 9500.25, status: "paid" },
			{ method: "cash", amountRub: 5000, status: "refunded" },
			{ method: "deposit", amountRub: 0, status: "paid" },
		];

		const totals = computeShiftChannelsTotals(payments);
		assert.equal(totals.paidCount, 3, "Refunded and zero payments must be excluded");
		assert.equal(totals.cardKopecks, 1_850_050);
		assert.equal(totals.sbpKopecks, 1_200_000);
		assert.equal(totals.cashKopecks, 950_025);
		assert.equal(totals.depositKopecks, 0);
		assert.equal(totals.totalKopecks, 4_000_075);

		const stripHtml = cleanSsrHtml(
			renderToStaticMarkup(<FinanceShiftChannelsStrip dayPayments={payments} />),
		);
		assert.ok(stripHtml.includes("finance-shift-channels-strip"));
		assert.ok(stripHtml.includes("40 000,75 ₽"));
		assert.ok(stripHtml.includes("3 платежа"));
		assert.ok(stripHtml.includes("opacity-55"), "Zero deposit channel must be visually muted");

		const zeroCardHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<CashboxQuickCard
					summaryAmount={0}
					patientName="Морозова Елена"
					hasPatient={true}
					onOpenLoyaltyModal={() => {}}
					onOpenPaymentModal={() => {}}
				/>,
			),
		);
		assert.ok(zeroCardHtml.includes("Принять оплату"));
		assert.equal(zeroCardHtml.includes("Пробить чек"), false);
		assert.equal(zeroCardHtml.includes("Долг 0 ₽"), false);

		const categoryLabels: Record<Dashboard["serviceCatalog"][number]["category"], string> = {
			diagnostics: "Диагностика",
			therapy: "Терапия",
			hygiene: "Гигиена",
			surgery: "Хирургия",
			orthopedics: "Ортопедия",
			orthodontics: "Ортодонтия",
			pediatrics: "Детская",
			implantology: "Имплантология",
		};
		const paymentMethodLabels: Record<Dashboard["payments"][number]["method"], string> = {
			cash: "Наличные",
			card: "Карта",
			sbp: "СБП",
			transfer: "Перевод",
			dms: "ДМС",
			deposit: "Депозит",
		};
		const treatmentStatusLabels: Record<Dashboard["treatmentPlanItems"][number]["status"], string> = {
			planned: "Запланировано",
			approved: "Согласовано",
			in_progress: "В работе",
			completed: "Выполнено",
			cancelled: "Отменено",
		};
		const samplePayment: Dashboard["payments"][number] = {
			id: "pay-1",
			patientId: "p-1",
			documentId: null,
			method: "card",
			amountRub: 4500,
			status: "paid",
			paidAt: "2026-12-21T10:15:00.000Z",
			fiscalReceiptNumber: "1042",
			taxDeductionCode: null,
			note: null,
		};

		const ledgerHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<FinanceLedger
					categoryLabels={categoryLabels}
					documents={[]}
					formatDateTime={(v) => v}
					money={money}
					onFocusPaymentCapture={() => {}}
					onGoToVisit={() => {}}
					paymentFiscalReceiptLabel={() => "1042"}
					paymentMethodLabels={paymentMethodLabels}
					payments={[samplePayment]}
					serviceCatalog={[]}
					treatmentItems={[]}
					treatmentStatusLabels={treatmentStatusLabels}
				/>,
			),
		);
		assert.equal(ledgerHtml.includes("не выбран"), false, "Empty tax deduction code must not print noise");
		assert.equal(ledgerHtml.includes("без примечания"), false, "Empty payment note must not print noise");
		assert.ok(ledgerHtml.includes("Без привязанного документа"));
		assert.ok(ledgerHtml.includes("dente-money"));

		const linkedDocHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<FinanceLedger
					categoryLabels={categoryLabels}
					documents={[
						{
							id: "doc-1",
							organizationId: "org-1",
							patientId: "p-1",
							visitId: null,
							kind: "invoice",
							title: "Счёт №1",
							status: "issued",
							issuedAt: "2026-12-21T10:00:00.000Z",
						},
					]}
					formatDateTime={(v) => v}
					money={money}
					onFocusPaymentCapture={() => {}}
					onGoToVisit={() => {}}
					paymentFiscalReceiptLabel={() => ""}
					paymentMethodLabels={paymentMethodLabels}
					payments={[
						{ ...samplePayment, id: "pay-doc", documentId: "doc-1" },
						{ ...samplePayment, id: "pay-plan", documentId: "inv-unlisted" },
						{ ...samplePayment, id: "pay-inv", invoiceId: "inv-1" },
					]}
					serviceCatalog={[]}
					treatmentItems={[]}
					treatmentStatusLabels={treatmentStatusLabels}
				/>,
			),
		);
		assert.ok(linkedDocHtml.includes("Документ: Счёт №1"));
		assert.ok(linkedDocHtml.includes("Платёж по плану лечения"));
		assert.ok(linkedDocHtml.includes("Платёж по счёту"));
		assert.equal(linkedDocHtml.includes("документ не найден"), false);
	});

	it("006 FinanceView RBAC: admin/registrar/curator never see P&L and clean menu copy replaces jargon", () => {
		const baseProps = {
			isFinanceOptionsOpen: true,
			onToggleFinanceOptions: () => {},
			onCloseFinanceOptions: () => {},
			onOpenPnl: () => {},
			onGoToDocuments: () => {},
			onOpenCashbox: () => {},
			onOpenSplitPayment: () => {},
			onOpenAccountingExport: () => {},
			isCashShiftOpen: false,
			onToggleCashShift: () => {},
		};

		for (const role of ["admin", "registrar", "curator"] as const) {
			const html = cleanSsrHtml(
				renderToStaticMarkup(<FinanceToolbarMenuItems {...baseProps} userRole={role} />),
			);
			assert.equal(html.includes("Доходы и расходы"), false, `Role ${role} must not see P&L`);
			assert.ok(html.includes("Смешанная оплата"), "Clean Russian copy for split payment");
			assert.equal(html.includes("Сплит-оплата"), false, "No jargon in split payment menu item");
		}

		const ownerHtml = cleanSsrHtml(
			renderToStaticMarkup(<FinanceToolbarMenuItems {...baseProps} userRole="owner" />),
		);
		assert.ok(ownerHtml.includes("Доходы и расходы"), "Owner must retain P&L access");
		assert.ok(ownerHtml.includes("Выгрузка в 1С"), "Clean Russian copy for 1C export");
		assert.equal(ownerHtml.includes("CommerceML"), false, "No technical protocol jargon in menu item");
	});
});
