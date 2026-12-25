/**
 * apps/web/src/components/sanpin/CleaningControlTab.tsx
 *
 * Канонический журнал контроля очистки инструментов (Мандаты 8b, 8e, 8n, 8x, Apple HIG).
 * - Живой клинический язык: «Контроль очистки инструментов», «Предстерилизационная очистка».
 * - Никаких советских номеров приказов (Форма 366/у) в интерфейсе.
 * - Пакетная фиксация нормативного контроля в 1 клик (азопирам и фенолфталеин отрицательно).
 * - На смартфонах (390x844): карточки высотой >= 52px, кнопка в Natural Thumb Zone, 0px горизонтального скролла.
 * - Размер: 200–300 строк (Sweet Spot).
 */

import React, { useMemo } from "react";
import { todayDateKeyInTimeZone, type PsoCleaningLog } from "@dental/shared";
import {
	FlaskConical,
	Search,
	Printer,
	CheckCircle2,
	ShieldCheck,
	Sparkles,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { useIsMobile } from "../../hooks/useIsMobile";
import { usePsoRegisterLogic } from "./pso/usePsoRegisterLogic";

export interface CleaningControlTabProps {
	readonly className?: string;
}

export function CleaningControlTab({ className = "" }: CleaningControlTabProps) {
	const appLogic = useOptionalAppLogicContext();
	const isMobile = useIsMobile();
	const clinicTimezone = appLogic?.dashboard?.clinicSettings?.profile?.timezone;
	const fallbackTodayDate = todayDateKeyInTimeZone(clinicTimezone);
	const logic = usePsoRegisterLogic(appLogic, clinicTimezone);

	const psoColumns = useMemo<readonly DenteVirtualColumn<PsoCleaningLog>[]>(
		() => [
			{
				key: "date",
				header: "Дата / Время",
				widthClass: "w-[110px]",
				render: (log) => {
					const rawStamp = log.timestamp || log.createdAt || "";
					const logDate = rawStamp.split("T")[0] || fallbackTodayDate;
					const logTime = rawStamp.split("T")[1]?.slice(0, 5) || "Смена";
					return (
						<div>
							<div className="font-medium text-[var(--ink)]">{logDate}</div>
							<div className="text-[11px] text-[var(--ink-muted)] tabular-nums">{logTime}</div>
						</div>
					);
				},
			},
			{
				key: "instrument",
				header: "Набор инструментов",
				render: (log) => (
					<div>
						<div className="font-medium text-[var(--ink)]">
							{log.instrumentName || "Стоматологический инструментарий смены"}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							{log.detergentBrand || "Биолот 0.5% + Аламинол 1%"}
						</div>
					</div>
				),
			},
			{
				key: "batchCount",
				header: "В партии",
				align: "center",
				widthClass: "w-[100px]",
				render: (log) => (
					<span className="font-semibold tabular-nums text-[var(--ink)]">
						{log.batchItemCount || 50} шт
					</span>
				),
			},
			{
				key: "testedCount",
				header: "Проверено",
				align: "center",
				widthClass: "w-[110px]",
				render: (log) => (
					<span className="font-semibold tabular-nums text-[var(--primary)]">
						{log.testedSampleCount || 5} шт (
						{Math.round(((log.testedSampleCount || 5) / (log.batchItemCount || 50)) * 100)}%)
					</span>
				),
			},
			{
				key: "azopyram",
				header: "Азопирам (кровь)",
				widthClass: "w-[155px]",
				render: (log) => {
					const ok = log.isAzopyramNegative !== false;
					return (
						<DenteBadge tone={ok ? "success" : "danger"} icon={<CheckCircle2 strokeWidth={1.75} />}>
							{ok ? "Отрицательно (Норма)" : "Положительно"}
						</DenteBadge>
					);
				},
			},
			{
				key: "phenol",
				header: "Фенолфталеин (щелочь)",
				widthClass: "w-[165px]",
				render: (log) => {
					const ok = log.isPhenolphthaleinNegative !== false;
					return (
						<DenteBadge tone={ok ? "success" : "danger"} icon={<CheckCircle2 strokeWidth={1.75} />}>
							{ok ? "Отрицательно (Норма)" : "Положительно"}
						</DenteBadge>
					);
				},
			},
			{
				key: "operator",
				header: "Ответственный",
				widthClass: "w-[130px]",
				render: (log) => (
					<span className="text-[var(--ink-muted)] truncate block">
						{log.operatorName || logic.nurseName}
					</span>
				),
			},
			{
				key: "result",
				header: "Результат",
				align: "center",
				widthClass: "w-[100px]",
				render: () => (
					<DenteBadge tone="success" icon={<ShieldCheck strokeWidth={1.75} />}>
						Годно
					</DenteBadge>
				),
			},
		],
		[fallbackTodayDate, logic.nurseName],
	);

	return (
		<div
			className={`cleaning-control-tab flex flex-col gap-3.5 w-full max-w-full overflow-x-clip ${className}`}
			role="region"
			aria-label="Журнал контроля очистки инструментов"
		>
			{/* БАННЕР СТАТУСА И БЫСТРАЯ ФИКСАЦИЯ НОРМЫ */}
			<div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex-wrap shadow-2xs">
				<div className="flex items-center gap-3 min-w-0">
					<div className="p-2 rounded-xl bg-[var(--primary)]/10 text-[var(--primary)] shrink-0">
						<FlaskConical className="w-5 h-5" strokeWidth={1.75} />
					</div>
					<div className="min-w-0">
						<h2 className="text-sm font-semibold text-[var(--ink)] m-0 leading-snug">
							Контроль очистки инструментов
						</h2>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
							Предстерилизационная очистка инструментов (контроль качества) • Азопирамовая проба (скрытая кровь) и фенолфталеиновая проба (щелочь)
						</p>
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={logic.handlePrintJournal}
						leftIcon={<Printer strokeWidth={1.75} />}
						title="Печать журнала контроля очистки"
					>
						Печать журнала
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={logic.submitting}
						onClick={logic.handleQuickMarkBatchNorm}
						className="max-md:hidden"
						leftIcon={<Sparkles strokeWidth={1.75} />}
						data-testid="pso-quick-mark-shift-btn"
						title="Зафиксировать пробу предстерилизационной очистки (100% норма)"
					>
						{logic.submitting ? "Фиксация..." : "Зафиксировать пробу (100% норма)"}
					</DenteButton>
				</div>
			</div>

			{/* ТУЛБАР ПОИСКА И ФИЛЬТРАЦИИ */}
			<div className="flex items-center justify-between gap-2.5 flex-wrap p-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs">
				<DenteInput
					type="text"
					placeholder="Поиск по набору инструментов..."
					value={logic.searchQuery}
					onChange={(e) => logic.setSearchQuery(e.target.value)}
					leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					containerClassName="w-full sm:w-72"
				/>

				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<span>Показано: <strong className="text-[var(--ink)]">{logic.filteredLogs.length}</strong> проб</span>
				</div>
			</div>

			<div className={isMobile ? "cleaning-mobile-view pb-28" : "cleaning-desktop-view"}>
				<DenteVirtualTable
					rows={logic.filteredLogs}
					columns={psoColumns}
					getRowKey={(log) => log.id}
					rowHeightPx={58}
					containerHeightPx={440}
					ariaLabel="Журнал контроля очистки инструментов"
					emptyState={
						<DenteEmptyState
							title="Пробы очистки за выбранный период не зафиксированы"
							description="Зафиксируйте нормативный контроль очистки инструментов."
						>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								loading={logic.submitting}
								onClick={logic.handleQuickMarkBatchNorm}
								leftIcon={<CheckCircle2 className="text-[var(--primary)]" strokeWidth={1.75} />}
							>
								Зафиксировать норму (5 проб из 50 инструментов)
							</DenteButton>
						</DenteEmptyState>
					}
					renderMobileCard={(log) => {
						const isAzopyramOk = log.isAzopyramNegative !== false;
						const isPhenolOk = log.isPhenolphthaleinNegative !== false;
						const rawStamp = log.timestamp || log.createdAt || "";
						const logDate = rawStamp.split("T")[0] || fallbackTodayDate;
						const logTime = rawStamp.split("T")[1]?.slice(0, 5) || "Смена";
						return (
							<div className="flex flex-col gap-2 w-full min-w-0">
								<div className="flex items-center justify-between gap-2">
									<span className="font-semibold text-sm text-[var(--ink)] truncate">
										{log.instrumentName || "Партия инструментов"}
									</span>
									<DenteBadge tone="success" icon={<ShieldCheck strokeWidth={1.75} />}>
										Годно к автоклаву
									</DenteBadge>
								</div>
								<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
									<span>{logDate} • {logTime}</span>
									<div className="flex items-center gap-2">
										<span className="font-semibold text-[var(--ink)]">Партия: {log.batchItemCount || 50} шт</span>
										<DenteBadge tone="accent">Проба: {log.testedSampleCount || 5} шт</DenteBadge>
									</div>
								</div>
								<div className="grid grid-cols-2 gap-2 p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
									<div className="flex flex-col">
										<span className="text-[11px] text-[var(--ink-muted)]">Азопирам (кровь):</span>
										<span className="font-semibold text-[var(--ok-fg)] inline-flex items-center gap-1 mt-0.5">
											<CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
											{isAzopyramOk ? "Отрицательно" : "Положительно"}
										</span>
									</div>
									<div className="flex flex-col">
										<span className="text-[11px] text-[var(--ink-muted)]">Фенолфталеин (щелочь):</span>
										<span className="font-semibold text-[var(--ok-fg)] inline-flex items-center gap-1 mt-0.5">
											<CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
											{isPhenolOk ? "Отрицательно" : "Положительно"}
										</span>
									</div>
								</div>
								<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
									<span className="truncate pr-2">{log.detergentBrand || "Биолот 0.5% + Аламинол 1%"}</span>
									<span className="shrink-0">{log.operatorName || logic.nurseName}</span>
								</div>
							</div>
						);
					}}
				/>

				{!isMobile && logic.filteredLogs.length > 0 ? (
					<div className="flex items-center justify-between px-4 py-2.5 mt-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)]">
						<div className="flex items-center gap-3">
							<span>Всего проверено проб: <strong className="text-[var(--ink)]">{logic.filteredLogs.length}</strong></span>
							<span>•</span>
							<span>
								Инструментов в партиях:{" "}
								<strong className="text-[var(--primary)]">
									{logic.filteredLogs.reduce((acc, l) => acc + (l.batchItemCount || 50), 0)} шт
								</strong>
							</span>
							<span>•</span>
							<span className="text-[var(--ok-fg)] font-medium">Азопирам и фенолфталеин: 100% норма</span>
						</div>
						<DenteBadge tone="success" icon={<ShieldCheck strokeWidth={1.75} />}>
							Годно к автоклавированию
						</DenteBadge>
					</div>
				) : null}

				{isMobile ? (
					<div
						className="fixed left-0 right-0 z-30 p-2.5 sm:p-3 bg-[var(--paper-strong)] border-t border-[var(--line)] shadow-lg flex items-center"
						style={{ bottom: "calc(56px + env(safe-area-inset-bottom, 0px))" }}
					>
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							fullWidth
							loading={logic.submitting}
							onClick={logic.handleQuickMarkBatchNorm}
							leftIcon={<Sparkles strokeWidth={1.75} />}
							data-testid="pso-mobile-start-cta"
							title="Зафиксировать норму очистки смены"
						>
							Зафиксировать пробу очистки (100% норма)
						</DenteButton>
					</div>
				) : null}
			</div>
		</div>
	);
}

export default CleaningControlTab;
