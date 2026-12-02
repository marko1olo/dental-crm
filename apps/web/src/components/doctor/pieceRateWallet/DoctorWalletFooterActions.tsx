/**
 * DoctorWalletFooterActions.tsx — Нижняя панель действий сдельной оплаты врача.
 */

import React from "react";
import { ArrowLeft, FileSpreadsheet, Printer } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorWalletFooterActionsProps {
	readonly onReconcile: () => void;
	readonly onPrintSlip: () => void;
	readonly onClose?: (() => void) | undefined;
}

export const DoctorWalletFooterActions: React.FC<DoctorWalletFooterActionsProps> = ({
	onReconcile,
	onPrintSlip,
	onClose,
}) => {
	return (
		<div className="dpr-footer-actions">
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					variant="primary"
					size="md"
					onClick={onReconcile}
					clinicalAutonomy
					data-testid="dpr-reconcile-btn"
					leftIcon={<FileSpreadsheet className="w-4 h-4" />}
				>
					<span className="hidden md:inline">Сверить с бухгалтерией</span>
					<span className="md:hidden">Сверить</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onPrintSlip}
					clinicalAutonomy
					data-testid="dpr-print-slip-btn"
					title="Распечатать ведомость сдельного расчёта и начислений"
					leftIcon={<Printer className="w-4 h-4" />}
				>
					<span className="hidden md:inline">Сдельный расчёт и зарплата</span>
					<span className="md:hidden">Ведомость зарплаты</span>
				</DenteButton>
			</div>

			{onClose && (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
					clinicalAutonomy
					data-testid="dpr-back-to-shift-btn"
					leftIcon={<ArrowLeft className="w-4 h-4" />}
				>
					<span className="hidden md:inline">Вернуться к смене</span>
					<span className="md:hidden">К смене</span>
				</DenteButton>
			)}
		</div>
	);
};
