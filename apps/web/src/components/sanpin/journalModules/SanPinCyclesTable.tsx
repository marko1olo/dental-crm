import React, { useMemo } from "react";
import { ArrowRight, CheckCircle2, Layers, ShieldCheck } from "lucide-react";
import {
	DenteBadge,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { SanPinCycleEntry } from "./sanpinJournalTypes";
import { SanPinMobileCyclesCards } from "./SanPinMobileCyclesCards";
import { SanPinTableEmptyState } from "./SanPinTableEmptyState";

export interface SanPinCyclesTableProps {
	readonly cycles: readonly SanPinCycleEntry[];
	readonly onAutofillShift?: () => void;
	readonly isAutofilling?: boolean;
	readonly onQuickBatchNorm?: (batchSize: number, regime: "134" | "121", cycleName?: string) => void;
	readonly onQuickPsoNorm?: () => void;
}

export const SanPinCyclesTable: React.FC<SanPinCyclesTableProps> = ({
	cycles,
	onAutofillShift,
	isAutofilling = false,
	onQuickBatchNorm,
	onQuickPsoNorm,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<SanPinCycleEntry>[]>(
		() => [
			{
				key: "date",
				header: "Дата / Цикл",
				widthClass: "w-[115px]",
				render: (cyc) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{cyc.date}</div>
						<div className="text-xs text-[var(--ink-muted)] tabular-nums">
							{cyc.time} • Цикл №{cyc.cycleNumber}
						</div>
					</div>
				),
			},
			{
				key: "autoclave",
				header: "Автоклав",
				widthClass: "w-[140px]",
				render: (cyc) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{cyc.autoclaveCode}</div>
						<div className="text-xs text-[var(--ink-muted)]">{cyc.autoclaveModel}</div>
					</div>
				),
			},
			{
				key: "batch",
				header: "Партия / Очистка",
				widthClass: "w-[150px]",
				render: (cyc) => {
					const batchCount = cyc.batchSize || cyc.kraftPouchesCount || 25;
					return (
						<div className="flex flex-col gap-1 items-start">
							<DenteBadge tone="accent" icon={<Layers strokeWidth={1.75} />}>
								{batchCount} наборов
							</DenteBadge>
							<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ok-fg)]">
								<ShieldCheck className="w-3 h-3 shrink-0" strokeWidth={1.75} />
								Очистка: норма
							</span>
						</div>
					);
				},
			},
			{
				key: "params",
				header: "Параметры цикла",
				widthClass: "w-[175px]",
				render: (cyc) => (
					<div>
						<div className="font-semibold text-[var(--ink)] tabular-nums">
							{cyc.temperatureC}°C • {cyc.pressureBar} бар
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{cyc.durationMin} мин • {cyc.regimeName}
						</div>
					</div>
				),
			},
			{
				key: "indicator",
				header: "Химический индикатор",
				widthClass: "w-[180px]",
				render: (cyc) => (
					<div>
						<div className="flex items-center gap-1.5">
							<span
								className="w-3.5 h-3.5 rounded-sm border border-black/15"
								style={{ background: cyc.colorBeforeHex }}
								title={`До цикла: ${cyc.colorBefore}`}
							/>
							<ArrowRight className="w-3 h-3 text-[var(--ink-muted)] shrink-0" strokeWidth={1.75} />
							<span
								className="w-3.5 h-3.5 rounded-sm border border-black/15"
								style={{ background: cyc.colorAfterHex }}
								title={`После цикла: ${cyc.colorAfter}`}
							/>
							<span className="text-xs font-semibold text-[var(--ink)]">
								{cyc.indicatorClass} класс
							</span>
						</div>
						<div className="text-[11px] text-[var(--ok-fg)] font-medium">
							Норма (100% сработка)
						</div>
					</div>
				),
			},
			{
				key: "pouches",
				header: "Крафт-пакеты / Наборы",
				render: (cyc) => (
					<div>
						<div className="text-[var(--ink)] font-medium leading-snug">{cyc.itemsSummary}</div>
						{cyc.pouchCodes.length > 0 ? (
							<div className="text-[11px] text-[var(--ink-muted)]">
								Код: {cyc.pouchCodes.join(", ")}
							</div>
						) : null}
					</div>
				),
			},
			{
				key: "operator",
				header: "Ответственный",
				widthClass: "w-[130px]",
				render: (cyc) => <span className="font-medium text-[var(--ink)]">{cyc.operatorName}</span>,
			},
			{
				key: "status",
				header: "Статус",
				align: "center",
				widthClass: "w-[110px]",
				render: (cyc) => {
					const isPassed = cyc.status === "passed";
					return (
						<DenteBadge
							tone={isPassed ? "success" : "danger"}
							icon={<CheckCircle2 strokeWidth={1.75} />}
						>
							{isPassed ? "Стерильно" : "Брак"}
						</DenteBadge>
					);
				},
			},
		],
		[],
	);

	return (
		<div className="sanpin-cycles-container flex flex-col gap-3 max-w-full overflow-x-clip">
			<div className="hidden md:block">
				<DenteVirtualTable
					rows={cycles}
					columns={columns}
					getRowKey={(cyc) => cyc.id}
					rowHeightPx={64}
					containerHeightPx={460}
					ariaLabel="Журнал циклов стерилизации"
					emptyState={
						<SanPinTableEmptyState
							onAutofillShift={onAutofillShift}
							isAutofilling={isAutofilling}
							onQuickBatchNorm={onQuickBatchNorm}
						/>
					}
				/>
			</div>

			<div className="md:hidden">
				<SanPinMobileCyclesCards
					cycles={cycles}
					onAutofillShift={onAutofillShift}
					isAutofilling={isAutofilling}
					onQuickBatchNorm={onQuickBatchNorm}
					onQuickPsoNorm={onQuickPsoNorm}
				/>
			</div>
		</div>
	);
};

export default SanPinCyclesTable;
