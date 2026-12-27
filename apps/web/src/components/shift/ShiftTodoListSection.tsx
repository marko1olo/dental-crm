import React from "react";
import { useTranslation } from "../../i18n";
import type { Patient, RecommendedAction } from "@dental/shared";
import { DenteButton } from "../ui";

export type ShiftTodoPatient = Pick<Patient, "fullName">;

export interface ShiftTodoListSectionProps {
	readonly visibleRecommendedActions?: readonly RecommendedAction[] | undefined;
	readonly recommendedActionPriorityLabels?: Record<string, string> | undefined;
	readonly patientsById: ReadonlyMap<string, ShiftTodoPatient>;
	readonly onRunRecommendedAction: (action: RecommendedAction) => void;
}

/**
 * ShiftTodoListSection — Блок «Что сделать сейчас» с приоритетами и быстрыми переходами.
 * Mandate 8e: нулевой заслон в работе врача, быстрый переход к задаче.
 */
export const ShiftTodoListSection: React.FC<ShiftTodoListSectionProps> = ({
	visibleRecommendedActions,
	recommendedActionPriorityLabels,
	patientsById,
	onRunRecommendedAction,
}) => {
	const { t } = useTranslation("nav");
	const actions = visibleRecommendedActions ?? [];

	// Mandate 8ba / 08P: 0px шума при 0 открытых дел по смене.
	if (actions.length === 0) {
		return null;
	}

	return (
		<section className="shift-todo" aria-label={t("nav.shiftTodoTitle")} data-testid="shift-todo-list-section">
			<div className="shift-todo-head">
				<h2 style={{ color: "var(--ink)" }}>{t("nav.shiftTodoTitle")}</h2>
				<span className="shift-todo-count font-mono tabular-nums">
					{t("nav.shiftTodoCount", { count: actions.length })}
				</span>
			</div>
			<ul className="shift-todo-list">
				{actions.map((action: RecommendedAction) => {
					const patient = action.patientId
						? patientsById.get(action.patientId)
						: null;
					return (
						<li
							key={action.id}
							className={`shift-todo-item priority-${action.priority} min-w-0`}
						>
							<span
								className={`shift-todo-priority priority-${action.priority} shrink-0`}
							>
								{recommendedActionPriorityLabels?.[action.priority] ??
									t("nav.shiftTodoPriorityFallback")}
							</span>
							<div className="shift-todo-text min-w-0">
								<strong className="break-words leading-tight">{action.title}</strong>
								<p className="break-words leading-tight">{action.detail}</p>
								{patient ? (
									<span className="shift-todo-patient break-words">
										{patient.fullName}
									</span>
								) : null}
							</div>
							<DenteButton
								variant="secondary"
								size="sm"
								className="shift-todo-go shrink-0"
								type="button"
								onClick={() => onRunRecommendedAction(action)}
							>
								{action.actionLabel || t("nav.shiftTodoOpenBtn")}
							</DenteButton>
						</li>
					);
				})}
			</ul>
		</section>
	);
};
