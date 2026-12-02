import React from "react";
import { Coins, FileCheck, ShieldCheck, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface ToolbarParamsMenuItemsProps {
	readonly showNdflBreakdown: boolean;
	readonly onToggleNdflBreakdown: () => void;
	readonly onOpenComparatorStudio?: (() => void) | undefined;
	readonly onOpenStagePaymentStudio?: (() => void) | undefined;
	readonly onOpenPriceValidatorStudio?: (() => void) | undefined;
	readonly onClose: () => void;
}

export const ToolbarParamsMenuItems: React.FC<ToolbarParamsMenuItemsProps> = ({
	showNdflBreakdown,
	onToggleNdflBreakdown,
	onOpenComparatorStudio,
	onOpenStagePaymentStudio,
	onOpenPriceValidatorStudio,
	onClose,
}) => {
	return (
		<>
			<DenteButton
				variant="ghost"
				size="md"
				onClick={() => onToggleNdflBreakdown()}
				className={`!w-full !justify-between !px-2.5 !rounded-lg text-[12.5px] font-medium ${
					showNdflBreakdown
						? "!bg-[var(--primary-soft)] !text-[var(--primary)] border border-[var(--primary)]/20"
						: ""
				}`}
				role="menuitem"
				title="Показать расчет налогового вычета 13% по НК РФ"
			>
				<div className="flex items-center gap-2">
					<ShieldCheck
						size={14}
						className={showNdflBreakdown ? "text-[var(--primary)]" : "text-[var(--ink-muted)]"}
					/>
					<span>Вычет 13% (НДФЛ)</span>
				</div>
				<span
					className={`text-[11.5px] font-bold px-1.5 py-0.5 rounded ${
						showNdflBreakdown
							? "bg-[var(--primary)] text-white"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]"
					}`}
				>
					{showNdflBreakdown ? "ВКЛ" : "ВЫКЛ"}
				</span>
			</DenteButton>

			{onOpenComparatorStudio && (
				<DenteButton
					variant="ghost"
					size="md"
					onClick={() => {
						onOpenComparatorStudio();
						onClose();
					}}
					className="!w-full !justify-start !px-2.5 !rounded-lg text-[12.5px] font-medium"
					role="menuitem"
					title="Открыть полноэкранную презентационную студию сравнения"
					leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
				>
					Студия сравнения планов
				</DenteButton>
			)}

			{onOpenStagePaymentStudio && (
				<DenteButton
					variant="ghost"
					size="md"
					onClick={() => {
						onOpenStagePaymentStudio();
						onClose();
					}}
					className="!w-full !justify-start !px-2.5 !rounded-lg text-[12.5px] font-medium"
					role="menuitem"
					title="Открыть студию поэтапной оплаты и эскроу-депозитов"
					leftIcon={<Coins className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
				>
					Поэтапная оплата и эскроу
				</DenteButton>
			)}

			{onOpenPriceValidatorStudio && (
				<DenteButton
					variant="ghost"
					size="md"
					onClick={() => {
						onOpenPriceValidatorStudio();
						onClose();
					}}
					className="!w-full !justify-start !px-2.5 !rounded-lg text-[12.5px] font-medium"
					role="menuitem"
					title="Проверить цены по прайсу и протоколам СтАР"
					leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
				>
					Валидация цен (Прайс СтАР)
				</DenteButton>
			)}
		</>
	);
};
