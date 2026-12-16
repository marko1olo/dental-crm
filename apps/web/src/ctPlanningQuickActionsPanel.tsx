import {
	type CtPlanningQuickAction,
	ctPlanningQuickActions,
} from "./ctPlanningCatalog";
import { DenteButton } from "./components/ui";

export type CtPlanningQuickActionsPanelProps = {
	canPlan: boolean;
	activeQuickActionId: string | null;
	onActivateTool?: ((action: CtPlanningQuickAction) => void) | undefined;
};

export function CtPlanningQuickActionsPanel({
	canPlan,
	activeQuickActionId,
	onActivateTool,
}: CtPlanningQuickActionsPanelProps) {
	return (
		<section
			className="ct-planning-quick-actions"
			data-testid="ct-planning-quick-actions"
			aria-label="Быстрые сценарии КТ-планирования"
		>
			{ctPlanningQuickActions.map((action) => {
				const locked = action.requiresVolume && !canPlan;
				const selected = activeQuickActionId === action.id;
				return (
					<DenteButton
						className={`ct-planning-quick-action ${selected ? "selected" : ""} ${locked ? "locked" : "ready"}`}
						key={action.id}
						type="button"
						variant="ghost"
						size="sm"
						multiline
						style={{
							background: selected
								? "rgba(119, 215, 199, 0.14)"
								: "rgba(234, 255, 250, 0.07)",
							borderColor: selected
								? "rgba(119, 215, 199, 0.42)"
								: "rgba(215, 255, 246, 0.14)",
							borderLeftColor: locked ? "#f0b44b" : "#77d7c7",
							borderLeftWidth: "3px",
						}}
						disabled={locked || !onActivateTool}
						onClick={() => onActivateTool?.(action)}
						aria-pressed={selected}
						title={
							locked ? "Сначала выберите готовую КЛКТ/КТ-серию" : action.detail
						}
					>
						<span className="block">{action.title}</span>
						<strong className="block" style={{ marginTop: "4px", textTransform: "none" }}>
							{action.toolLabel}
						</strong>
						<small className="block" style={{ marginTop: "4px", textTransform: "none" }}>
							{locked
								? "нужна КТ-серия"
								: `${action.viewLabel} · ${action.slabMm} мм`}
						</small>
					</DenteButton>
				);
			})}
		</section>
	);
}
