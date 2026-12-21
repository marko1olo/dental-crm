/**
 * DENTE Dental CRM — Leads Kanban Header Toolbar
 * Mandate 8s (Modular Architecture & Anti-Bloat), Mandate 8b (<= 120 lines)
 */

import { Filter, Plus, Search, X } from "lucide-react";
import React from "react";
import { LeadsKanbanMoreMenu } from "./LeadsKanbanMoreMenu";
import { LeadsKanbanToolbarLeft } from "./LeadsKanbanToolbarLeft";
import type { LeadsKanbanHeaderToolbarProps } from "./types";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSelect } from "../../ui/DenteSelect";

export const LeadsKanbanHeaderToolbar: React.FC<
	LeadsKanbanHeaderToolbarProps
> = ({
	searchQuery,
	setSearchQuery,
	sourceFilter,
	setSourceFilter,
	uniqueSources,
	viewMode,
	setViewMode,
	secondaryLeadsCount = 0,
	totalLeadsCount,
	onNewLead,
	onOpenAnalytics,
	onOpenLeakDetector,
}) => {
	return (
		<div className="leads-desktop-toolbar mb-4">
			<LeadsKanbanToolbarLeft
				totalLeadsCount={totalLeadsCount}
				viewMode={viewMode}
				setViewMode={setViewMode}
				secondaryLeadsCount={secondaryLeadsCount}
			/>

			<div className="leads-toolbar-right flex items-center gap-2">
				<DenteInput
					type="text"
					placeholder="Имя или телефон..."
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					containerClassName="w-64"
					leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
					rightSlot={
						searchQuery ? (
							<DenteButton
								variant="ghost"
								size="sm"
								className="w-6 h-6 min-h-0 min-w-0 px-0"
								onClick={() => setSearchQuery("")}
								aria-label="Очистить поиск"
								leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
							/>
						) : undefined
					}
					aria-label="Поиск по имени или телефону"
				/>

				<div className="relative inline-flex items-center shrink-0">
					<Filter
						size={13}
						className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--ink-muted)] z-10"
					/>
					<DenteSelect
						value={sourceFilter}
						onChange={setSourceFilter}
						className="min-w-[136px] pl-8"
						ariaLabel="Фильтр по каналу обращения"
						options={[
							{ value: "", label: "Все каналы" },
							...uniqueSources.map((s) => ({ value: s, label: s })),
						]}
					/>
				</div>

				<DenteButton
					variant="primary"
					size="md"
					className="h-9 min-h-[36px] rounded-xl"
					onClick={onNewLead}
					leftIcon={<Plus className="w-4 h-4" />}
					data-testid="btn-new-lead"
					aria-label="Создать заявку"
					title="Быстрое создание заявки за 10 секунд"
				>
					Новое обращение
				</DenteButton>

				<LeadsKanbanMoreMenu
					onOpenAnalytics={onOpenAnalytics}
					onOpenLeakDetector={onOpenLeakDetector}
				/>
			</div>
		</div>
	);
};
