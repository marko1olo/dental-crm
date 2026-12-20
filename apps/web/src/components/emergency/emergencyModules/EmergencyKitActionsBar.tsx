/**
 * Emergency Kit Actions Bar (Layer 4)
 * Warehouse writeoff and print actions for statutory kit pane.
 */

import React from 'react';
import { Check, PackageCheck, Printer, FileText } from 'lucide-react';
import { DenteButton } from '../../ui';

interface EmergencyKitActionsBarProps {
	isKitWrittenOff: boolean;
	isWritingOffKit: boolean;
	onWriteoffAntishockKit: () => void;
	onPrintEmergencyAct: () => void;
	onApplyToDiary?: ((text: string) => void) | undefined;
	onApplyToForm043: () => void;
}

export function EmergencyKitActionsBar({
	isKitWrittenOff,
	isWritingOffKit,
	onWriteoffAntishockKit,
	onPrintEmergencyAct,
	onApplyToDiary,
	onApplyToForm043,
}: EmergencyKitActionsBarProps) {
	return (
		<div className="emergency-actions-row">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				className={`emergency-copy-act-btn ${isKitWrittenOff ? 'teal' : 'surface'}`}
				data-testid="emergency-writeoff-kit-btn"
				onClick={onWriteoffAntishockKit}
				title="Списать аптечку «Антишок» со склада (остаток может уйти в минус)"
				leftIcon={isKitWrittenOff ? <Check size={18} /> : <PackageCheck size={18} />}
			>
				<span>{isWritingOffKit ? "Списание со склада..." : isKitWrittenOff ? "Аптечка «Антишок» списана" : "Списать аптечку «Антишок»"}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="primary"
				size="md"
				clinicalAutonomy
				className="emergency-copy-act-btn primary"
				data-testid="emergency-print-act-btn"
				onClick={onPrintEmergencyAct}
				title="Распечатать акт для передачи бригаде скорой помощи (А4)"
				leftIcon={<Printer size={18} />}
			>
				<span>Печать акта для скорой</span>
			</DenteButton>

			{onApplyToDiary && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="emergency-copy-act-btn teal"
					onClick={onApplyToForm043}
					title="Вставить протокол оказания экстренной помощи в дневник приёма медицинской карты"
					leftIcon={<FileText size={18} />}
				>
					<span>Вставить в медкарту</span>
				</DenteButton>
			)}
		</div>
	);
}
