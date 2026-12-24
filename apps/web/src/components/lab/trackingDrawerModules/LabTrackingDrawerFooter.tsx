import React from "react";
import { Award } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface LabTrackingDrawerFooterProps {
	readonly onClose: () => void;
	readonly onOpenPassport?: (() => void) | undefined;
	readonly onIssuePassport?: (() => void) | undefined;
	readonly isIssuingPassport?: boolean | undefined;
	readonly issuedCertificateNumber?: string | null | undefined;
	readonly isInstalled?: boolean | undefined;
}

export function LabTrackingDrawerFooter({
	onClose,
	onOpenPassport,
	onIssuePassport,
	isIssuingPassport = false,
	issuedCertificateNumber,
	isInstalled,
}: LabTrackingDrawerFooterProps): React.JSX.Element {
	return (
		<div className="flex flex-wrap items-center justify-end gap-3 w-full">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onClose}
				className="max-md:min-h-[44px]"
			>
				Отмена
			</DenteButton>
			{isInstalled && onOpenPassport ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenPassport}
					className="border-[var(--primary)]/40 text-[var(--teal-text)] max-md:min-h-[44px]"
					data-testid="lab-order-warranty-passport-btn"
					leftIcon={<Award className="w-4 h-4 text-[var(--teal-text)]" />}
				>
					Гарантийный паспорт
				</DenteButton>
			) : null}
			{onIssuePassport && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={isIssuingPassport}
					onClick={onIssuePassport}
					className="border-[var(--primary)]/40 text-[var(--teal-text)] max-md:min-h-[44px]"
					data-testid="lab-order-issue-warranty-passport-btn"
					leftIcon={<Award className="w-4 h-4 text-[var(--teal-text)]" />}
				>
					{issuedCertificateNumber
						? `Паспорт №${issuedCertificateNumber}`
						: "Оформить паспорт"}
				</DenteButton>
			)}
		</div>
	);
}
