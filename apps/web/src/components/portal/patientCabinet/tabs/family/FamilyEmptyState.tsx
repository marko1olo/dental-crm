import React from "react";
import { UserPlus } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../../../ui";

export interface FamilyEmptyStateProps {
	readonly isAddingMember: boolean;
	readonly onStartAddMember: () => void;
}

export const FamilyEmptyState: React.FC<FamilyEmptyStateProps> = ({
	isAddingMember,
	onStartAddMember,
}) => {
	return (
		<DenteEmptyState
			illustration="patients"
			testId="pc-family-empty-state"
			className="pc-family-empty-state border-dashed"
			title="Семейный профиль пока не заполнен"
			description="Добавьте членов семьи для совместной записи к врачу и единого баланса"
		>
			{!isAddingMember && (
				<div className="pt-1.5">
					<DenteButton
						variant="primary"
						size="md"
						onClick={onStartAddMember}
						data-testid="btn-add-family-member-empty"
						leftIcon={<UserPlus className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					>
						Добавить члена семьи
					</DenteButton>
				</div>
			)}
		</DenteEmptyState>
	);
};
