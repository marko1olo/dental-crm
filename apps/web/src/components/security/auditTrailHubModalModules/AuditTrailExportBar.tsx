import React from 'react';
import { Download, Lock, FileText, CheckCircle2 } from 'lucide-react';
import { DenteButton } from '../../ui';

export interface AuditTrailExportBarProps {
	readonly onExportCsv: () => void;
	readonly onExportJson: () => void;
	readonly onOpenActModal: () => void;
	readonly onClose: () => void;
	readonly toastMsg: string | null;
}

export function AuditTrailExportBar({
	onExportCsv,
	onExportJson,
	onOpenActModal,
	onClose,
	toastMsg,
}: AuditTrailExportBarProps): React.JSX.Element {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 w-full">
			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onExportCsv}
					leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Excel / CSV
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onExportJson}
					leftIcon={<Lock className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					JSON (Роскомнадзор / ФСТЭК)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenActModal}
					leftIcon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Акт проверки 152-ФЗ
				</DenteButton>
			</div>

			<div className="flex items-center gap-2">
				{toastMsg && (
					<span className="text-xs font-semibold text-[var(--ok-fg)]">
						{toastMsg}
					</span>
				)}

				<DenteButton
					variant="primary"
					size="md"
					onClick={onClose}
					leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
				>
					Готово
				</DenteButton>
			</div>
		</div>
	);
}
