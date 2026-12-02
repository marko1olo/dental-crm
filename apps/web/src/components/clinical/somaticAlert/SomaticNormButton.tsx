import { Check } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface SomaticNormButtonProps {
	readonly onApplyNorm: (e?: React.MouseEvent) => void;
	readonly className?: string;
	readonly triggerRef?: React.RefObject<HTMLButtonElement | null>;
	readonly isCompactSecondary?: boolean;
}

export const SomaticNormButton: React.FC<SomaticNormButtonProps> = ({
	onApplyNorm,
	className = "",
	triggerRef,
	isCompactSecondary = false,
}) => {
	if (isCompactSecondary) {
		return (
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onApplyNorm}
				data-testid="btn-somatic-norm-one-click"
				className="!h-7 !min-h-[28px] !px-2 ml-1 !text-emerald-700 dark:!text-emerald-300 !border-emerald-500/30 hover:!bg-emerald-50 dark:hover:!bg-emerald-950/20 hidden md:inline-flex"
				leftIcon={<Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />}
				title="Снять стоп-факторы и подтвердить норму"
				aria-label="Подтвердить норму"
			>
				<span className="hidden xl:inline">Норма</span>
			</DenteButton>
		);
	}

	return (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			ref={triggerRef}
			onClick={onApplyNorm}
			data-testid="btn-somatic-norm-one-click"
			className={`!h-7 !min-h-[28px] !px-2.5 !text-emerald-700 dark:!text-emerald-300 !border-emerald-500/40 hover:!bg-emerald-50 dark:hover:!bg-emerald-950/30 ${className}`.trim()}
			leftIcon={
				<Check
					className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
					aria-hidden="true"
				/>
			}
			title="Соматически здоров: зафиксировать норму во всех показателях и перенести в дневник"
			aria-label="Соматически здоров (норма)"
		>
			<span className="hidden sm:inline">Соматически здоров (норма)</span>
			<span className="sm:hidden">Норма</span>
		</DenteButton>
	);
};
