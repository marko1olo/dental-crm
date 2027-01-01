import type { Dashboard } from "@dental/shared";
import { kopecksToRubles } from "@dental/shared";
import { ChevronDown, ChevronUp, ClipboardList } from "lucide-react";
import React, { useState } from "react";
import { FinanceTaxDeductionCard } from "./components/finance/FinanceTaxDeductionCard";
import { DenteButton } from "./components/ui/index.js";
import { useClinicLocale } from "./i18n/ClinicLocaleContext";
import type { PatientDebtBreakdown } from "./views/financeView/useFinanceView.js";

type TreatmentPlanScenario = Dashboard["treatmentPlanScenarios"][number];
type ServiceCatalogItem = Dashboard["serviceCatalog"][number];

type MoneyFormatter = (value: number | null) => string;

function ruCount(value: number, forms: [string, string, string]): string {
	const absolute = Math.abs(value);
	const lastTwo = absolute % 100;
	const last = absolute % 10;
	const form =
		lastTwo >= 11 && lastTwo <= 14
			? forms[2]
			: last === 1
				? forms[0]
				: last >= 2 && last <= 4
					? forms[1]
					: forms[2];
	return `${value} ${form}`;
}

/*
 * ПОДПИСЬ ДЛЯ НЕПОСЧИТАННОГО СЧЁТЧИКА.
 *
 * Дословно то же слово, которым общая money() (AppHelpers.tsx,
 * `moneyUnknownLabel`) печатает неизвестную сумму: в одной плитке стоят сумма и
 * счётчик, и два разных слова про одно и то же состояние читались бы как два
 * разных состояния. Своя константа, а не импорт: AppHelpers — модуль на шесть
 * тысяч строк, который тянет за собой разметку и таблицы стилей, и лист-панели
 * незачем на него завязываться. Расхождение слов не оставлено на честное слово —
 * равенство закреплено проверкой (tests/financeSummaryUnknownIsNotZero.test.tsx).
 */
export const financeSummaryUnknownLabel = "—";

type FinancePlanningOverviewProps = {
	activePaymentsCount: number;
	/*
	 * null — «сводка не посчитана», а не «сводка нулевая».
	 *
	 * Источник: useAppLogic.tsx, patientBillingSummary — null, пока нет дашборда
	 * или не выбран пациент. Общая схема (billingSummarySchema) не тронута: её
	 * поля остаются number, неопределённость выражена отсутствием всего объекта.
	 */
	billingSummary: Dashboard["billingSummary"] | null;
	debtBreakdown?: PatientDebtBreakdown | null | undefined;
	money: MoneyFormatter;
	onGoToVisit: () => void;
	priorityLabels: Record<TreatmentPlanScenario["priority"], string>;
	scenarios: TreatmentPlanScenario[];
	strategyLabels: Record<TreatmentPlanScenario["strategy"], string>;
	onOpenTaxCertificateModal?: () => void;
};

type ServiceCatalogStripProps = {
	categoryLabels: Record<ServiceCatalogItem["category"], string>;
	money: MoneyFormatter;
	onGoToPrices: () => void;
	services: ServiceCatalogItem[];
	canManagePrices?: boolean | undefined;
};

export function FinancePlanningOverview({
	activePaymentsCount,
	billingSummary,
	debtBreakdown,
	money,
	onGoToVisit,
	priorityLabels,
	scenarios,
	strategyLabels,
	onOpenTaxCertificateModal,
}: FinancePlanningOverviewProps) {
	const [showScenarios, setShowScenarios] = useState(false);
	const clinicLocale = useClinicLocale();
	const isRubClinic = clinicLocale.currencyCode === "RUB";

	return (
		<>
			{/*
        ДЕНЬГИ ЗДЕСЬ БЕЗ `?? 0`. Все четыре суммы печатались через
        `money(billingSummary?.поле ?? 0)`, то есть неизвестное превращалось в
        ноль ДО форматирования, и общая правка money() до этих плиток не
        доставала. Пока сводки нет, экран уверенно показывал «План лечения 0 ₽,
        Оплачено 0 ₽, Остаток 0 ₽» — то же самое, что «пациент ничего не
        должен».

        ДОЛГ, КОТОРЫЙ ЗДЕСЬ БЫЛ ОПИСАН, ЗАКРЫТ. Прежний текст говорил:
        useAppLogic.tsx при отсутствии дашборда или пациента ВОЗВРАЩАЕТ сводку из
        нулей, поэтому сюда доезжают настоящие нули и правка money() инертна.
        Теперь `patientBillingSummary` в этом случае отдаёт null, и до money()
        доезжает undefined — она печатает «не определено». Общая схема при этом не
        менялась: nonNegativeMoneyRubSchema так и не допускает null
        (packages/shared/src/index.ts), признак неопределённости стоит на самой
        сводке, а не в её полях.

        СЧЁТЧИКИ ТОЖЕ ПЕРЕСТАЛИ ВРАТЬ, И ЭТО НЕ ЗАОДНО. Прежнее объяснение
        оставляло им `?? 0` с доводом «ноль открытых позиций — осмысленное
        „позиций нет“». Довод верен, только пока число приходит из посчитанной
        сводки. Когда сводки нет вовсе, «0 открытых позиций» под суммой «не
        определено» — это два противоположных утверждения в одной плитке.
        Поэтому: сводка есть — печатаем число как есть (ноль остаётся нулём),
        сводки нет — та же подпись «не определено».

        `activePaymentsCount` НЕ ТРОНУТ намеренно: это отдельный пропс со своей
        правдой (список платежей), а не поле неизвестной сводки. Гасить его по
        чужому признаку — значит прятать настоящий счётчик, если сводку когда-то
        передадут null вместе с непустым списком платежей.

        ПОЧЕМУ В СУММАХ СТОИТ `?? null`, И ЭТО НЕ ВОЗВРАТ `?? 0` ДРУГИМИ БУКВАМИ.
        MoneyFormatter в этом файле объявлен `(value: number | null) => string` —
        undefined он не принимает. Пока сводка была не-nullable, `?.` не мог дать
        undefined и запись `money(billingSummary?.totalPaidRub)` компилировалась;
        с признаком «не посчитано» она перестала (tsc: TS2345, четыре плитки).
        Тип формата НАМЕРЕННО не расширен до undefined: пусть каждое место скажет
        словом, что означает «значения нет». `?? null` отдаёт money() ровно то,
        чем она печатает «не определено», а `?? 0` вернул бы «0 ₽» — тот самый
        дефект. Разница именно в этом знаке, и охрана (tests/moneyUnknownNotZero)
        ловит только нулевой вариант.
      */}
			{billingSummary === null && (
				<div
					className="sm:hidden px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]"
					data-testid="finance-summary-no-patient-mobile"
				>
					Выберите пациента, чтобы увидеть план, оплаты и остаток.
				</div>
			)}
			<section
				className={`finance-summary-grid ${isRubClinic ? "" : "finance-summary-grid--3"} text-[var(--ink)] mb-2 sm:mb-3 ${billingSummary === null ? "hidden sm:grid" : ""}`}
				aria-label="Финансовая сводка"
				data-testid="finance-planning"
			>
				<article>
					<span>План лечения</span>
					<strong className={`dente-money font-sans tabular-nums text-left ${billingSummary && billingSummary.totalPlannedRub === 0 ? "text-[var(--ink-muted)]" : ""}`}>
						{billingSummary ? money(billingSummary.totalPlannedRub) : "—"}
					</strong>
					<p>
						{billingSummary
							? ruCount(billingSummary.openTreatmentItems, [
									"открытая позиция",
									"открытые позиции",
									"открытых позиций",
								])
							: financeSummaryUnknownLabel}
					</p>
				</article>
				<article>
					<span>Оплачено</span>
					<strong className={`dente-money font-sans tabular-nums text-left ${billingSummary && billingSummary.totalPaidRub === 0 ? "text-[var(--ink-muted)]" : ""}`}>
						{billingSummary ? money(billingSummary.totalPaidRub) : "—"}
					</strong>
					<p>
						{billingSummary ? (
							<>
								<span className="sm:hidden">
									{ruCount(activePaymentsCount, ["платёж", "платежа", "платежей"])}
								</span>
								<span className="hidden sm:inline">
									{ruCount(activePaymentsCount, ["платёж", "платежа", "платежей"])} пациента
								</span>
							</>
						) : (
							financeSummaryUnknownLabel
						)}
					</p>
				</article>
				<article
					className={
						(billingSummary?.totalDueRub ?? 0) > 0 ? "finance-due" : ""
					}
				>
					<span>Остаток</span>
					<strong className={`dente-money font-sans tabular-nums text-left ${billingSummary && billingSummary.totalDueRub === 0 ? "text-[var(--ink-muted)]" : ""}`}>
						{billingSummary ? money(billingSummary.totalDueRub) : "—"}
					</strong>
					<p className="whitespace-normal break-words">
						{billingSummary
							? debtBreakdown &&
								debtBreakdown.openInvoicesKopecks > 0 &&
								debtBreakdown.unbilledPlanKopecks > 0
								? `К оплате сейчас: ${money(kopecksToRubles(debtBreakdown.openInvoicesKopecks)).replace(/ /g, "\u00A0")} (${ruCount(debtBreakdown.openInvoicesCount, ["счёт", "счёта", "счетов"]).replace(/ /g, "\u00A0")}) · В\u00A0плане: ${money(kopecksToRubles(debtBreakdown.unbilledPlanKopecks)).replace(/ /g, "\u00A0")}`
								: `${ruCount(billingSummary.unpaidDocuments, ["документ", "документа", "документов"])} без оплаты`
							: financeSummaryUnknownLabel}
					</p>
				</article>
				<FinanceTaxDeductionCard
					taxDeductionEligibleRub={billingSummary ? billingSummary.taxDeductionEligibleRub : null}
					money={money}
				/>
			</section>

			{(scenarios ?? []).length > 0 && (
				<section className="plan-scenarios mb-4" aria-label="Варианты плана лечения">
					<div
						className="panel-heading"
						style={{
							display: "flex",
							justifyContent: "space-between",
							alignItems: "center",
						}}
					>
						<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
							<h3>Варианты плана</h3>
							<span className="status-pill status-confirmed">
								{(scenarios ?? []).length}
							</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="secondary-button button-sm"
							style={{ display: "flex", alignItems: "center", gap: "4px" }}
							onClick={() => setShowScenarios(!showScenarios)}
							rightIcon={
								showScenarios ? <ChevronUp size={16} /> : <ChevronDown size={16} />
							}
						>
							{showScenarios
								? "Скрыть"
								: `Показать ${(scenarios ?? []).length} варианта`}
						</DenteButton>
					</div>
					{showScenarios && (
						<div className="plan-scenario-grid">
							{(scenarios ?? []).map((scenario) => (
								<article
									className={`plan-scenario priority-${scenario.priority}`}
									key={scenario.id}
								>
									<div className="scenario-header">
										<span>
											{strategyLabels[scenario.strategy]} ·{" "}
											{priorityLabels[scenario.priority]}
										</span>
										<strong>{money(scenario.totalRub)}</strong>
									</div>
									<h3>{scenario.title}</h3>
									<p>
										{scenario.visitCount} виз. ·{" "}
										{scenario.durationMonths
											? `${scenario.durationMonths} мес.`
											: "сегодня"}{" "}
										· {(scenario.includedServiceIds ?? []).length} услуг
									</p>
									<div className="scenario-phase-list">
										{(scenario.phases ?? []).map((phase) => (
											<div key={`${scenario.id}-${phase.title}`}>
												<span>
													{phase.title} · {phase.window}
												</span>
												<strong>{money(phase.amountRub)}</strong>
												<p>{phase.focus}</p>
											</div>
										))}
									</div>
									<div className="scenario-notes">
										<p>
											<strong>Плюс:</strong> {scenario.pros?.[0] ?? ""}
										</p>
										<p>
											<strong>Компромисс:</strong>{" "}
											{scenario.tradeoffs?.[0] ?? ""}
										</p>
										{scenario.clinicalWarnings?.[0] ? (
											<small>{scenario.clinicalWarnings[0]}</small>
										) : null}
									</div>
								</article>
							))}
						</div>
					)}
				</section>
			)}
		</>
	);
}

export function ServiceCatalogStrip({
	categoryLabels,
	money,
	onGoToPrices,
	services,
	canManagePrices = true,
}: ServiceCatalogStripProps) {
	const visibleServices = (services ?? []).slice(0, 6);

	if (visibleServices.length === 0) {
		return (
			<section
				className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3.5 py-2.5 text-xs text-[var(--muted)]"
				aria-label="Каталог услуг"
			>
				<div className="flex items-center gap-2 min-w-0">
					<ClipboardList className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
					<span className="min-w-0">
						{canManagePrices
							? "Прайс-лист пока не заполнен — добавьте услуги, чтобы суммы подставлялись автоматически."
							: "Прайс-лист пока не заполнен. Настроить его может руководитель в разделе «Настройки»."}
					</span>
				</div>
				{canManagePrices && (
					<DenteButton variant="secondary" size="sm" type="button" onClick={onGoToPrices} className="shrink-0">
						Открыть прайс
					</DenteButton>
				)}
			</section>
		);
	}

	return (
		<section className="service-catalog-strip" aria-label="Каталог услуг">
			{visibleServices.map((service) => (
				<article key={service.id}>
					<span>{service.code}</span>
					<strong>{service.title}</strong>
					<p>
						{categoryLabels[service.category]} · {money(service.basePriceRub)}{" "}
						· {service.durationMinutes} мин
					</p>
				</article>
			))}
		</section>
	);
}
