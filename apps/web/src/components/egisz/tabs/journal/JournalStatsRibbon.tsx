/**
 * JournalStatsRibbon.tsx — Stats counters ribbon and status filter buttons
 */

import React from "react";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../../egiszJournalData";
import { DenteButton, DenteSelect } from "../../../ui";

export interface JournalStatsRibbonProps {
	readonly records: readonly RemdDocumentRecord[];
	readonly journalFilter: RemdDocumentStatus | "all";
	readonly onJournalFilterChange: (status: RemdDocumentStatus | "all") => void;
}

const FILTER_ITEMS = [
	{ id: "all", label: "Все" },
	{ id: "registered", label: "Зарегистрировано" },
	{ id: "accepted_by_egisz", label: "Принято в Минздраве" },
	{ id: "signed", label: "Подписан" },
	{ id: "sent", label: "Отправлен" },
	{ id: "rejected_by_egisz", label: "Отклонено" },
	{ id: "error", label: "Ошибка проверки" },
	{ id: "draft", label: "Черновик" },
] as const;

export const JournalStatsRibbon: React.FC<JournalStatsRibbonProps> = ({
	records,
	journalFilter,
	onJournalFilterChange,
}) => {
	const registeredCount = records.filter((r) => r.status === "registered" || r.status === "accepted_by_egisz").length;
	const errorCount = records.filter((r) => r.status === "error" || r.status === "rejected_by_egisz").length;
	const draftCount = records.filter((r) => r.status === "draft").length;

	return (
		<>
			<div className="grid grid-cols-3 gap-1.5 md:gap-3">
				<div className="p-2 md:p-3.5 rounded-xl bg-[var(--success-soft)] border border-[var(--ok-fg)]/20 min-w-0">
					<div className="text-[11px] md:text-xs font-medium text-[var(--ok-fg)] truncate">
						<span className="hidden sm:inline">Зарегистрировано в РЭМД</span>
						<span className="sm:hidden">В РЭМД</span>
					</div>
					<div className="text-base md:text-2xl font-bold font-mono tabular-nums text-[var(--ok-fg)] mt-0.5 md:mt-1">
						{registeredCount}
					</div>
				</div>
				<div className="p-2 md:p-3.5 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-fg)]/20 min-w-0">
					<div className="text-[11px] md:text-xs font-medium text-[var(--bad-fg)] truncate">
						<span className="hidden sm:inline">Ошибки проверки</span>
						<span className="sm:hidden">Ошибки</span>
					</div>
					<div className="text-base md:text-2xl font-bold font-mono tabular-nums text-[var(--bad-fg)] mt-0.5 md:mt-1">
						{errorCount}
					</div>
				</div>
				<div className="p-2 md:p-3.5 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/20 min-w-0">
					<div className="text-[11px] md:text-xs font-medium text-[var(--warn-fg)] truncate">
						Черновики
					</div>
					<div className="text-base md:text-2xl font-bold font-mono tabular-nums text-[var(--warn-fg)] mt-0.5 md:mt-1">
						{draftCount}
					</div>
				</div>
			</div>

			<div className="sm:hidden">
				<DenteSelect
					ariaLabel="Фильтр статуса"
					value={journalFilter}
					onChange={(val) => {
						const matched = FILTER_ITEMS.find((item) => item.id === val);
						if (matched) onJournalFilterChange(matched.id);
					}}
					options={FILTER_ITEMS.map(({ id, label }) => ({
						value: id,
						label: id === "all" ? "Статус: Все" : label,
					}))}
				/>
			</div>

			<div className="hidden sm:flex flex-wrap items-center gap-1.5">
				<span className="text-xs font-medium text-[var(--ink-muted)] mr-1">
					Фильтр статуса:
				</span>
				{FILTER_ITEMS.map(({ id, label }) => {
					const active = journalFilter === id;
					return (
						<DenteButton
							key={id}
							variant={active ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onJournalFilterChange(id)}
							className={active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : ""}
						>
							{label}
						</DenteButton>
					);
				})}
			</div>
		</>
	);
};
