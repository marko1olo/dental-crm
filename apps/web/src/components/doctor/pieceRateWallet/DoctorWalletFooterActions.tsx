/**
 * DoctorWalletFooterActions.tsx — Нижняя панель действий сдельной оплаты врача.
 */

import React from "react";
import { ArrowLeft, FileSpreadsheet, Printer } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorWalletFooterActionsProps {
	readonly isSoloDoctor?: boolean | undefined;
	readonly inModalFooter?: boolean | undefined;
	readonly onReconcile: () => void;
	readonly onPrintSlip: () => void;
	readonly onClose?: (() => void) | undefined;
}

export const DoctorWalletFooterActions: React.FC<
	DoctorWalletFooterActionsProps
> = ({
	isSoloDoctor = false,
	inModalFooter = false,
	onReconcile,
	onPrintSlip,
	onClose,
}) => {
	return (
		<div
			className={
				inModalFooter
					? "flex flex-nowrap max-md:justify-between md:flex-wrap items-center justify-between gap-1.5 md:gap-2 w-full"
					: "dpr-footer-actions"
			}
		>
			<div className="flex items-center gap-1.5 md:gap-2 min-w-0">
				{onClose ? (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onClose}
						clinicalAutonomy
						data-testid="dpr-back-to-shift-btn"
						className="max-md:px-2.5 max-md:text-sm shrink-0"
					>
						<span className="hidden md:inline-flex items-center gap-2">
							<ArrowLeft className="w-4 h-4 shrink-0" />
							<span>Вернуться к смене</span>
						</span>
						<span className="md:hidden">К смене</span>
					</DenteButton>
				) : null}

				<DenteButton
					variant={isSoloDoctor ? "primary" : "secondary"}
					size="md"
					onClick={onPrintSlip}
					clinicalAutonomy
					data-testid="dpr-print-slip-btn"
					title="Распечатать ведомость расчёта"
					className="max-md:px-2.5 max-md:text-sm"
					leftIcon={<Printer className="w-4 h-4" />}
				>
					<span className="hidden md:inline">
						{isSoloDoctor ? "Печать сводки" : "Сдельный расчёт и зарплата"}
					</span>
					<span className="md:hidden">
						{isSoloDoctor ? "Печать" : "Ведомость"}
					</span>
				</DenteButton>
			</div>

			{!isSoloDoctor ? (
				<DenteButton
					variant="primary"
					size="md"
					onClick={onReconcile}
					clinicalAutonomy
					data-testid="dpr-reconcile-btn"
					className="max-md:px-3 max-md:text-sm shrink-0"
					leftIcon={<FileSpreadsheet className="w-4 h-4" />}
				>
					<span className="hidden md:inline">Сверить с бухгалтерией</span>
					<span className="md:hidden">Сверить</span>
				</DenteButton>
			) : null}
		</div>
	);
};
