import React from "react";
import { UserPlus, Users } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";

export interface FamilyEmptyStateProps {
	readonly isAddingMember: boolean;
	readonly onStartAddMember: () => void;
}

export const FamilyEmptyState: React.FC<FamilyEmptyStateProps> = ({
	isAddingMember,
	onStartAddMember,
}) => {
	return (
		<div className="pc-family-empty-state" data-testid="pc-family-empty-state" style={{ background: "var(--pc-surface, #ffffff)", border: "1px dashed var(--pc-border, #cbd5e1)", borderRadius: "12px", padding: "36px 20px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
			<Users size={36} style={{ color: "var(--pc-text-muted, #94a3b8)", opacity: 0.7 }} />
			<div style={{ maxWidth: "420px" }}>
				<strong style={{ fontSize: "0.9375rem", color: "var(--pc-text-main, #0f172a)", display: "block", marginBottom: "4px" }}>Семейный профиль пока не заполнен</strong>
				<span style={{ fontSize: "0.8125rem", color: "var(--pc-text-muted, #64748b)" }}>Добавьте членов семьи для совместной записи к врачу и единого баланса</span>
			</div>
			{!isAddingMember && (
				<DenteButton
					variant="primary"
					size="md"
					onClick={onStartAddMember}
					data-testid="btn-add-family-member-empty"
					leftIcon={<UserPlus className="w-4 h-4 shrink-0" />}
					className="mt-1"
				>
					Добавить члена семьи
				</DenteButton>
			)}
		</div>
	);
};
