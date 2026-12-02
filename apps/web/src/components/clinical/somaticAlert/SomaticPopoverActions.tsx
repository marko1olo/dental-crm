import { CheckCircle2, Copy, FileText } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface SomaticPopoverActionsProps {
	readonly onSyncToDiary: (e?: React.MouseEvent) => void;
	readonly onApplyNorm: (e?: React.MouseEvent) => void;
	readonly onOpenAnamnesisModal?: (() => void) | undefined;
}

export const SomaticPopoverActions: React.FC<SomaticPopoverActionsProps> = ({
	onSyncToDiary,
	onApplyNorm,
	onOpenAnamnesisModal,
}) => {
	return (
		<div className="flex items-center justify-between gap-1.5 border-t border-[var(--line)] pt-2 flex-wrap">
			<div className="flex items-center gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onSyncToDiary}
					data-testid="btn-somatic-copy-diary"
					className="!h-7 !min-h-[28px] !px-2"
					leftIcon={<Copy className="w-3 h-3 shrink-0" aria-hidden="true" />}
					title="Скопировать предупреждения и рекомендации в дневник приёма"
				>
					<span>В дневник приёма</span>
				</DenteButton>

				{onOpenAnamnesisModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenAnamnesisModal}
						data-testid="btn-somatic-open-modal"
						className="!h-7 !min-h-[28px] !px-2"
						leftIcon={<FileText className="w-3 h-3 shrink-0" aria-hidden="true" />}
						title="Редактировать анкету здоровья пациента"
					>
						<span>Анкета</span>
					</DenteButton>
				)}
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onApplyNorm}
				data-testid="btn-somatic-confirm-norm"
				className="!h-7 !min-h-[28px] !px-2 !text-emerald-700 dark:!text-emerald-300 !border-emerald-500/40"
				leftIcon={<CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />}
				title="Патология исключена: зафиксировать норму"
			>
				<span>Норма (патология исключена)</span>
			</DenteButton>
		</div>
	);
};
