/**
 * SelfCheckinOptionalDocs.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Collapsible regulatory documents and health questionnaire links:
 * - Hand signature route
 * - Somatic questionnaire route
 * - 1-click physiological norm preset (Mandate 8e)
 */

import React, { memo } from "react";
import { Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface SelfCheckinOptionalDocsProps {
	readonly showOptionalDocs: boolean;
	readonly setShowOptionalDocs: (show: boolean) => void;
	readonly onGoToConsents: () => void;
	readonly onGoToSomatic: () => void;
	readonly onApplyPhysiologicalNorm: () => void;
}

export const SelfCheckinOptionalDocs: React.FC<SelfCheckinOptionalDocsProps> = memo(({
	showOptionalDocs,
	setShowOptionalDocs,
	onGoToConsents,
	onGoToSomatic,
	onApplyPhysiologicalNorm,
}) => {
	return (
		<div className="mt-2">
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="underline text-[var(--ink-muted)]"
				onClick={() => setShowOptionalDocs(!showOptionalDocs)}
			>
				{showOptionalDocs ? "Скрыть документы" : "Нормативные документы и анкета здоровья"}
			</DenteButton>

			{showOptionalDocs && (
				<div
					className="mt-2 p-3 rounded-xl border border-[var(--line)] text-xs space-y-2 text-[var(--ink-muted)] bg-[var(--paper-soft)]"
				>
					<p style={{ margin: 0 }}>
						При экспресс-регистрации согласие на медицинское вмешательство и обработку персональных данных подтверждается простой электронной подписью (ПЭП) по номеру телефона с фиксацией в медицинской карте.
					</p>
					<div className="flex flex-wrap gap-2 pt-1 items-center">
						<DenteButton
							variant="ghost"
							size="sm"
							className="text-[var(--primary-text)] font-bold underline"
							onClick={onGoToConsents}
							title="Открыть бланки согласий для персональной росписи"
						>
							Открыть бланк подписи вручную
						</DenteButton>
						<span>·</span>
						<DenteButton
							variant="ghost"
							size="sm"
							className="text-[var(--primary-text)] font-bold underline"
							onClick={onGoToSomatic}
							title="Открыть анкету здоровья для заполнения"
						>
							Заполнить соматическую анкету
						</DenteButton>
						<span>·</span>
						<DenteButton
							variant="ghost"
							size="sm"
							className="text-[var(--ok-fg)] font-bold underline"
							leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" />}
							onClick={() => {
								onApplyPhysiologicalNorm();
								onGoToSomatic();
							}}
							title="Открыть анкету здоровья с предзаполненной физиологической нормой (хронических патологий нет)"
						>
							Норма по умолчанию
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
});

SelfCheckinOptionalDocs.displayName = "SelfCheckinOptionalDocs";
