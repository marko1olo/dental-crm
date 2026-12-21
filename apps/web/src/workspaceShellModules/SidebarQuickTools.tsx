import { ClipboardCheck, PhoneCall } from "lucide-react";
import React from "react";
import { DenteButton } from "../components/ui/DenteButton";
import { emitClinicEvent } from "../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";

export interface SidebarQuickToolsProps {
	readonly collapsed?: boolean;
	readonly tasksCount?: number;
	readonly recallsCount?: number;
}

export function SidebarQuickTools({
	collapsed = false,
	tasksCount = 0,
	recallsCount = 0,
}: SidebarQuickToolsProps) {
	const handleOpenTasks = () => {
		useModalOrchestratorStore.getState().open({ kind: "clinical_tasks" });
	};

	const handleOpenRecalls = () => {
		emitClinicEvent("patient:open-recalls-hub");
	};

	const navSlotClass = collapsed
		? "flex w-full min-w-0 flex-col items-center gap-[0.1875rem] text-center"
		: "flex w-full min-w-0 items-center gap-[0.5rem]";
	const navCaptionClass = collapsed
		? "block max-w-full text-[0.625rem] font-semibold leading-[1.15] truncate"
		: "hidden";

	return (
		<div
			className="sidebar-quick-tools max-w-full shrink-0 flex flex-col gap-[2px] pt-1.5 pb-1 border-t border-[var(--line-subtle,var(--line))]"
			data-testid="sidebar-quick-tools-container"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				fullWidth
				data-testid="sidebar-quick-tasks-btn"
				onClick={handleOpenTasks}
				className="nav-item sidebar-quick-tool-btn justify-start h-auto"
				title="Клинические задачи: Передача этапов"
				aria-label="Клинические задачи: Передача этапов"
			>
				<span className={navSlotClass}>
					<ClipboardCheck aria-hidden="true" />
					<span className="nav-copy min-w-0 overflow-hidden flex-1">
						<span className="nav-label truncate min-w-0 block">Клинические задачи</span>
						<small className="nav-hint truncate min-w-0 block">Передача этапов</small>
					</span>
					{!collapsed && tasksCount > 0 && (
						<span
							className="sidebar-quick-tool-badge shrink-0 ml-auto"
							data-testid="sidebar-tasks-count-badge"
							title={`Клинические задачи: ${tasksCount}`}
						>
							{tasksCount}
						</span>
					)}
					<span className={navCaptionClass}>Задачи</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				fullWidth
				data-testid="sidebar-quick-recalls-btn"
				onClick={handleOpenRecalls}
				className="nav-item sidebar-quick-tool-btn justify-start h-auto"
				title="Профосмотры: Повторные вызовы"
				aria-label="Профосмотры: Повторные вызовы"
			>
				<span className={navSlotClass}>
					<PhoneCall aria-hidden="true" />
					<span className="nav-copy min-w-0 overflow-hidden flex-1">
						<span className="nav-label truncate min-w-0 block">Профосмотры</span>
						<small className="nav-hint truncate min-w-0 block">Повторные вызовы</small>
					</span>
					{!collapsed && recallsCount > 0 && (
						<span
							className="sidebar-quick-tool-badge shrink-0 ml-auto"
							data-testid="sidebar-recalls-count-badge"
							title={`Профосмотры: ${recallsCount}`}
						>
							{recallsCount}
						</span>
					)}
					<span className={navCaptionClass}>Осмотры</span>
				</span>
			</DenteButton>
		</div>
	);
}
