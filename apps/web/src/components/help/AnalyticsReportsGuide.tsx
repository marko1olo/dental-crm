/**
 * DENTE CRM — Analytics, Reports & Payroll Quick Guide
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Mandates 8e, 8n, 8x
 *
 * 1-Page Clinical Cheat Sheet:
 * - Real-time clinic revenue, daily cash totals, average ticket
 * - Chair utilization and appointment show rate metrics
 * - Doctor piece-rate earnings & fee statement calculation with ZTL lab cost deduction
 * - Exportable financial and administrative summaries
 * - Hotkeys, FAQs, and interactive tour button
 */

import React, { useState } from "react";
import { rublesToKopecks, kopecksToRubles, calculatePercentDiscountKopecks } from "@dental/shared";
import {
	BarChart3,
	Calculator,
	CheckCircle2,
	DollarSign,
	Download,
	Gamepad2,
	HelpCircle,
	PieChart,
	Printer,
	Sparkles,
	TrendingUp,
	Users,
	Zap,
} from "lucide-react";
import type { ClinicalGuideProps } from "./index";
import { startDoctorTour } from "../workspace/DoctorClinicalTrainingTour";
import { DenteButton } from "../ui/DenteButton";
import { DenteMoney } from "../ui/DenteMoney";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";

export const AnalyticsReportsGuide: React.FC<ClinicalGuideProps> = ({ onLaunchTour }) => {
	const [selectedPeriod, setSelectedPeriod] = useState<"today" | "week" | "month">("today");
	const [doctorRatePercent, setDoctorRatePercent] = useState<number>(30);
	const [isExported, setIsExported] = useState<boolean>(false);

	const handleLaunchTour = () => {
		if (onLaunchTour) {
			onLaunchTour("reception_admin");
		} else {
			startDoctorTour("reception_admin");
		}
	};

	// Calculated mock figures
	const revenue = selectedPeriod === "today" ? 185000 : selectedPeriod === "week" ? 940000 : 3820000;
	const receiptsCount = selectedPeriod === "today" ? 13 : selectedPeriod === "week" ? 68 : 274;
	const avgCheck = Math.round(revenue / receiptsCount);
	const chairUtilization = selectedPeriod === "today" ? 82 : selectedPeriod === "week" ? 78 : 81;

	// Doctor Net Revenue fee calculations
	const doctorGrossRevenue = selectedPeriod === "today" ? 140000 : selectedPeriod === "week" ? 620000 : 2480000;
	const labDeductionZtl = selectedPeriod === "today" ? 18000 : selectedPeriod === "week" ? 84000 : 320000;
	const netCommissionBase = Math.max(0, doctorGrossRevenue - labDeductionZtl);
	const calculatedPayroll = kopecksToRubles(
		calculatePercentDiscountKopecks(rublesToKopecks(netCommissionBase), doctorRatePercent),
	);

	return (
		<div className="space-y-4 text-xs text-[var(--ink)]">
			{/* Header summary banner */}
			<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-start gap-2.5">
				<div className="p-1.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 shrink-0">
					<BarChart3 size={18} />
				</div>
				<div className="flex-1 min-w-0">
					<div className="font-semibold text-sm text-[var(--ink)] flex items-center justify-between gap-2">
						<span>Аналитика, отчёты и зарплаты</span>
						<span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
							Финансовый дашборд
						</span>
					</div>
					<div className="text-[var(--muted)] text-[11px] mt-1 leading-relaxed">
						Управленческий и финансовый учёт клиники в реальном времени: выручка дня, средний чек, загрузка кресел,
						конверсия первичных пациентов и автоматический расчёт сдельной заработной платы врачей.
					</div>
				</div>
			</div>

			{/* Interactive Visual Preview: KPI Dashboard & Doctor Fee Statement Calculator */}
			<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden shadow-2xs space-y-0">
				{/* Mockup Toolbar Header */}
				<div className="p-2.5 bg-[var(--paper-soft)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<TrendingUp size={15} className="text-indigo-600 dark:text-indigo-400" />
						<span className="font-bold text-xs text-[var(--ink)]">
							Интерактивный дашборд руководителя
						</span>
						<span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">
							Кассовые чеки онлайн
						</span>
					</div>

					<div className="flex items-center gap-1.5 flex-wrap">
						<DenteSegmented
							size="sm"
							ariaLabel="Период отчёта"
							value={selectedPeriod}
							onChange={setSelectedPeriod}
							options={[
								{ value: "today", label: "Сегодня" },
								{ value: "week", label: "Неделя" },
								{ value: "month", label: "Месяц" },
							]}
						/>

						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								setIsExported(true);
								setTimeout(() => setIsExported(false), 2000);
							}}
							leftIcon={<Download className="w-3.5 h-3.5" />}
							title="Экспорт проводок в 1С Бухгалтерию"
						>
							{isExported ? "Экспорт готов!" : "1С CommerceML"}
						</DenteButton>
					</div>
				</div>

				{/* 4 Primary KPI Cards */}
				<div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-[var(--paper)]">
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
						<span className="text-[10px] text-[var(--muted)] block font-medium">Выручка клиники</span>
						<div className="text-base font-bold text-emerald-600 dark:text-emerald-400">
							{revenue.toLocaleString("ru-RU")} ₽
						</div>
						<div className="text-[9px] text-[var(--muted)]">{receiptsCount} закрытых чеков</div>
					</div>

					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
						<span className="text-[10px] text-[var(--muted)] block font-medium">Средний чек</span>
						<div className="text-base font-bold text-indigo-600 dark:text-indigo-400">
							{avgCheck.toLocaleString("ru-RU")} ₽
						</div>
						<div className="text-[9px] text-emerald-600 font-semibold">+8% к прошлому периоду</div>
					</div>

					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
						<span className="text-[10px] text-[var(--muted)] block font-medium">Загрузка кресел</span>
						<div className="text-base font-bold text-teal-600 dark:text-teal-400">
							{chairUtilization}%
						</div>
						<div className="text-[9px] text-[var(--muted)]">23.5 ч из 28 ч фонда</div>
					</div>

					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
						<span className="text-[10px] text-[var(--muted)] block font-medium">Доходимость первичных</span>
						<div className="text-base font-bold text-purple-600 dark:text-purple-400">
							94%
						</div>
						<div className="text-[9px] text-[var(--muted)]">16 из 17 пациентов</div>
					</div>
				</div>

				{/* Doctor Fee Statement & Net Revenue Calculator */}
				<div className="p-3 bg-[var(--paper-soft)] border-t border-[var(--line)] space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 font-bold text-xs text-[var(--ink)]">
							<Calculator size={14} className="text-indigo-600 dark:text-indigo-400" />
							<span>Гонорарная ведомость: Расчёт вознаграждения врача с вычетом ЗТЛ</span>
						</div>

						<div className="flex items-center gap-1.5 text-[11px]">
							<span className="text-[var(--muted)]">Ставка врача:</span>
							<DenteSegmented
								size="sm"
								ariaLabel="Ставка врача"
								value={String(doctorRatePercent)}
								onChange={(val) => setDoctorRatePercent(Number(val))}
								options={[
									{ value: "25", label: "25%" },
									{ value: "30", label: "30%" },
									{ value: "35", label: "35%" },
								]}
							/>
						</div>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden">
						<DenteVirtualTable
							ariaLabel="Гонорарная ведомость врача"
							containerHeightPx={120}
							rowHeightPx={48}
							getRowKey={(r) => r.id}
							rows={[
								{
									id: "doc-1",
									name: "Барабаш С.В.",
									specialty: "Врач стоматолог-терапевт",
									grossKop: rublesToKopecks(doctorGrossRevenue),
									labKop: rublesToKopecks(labDeductionZtl),
									netKop: rublesToKopecks(netCommissionBase),
									payoutKop: rublesToKopecks(calculatedPayroll),
								},
							]}
							columns={[
								{
									key: "doctor",
									header: "Сотрудник / Специализация",
									render: (r) => (
										<div>
											<div className="font-semibold text-[var(--ink)]">{r.name}</div>
											<span className="text-[10px] text-[var(--muted)] font-normal">{r.specialty}</span>
										</div>
									),
								},
								{
									key: "gross",
									header: "Грязная выручка",
									align: "right",
									render: (r) => <DenteMoney kopecks={r.grossKop} size="xs" />,
								},
								{
									key: "lab",
									header: "Вычет счетов ЗТЛ",
									align: "right",
									render: (r) => <DenteMoney kopecks={-r.labKop} showSign emphasize="debt" size="xs" />,
								},
								{
									key: "net",
									header: "База начисления",
									align: "right",
									render: (r) => <DenteMoney kopecks={r.netKop} emphasize="muted" size="xs" />,
								},
								{
									key: "payout",
									header: `К выплате (${doctorRatePercent}%)`,
									align: "right",
									render: (r) => <DenteMoney kopecks={r.payoutKop} emphasize="positive" size="xs" className="font-bold" />,
								},
							] satisfies DenteVirtualColumn<{
								id: string;
								name: string;
								specialty: string;
								grossKop: number;
								labKop: number;
								netKop: number;
								payoutKop: number;
							}>[]}
							renderMobileCard={(r) => (
								<div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5 text-xs">
									<div className="flex items-center justify-between gap-2">
										<div>
											<div className="font-semibold text-[var(--ink)]">{r.name}</div>
											<div className="text-[11px] text-[var(--muted)]">{r.specialty}</div>
										</div>
										<DenteMoney kopecks={r.payoutKop} emphasize="positive" size="sm" className="font-bold" />
									</div>
									<div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
										<span>База: <DenteMoney kopecks={r.netKop} size="xs" /></span>
										<span>Ставка {doctorRatePercent}%</span>
									</div>
								</div>
							)}
						/>
					</div>

					<div className="text-[10px] text-[var(--muted)] flex items-center justify-between">
						<span>Автоматическое исключение себестоимости коронок/вкладок зуботехнической лаборатории перед расчётом %</span>
						<span className="font-semibold text-indigo-600 dark:text-indigo-400">Чистая выплата без разногласий</span>
					</div>
				</div>
			</div>

			{/* 1. Зачем нужен этот раздел */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-1.5">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center gap-1.5">
					<Sparkles size={14} className="text-indigo-500" />
					<span>Зачем нужен этот раздел</span>
				</div>
				<p className="text-[var(--muted)] text-[11px] leading-relaxed">
					Раздел даёт руководителю и владельцу полную финансовую прозрачность клиники без задержек бухгалтерии.
					Позволяет за секунды увидеть эффективность каждого кресла, рентабельность направлений и начисленные зарплаты без ручного сведения таблиц.
				</p>
			</div>

			{/* 2. Пошаговая инструкция */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center justify-between">
					<span>Пошаговая инструкция для управляющего и бухгалтера</span>
					<span className="text-[10px] text-[var(--muted)]">Контроль финансов</span>
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								1
							</span>
							<span>Выбор периода отчёта</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Выберите дату смены, текущую неделю или месяц. Все показатели рассчитываются на лету по закрытым кассовым чекам.
						</p>
					</div>

					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								2
							</span>
							<span>Анализ KPI и загрузки кресел</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Оцените ключевые метрики: процент занятости кресел (в норме 70–85%), средний чек терапевта/ортопеда и доходимость первичных.
						</p>
					</div>

					<div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/50 space-y-1.5">
						<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)] text-[11px]">
							<span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-[10px] font-bold shrink-0">
								3
							</span>
							<span>Расчёт зарплаты (Сделка %)</span>
						</div>
						<p className="text-[var(--muted)] text-[11px] leading-relaxed">
							Откройте зарплатную ведомость: программа автоматически умножает выручку на персональный процент врача и вычитает счета лаборатории.
						</p>
					</div>
				</div>
			</div>

			{/* 3. Горячие клавиши */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center justify-between">
					<span>Горячие клавиши (Hotkeys)</span>
					<span className="text-[10px] text-[var(--muted)]">Аналитика</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Открыть раздел аналитики:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-indigo-600 dark:text-indigo-400">
							Ctrl + Alt + A
						</kbd>
					</div>
					<div className="flex items-center justify-between p-2 rounded bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)]">Печать финансовой сводки:</span>
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] rounded border border-[var(--line)] font-mono font-bold text-indigo-600 dark:text-indigo-400">
							Ctrl + P
						</kbd>
					</div>
				</div>
			</div>

			{/* 4. Частые вопросы и ошибки */}
			<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2">
				<div className="font-semibold text-xs text-[var(--ink)] flex items-center gap-1.5">
					<HelpCircle size={14} className="text-amber-500" />
					<span>Частые вопросы и как избежать затыков</span>
				</div>
				<ul className="text-[11px] text-[var(--muted)] space-y-1.5">
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Видят ли врачи чужие зарплаты?</strong>
						<span>Нет! Система изолирует финансовые права: врач на личном рабочем столе видит только свои показатели и начисления.</span>
					</li>
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Как учитываются расходы на зуботехническую лабораторию?</strong>
						<span>Стоимость наряда автоматически списывается из базы начисления зарплаты врача согласно правилам клиники.</span>
					</li>
					<li className="flex items-start gap-1.5">
						<strong className="text-[var(--ink)] shrink-0">• Можно ли выгрузить данные в 1С Бухгалтерию?</strong>
						<span>Да, кнопка «Экспорт в 1С» формирует стандартный файл CommerceML для бесшовной загрузки проводок.</span>
					</li>
				</ul>
			</div>

			{/* 5. Интерактивная кнопка обучения */}
			<div className="p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
				<div className="space-y-0.5">
					<div className="font-semibold text-xs text-indigo-800 dark:text-indigo-200 flex items-center gap-1.5">
						<Gamepad2 size={16} className="text-indigo-600 dark:text-indigo-400" />
						<span>Интерактивный тренажёр: Аналитика и отчёты</span>
					</div>
					<p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
						Изучите структуру дашборда выручки, загрузки кресел и расчёта сдельной оплаты труда.
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={handleLaunchTour}
					leftIcon={<Zap className="w-4 h-4 text-[var(--primary)]" />}
				>
					Запустить обучение
				</DenteButton>
			</div>
		</div>
	);
};
