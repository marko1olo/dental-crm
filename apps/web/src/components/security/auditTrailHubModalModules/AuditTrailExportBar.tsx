import React, { useMemo } from 'react';
import { ChevronDown, Download, Lock, FileText, CheckCircle2 } from 'lucide-react';
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from '../../ui';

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
	const exportMenuItems = useMemo(
		(): readonly DenteDropdownMenuItem[] => [
			{
				id: 'csv',
				label: 'Excel / CSV',
				description: 'Таблица для просмотра и фильтрации',
				icon: <Download className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
				onSelect: onExportCsv,
				testId: 'audit-export-csv-item',
			},
			{
				id: 'json',
				label: 'JSON для проверки',
				description: 'Полный файл с кодами сверки',
				icon: <Lock className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
				onSelect: onExportJson,
				testId: 'audit-export-json-item',
			},
			{
				id: 'act',
				label: 'Акт проверки',
				description: 'Печатная форма для руководителя',
				icon: <FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
				onSelect: onOpenActModal,
				testId: 'audit-export-act-item',
			},
		],
		[onExportCsv, onExportJson, onOpenActModal],
	);

	return (
		<div className="flex items-center justify-between gap-2 w-full min-w-0">
			<div className="flex items-center gap-2 min-w-0 shrink-0">
				<DenteDropdownMenu
					title="Скачать отчёт"
					align="start"
					testId="audit-export-menu"
					items={exportMenuItems}
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							data-testid="audit-export-menu-btn"
							className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 whitespace-nowrap"
							leftIcon={<Download className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
							rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
						>
							Скачать отчёт
						</DenteButton>
					}
				/>
				{toastMsg && (
					<span className="hidden sm:inline text-xs font-semibold text-[var(--ok-fg)] truncate max-w-[240px]">
						{toastMsg}
					</span>
				)}
			</div>

			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={onClose}
				className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] sm:h-9 px-4"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
			>
				Готово
			</DenteButton>
		</div>
	);
}
