import React from "react";
import { Award } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface LabTrackingDrawerFooterProps {
	readonly onClose: () => void;
	readonly onOpenPassport?: (() => void) | undefined;
	readonly isInstalled?: boolean | undefined;
}

export function LabTrackingDrawerFooter({
	onClose,
	onOpenPassport,
	isInstalled,
}: LabTrackingDrawerFooterProps): React.JSX.Element {
	return (
		<div className="flex items-center justify-between gap-3 w-full">
			{isInstalled && onOpenPassport ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenPassport}
					className="border-[var(--primary)]/40 text-[var(--primary)]"
					data-testid="lab-order-warranty-passport-btn"
					leftIcon={<Award className="w-4 h-4 text-[var(--primary)]" />}
				>
					Гарантийный паспорт
				</DenteButton>
			) : (
				<div />
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onClose}
			>
				Отмена
			</DenteButton>
		</div>
	);
}
