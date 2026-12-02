import * as React from "react";
import { createPortal } from "react-dom";
import { Plus, ShieldAlert } from "lucide-react";
import { DenteButton } from "../../../components/ui/DenteButton";
import { useAppStore } from "../../../store/appStore";
import {
	type PipelineResponse,
	type PipelineStage,
	formatRub,
	STAGE_CONFIG,
} from "./types";

export interface TreatmentPipelineMobileFloatingBarProps {
	data: PipelineResponse | null;
	activeMobileStage: PipelineStage;
	dropoutRiskCount: number;
	isRunningDropout: boolean;
	isLoading: boolean;
	isHidden?: boolean | undefined;
	onRunDropoutPrevention: () => void;
	onRefresh?: (() => void) | undefined;
	onCreateNewPlan?: (() => void) | undefined;
}

export const TreatmentPipelineMobileFloatingBar: React.FC<TreatmentPipelineMobileFloatingBarProps> = ({
	data,
	activeMobileStage,
	dropoutRiskCount,
	isRunningDropout,
	isHidden = false,
	onRunDropoutPrevention,
	onCreateNewPlan,
}) => {
	if (!data || isHidden || typeof document === "undefined" || !document.body) {
		return null;
	}

	const stageConfig = STAGE_CONFIG[activeMobileStage];
	const stageCards = data.pipeline[activeMobileStage] || [];
	const stageTotalRub = stageCards.reduce((acc, c) => acc + (Math.round(c.netTotalRub) || 0), 0);

	const handleNewPlan = () => {
		if (onCreateNewPlan) {
			onCreateNewPlan();
		} else {
			useAppStore.getState().setCurrentView("patients");
		}
	};

	return createPortal(
		<div
			className="md:hidden fixed left-0 right-0 z-40 px-3.5 py-2 backdrop-blur-xl shadow-lg flex items-center justify-between gap-3"
			style={{
				bottom: "calc(56px + env(safe-area-inset-bottom, 0px))",
				backgroundColor: "var(--paper)",
				borderTop: "1px solid var(--line)",
			}}
			data-testid="pipeline-mobile-floating-thumb-bar"
		>
			<div className="flex flex-col min-w-0 flex-1">
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] font-medium truncate">
					<span
						className="w-2 h-2 rounded-full shrink-0"
						style={{ backgroundColor: stageConfig?.accentColor || "var(--primary)" }}
					/>
					<span className="truncate font-bold text-[var(--ink)]">
						{stageConfig?.title || "Воронка"}
					</span>
					<span className="text-xs text-[var(--ink-muted)] font-mono shrink-0 tabular-nums">
						({stageCards.length} пл.)
					</span>
				</div>
				<div
					className="text-sm font-extrabold font-mono whitespace-nowrap tabular-nums text-[var(--primary)]"
				>
					{formatRub(stageTotalRub)}
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				{dropoutRiskCount > 0 && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							if (!isRunningDropout) onRunDropoutPrevention();
						}}
						className="border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
						title="Контроль отвала"
						aria-label={`Контроль отвала (${dropoutRiskCount})`}
						leftIcon={<ShieldAlert className="w-4 h-4 shrink-0" />}
					>
						{dropoutRiskCount}
					</DenteButton>
				)}

				<DenteButton
					variant="primary"
					size="md"
					onClick={handleNewPlan}
					data-testid="pipeline-new-plan-btn"
					title="Перейти к пациентам для составления нового плана"
					leftIcon={<Plus className="w-4 h-4 shrink-0" />}
				>
					Новый план
				</DenteButton>
			</div>
		</div>,
		document.body,
	);
};
