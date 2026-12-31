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
								? "color-mix(in srgb, var(--palette-teal-300) 14%, transparent)"
								: "color-mix(in srgb, var(--palette-graphite-100) 7%, transparent)",
							borderColor: selected
								? "color-mix(in srgb, var(--palette-teal-300) 42%, transparent)"
								: "color-mix(in srgb, var(--palette-graphite-100) 14%, transparent)",
							borderLeftColor: locked ? "var(--warn-fg)" : "var(--palette-teal-300)",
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
