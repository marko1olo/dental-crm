/**
 * apps/web/src/components/visit/anamnesisTab/SomaticSafetyBanner.tsx
 *
 * Информационно-предупредительный баннер клинической безопасности у кресла (Мандаты 8e, 8y).
 */

import React from "react";
import { AlertCircle, AlertOctagon } from "lucide-react";

export interface SomaticSafetyBannerProps {
	readonly totalCriticalAlerts: boolean;
	readonly selectedRisks: readonly string[];
	readonly selectedAllergies: Record<string, string>;
	readonly selectedAllergyCount: number;
}

export const SomaticSafetyBanner: React.FC<SomaticSafetyBannerProps> = ({
	totalCriticalAlerts,
	selectedRisks,
	selectedAllergies,
	selectedAllergyCount,
}) => {
	if (totalCriticalAlerts) {
		const allergyStr = selectedAllergyCount > 0
			? `Аллергии: ${Object.entries(selectedAllergies).map(([a, r]) => `${a} (${r})`).join(", ")}. `
			: "";
		const risksStr = selectedRisks.length > 0 ? `Соматические риски: ${selectedRisks.join(", ")}. ` : "";

		return (
			<div
				className="flex items-center gap-3 p-3 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] text-xs shadow-xs"
				data-testid="visit-anamnesis-critical-alert"
				role="status"
				title="Записи об аллергиях и соматических особенностях из медицинской карты"
			>
				<AlertOctagon className="w-5 h-5 text-current shrink-0" />
				<div className="flex flex-col gap-0.5 min-w-0">
					<span className="font-semibold text-[var(--bad-fg)]">
						В карте отмечены особенности:
					</span>
					<span className="text-[11.5px] text-[var(--ink-2)]">
						{allergyStr}{risksStr}Учтите при выборе анестетика и плана лечения.
					</span>
				</div>
			</div>
		);
	}

	if (selectedRisks.length > 0 || selectedAllergyCount > 0) {
		const allergySuffix = selectedAllergyCount > 0 ? `; Аллергии: ${Object.keys(selectedAllergies).join(", ")}` : "";
		return (
			<div
				className="flex items-center gap-2.5 p-3 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-xs font-medium"
				data-testid="visit-anamnesis-alert-banner"
			>
				<AlertCircle className="w-4 h-4 text-current shrink-0" />
				<span className="min-w-0">
					Отмечены особенности: {selectedRisks.join(", ")}{allergySuffix}. Учитывайте при выборе анестетика и плана лечения.
				</span>
			</div>
		);
	}

	return null;
};
