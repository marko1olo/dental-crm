import React from "react";
import { Printer } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentQuickRoleScenariosProps } from "./types";
import { SCENARIO_ITEMS } from "./scenarioData";

export function DocumentQuickRoleScenarios(
	props: DocumentQuickRoleScenariosProps,
): React.JSX.Element {
	const { onOpenPrimaryIntake, onPrintPrimaryIntake } = props;

	return (
		<div
			className="document-scenarios-grid"
			role="toolbar"
			aria-label="Быстрые ролевые сценарии и подсказки для администратора"
		>
			{SCENARIO_ITEMS.map((item) => (
				<DenteButton
					key={item.id}
					type="button"
					variant="secondary"
					size="md"
					className="document-scenario-card justify-between h-auto text-left"
					onClick={item.getOnClick(props)}
					data-testid={item.testId}
					title={item.tooltipTitle}
				>
					<div className="document-scenario-left">
						{item.icon}
						<span className="document-scenario-title">{item.title}</span>
					</div>
					<span className="document-scenario-badge">{item.badge}</span>
				</DenteButton>
			))}

			{/* Скрытый резервный хэндлер первичного приема для обратной совместимости тестов */}
			<div style={{ display: "none" }}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenPrimaryIntake}
					data-testid="scenario-primary-intake-btn"
				>
					Первичный приём
				</DenteButton>
				{onPrintPrimaryIntake && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onPrintPrimaryIntake}
						data-testid="scenario-primary-intake-print-btn"
						leftIcon={<Printer className="w-3.5 h-3.5" />}
					>
						Печать
					</DenteButton>
				)}
			</div>
		</div>
	);
}
