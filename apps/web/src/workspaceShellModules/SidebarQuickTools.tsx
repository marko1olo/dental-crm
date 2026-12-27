import { ClipboardCheck, PhoneCall } from "lucide-react";
import React from "react";
import { DenteButton } from "../components/ui/DenteButton";
import { emitClinicEvent } from "../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import { useTranslation } from "../i18n";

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
	const { t } = useTranslation("nav");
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
				title={`${t("nav.quickTasks")}: ${t("nav.quickTasksHint")}`}
				aria-label={`${t("nav.quickTasks")}: ${t("nav.quickTasksHint")}`}
			>
				<span className={navSlotClass}>
					<ClipboardCheck aria-hidden="true" />
					<span className="nav-copy min-w-0 overflow-hidden flex-1">
						<span className="nav-label truncate min-w-0 block">{t("nav.quickTasks")}</span>
						<small className="nav-hint truncate min-w-0 block">{t("nav.quickTasksHint")}</small>
					</span>
					{!collapsed && tasksCount > 0 && (
						<span
							className="sidebar-quick-tool-badge shrink-0 ms-auto"
							data-testid="sidebar-tasks-count-badge"
							title={t("nav.quickTasksTitle", { count: tasksCount })}
						>
							{tasksCount}
						</span>
					)}
					<span className={navCaptionClass}>{t("nav.quickTasksShort")}</span>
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
				title={`${t("nav.quickRecalls")}: ${t("nav.quickRecallsHint")}`}
				aria-label={`${t("nav.quickRecalls")}: ${t("nav.quickRecallsHint")}`}
			>
				<span className={navSlotClass}>
					<PhoneCall aria-hidden="true" />
					<span className="nav-copy min-w-0 overflow-hidden flex-1">
						<span className="nav-label truncate min-w-0 block">{t("nav.quickRecalls")}</span>
						<small className="nav-hint truncate min-w-0 block">{t("nav.quickRecallsHint")}</small>
					</span>
					{!collapsed && recallsCount > 0 && (
						<span
							className="sidebar-quick-tool-badge shrink-0 ms-auto"
							data-testid="sidebar-recalls-count-badge"
							title={t("nav.quickRecallsTitle", { count: recallsCount })}
						>
							{recallsCount}
						</span>
					)}
					<span className={navCaptionClass}>{t("nav.quickRecallsShort")}</span>
				</span>
			</DenteButton>
		</div>
	);
}
