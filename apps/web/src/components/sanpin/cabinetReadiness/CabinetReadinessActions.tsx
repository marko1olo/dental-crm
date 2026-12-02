/**
 * @file CabinetReadinessActions.tsx
 * @description Layer 4: Verdict banner, operator sign-off and submit CTA for Cabinet Readiness.
 */

import { Award, Check } from "lucide-react";
import React from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";
import { CabinetReadinessSignInputs } from "./CabinetReadinessSignInputs";
import { CabinetReadinessVerdictCard } from "./CabinetReadinessVerdictCard";
import type { CabinetReadinessActionsProps } from "./types";

export function CabinetReadinessActions({
	isFullyReady,
	statusMessageRu,
	missingItems,
	nurseName,
	setNurseName,
	notes,
	setNotes,
	onSaveChecklist,
	onStartAppointmentPaperLogNorm,
	onQuickFillAllReady,
}: CabinetReadinessActionsProps) {
	return (
		<div className="cabinet-readiness-actions-wrap mt-3">
			<DenteCard padding="md" className="flex flex-col justify-between">
				<div>
					<h3 className="text-sm font-semibold flex items-center gap-2 mb-3 text-[var(--primary)]">
						<Award size={18} /> Шаг 3: Статус готовности и фиксация
					</h3>

					<CabinetReadinessVerdictCard
						isFullyReady={isFullyReady}
						statusMessageRu={statusMessageRu}
						missingItems={missingItems}
						onStartAppointmentPaperLogNorm={onStartAppointmentPaperLogNorm}
						onQuickFillAllReady={onQuickFillAllReady}
					/>

					<div className="flex flex-wrap gap-3 items-end">
						<CabinetReadinessSignInputs
							nurseName={nurseName}
							setNurseName={setNurseName}
							notes={notes}
							setNotes={setNotes}
						/>

						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={onSaveChecklist}
							leftIcon={<Check className="w-4 h-4" />}
							data-testid="submit-cabinet-readiness-btn"
						>
							{isFullyReady ? "Кабинет готов к приёму — зафиксировать" : "Сохранить статус проверки"}
						</DenteButton>
					</div>
				</div>
			</DenteCard>
		</div>
	);
}
