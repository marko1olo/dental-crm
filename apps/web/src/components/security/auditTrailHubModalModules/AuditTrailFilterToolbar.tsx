import React from 'react';
import { Search, AlertTriangle } from 'lucide-react';
import type { AuditEventType, AuditSeverity, AuditStatus } from './types';
import {
	AUDIT_EVENT_TYPE_OPTIONS,
	AUDIT_SEVERITY_OPTIONS,
	AUDIT_STATUS_OPTIONS,
} from './auditConstants';
import { DenteButton, DenteInput, DenteSelect } from '../../ui';

export interface AuditTrailFilterToolbarProps {
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly selectedEventType: AuditEventType | 'all';
	readonly onEventTypeChange: (type: AuditEventType | 'all') => void;
	readonly selectedSeverity: AuditSeverity | 'all';
	readonly onSeverityChange: (severity: AuditSeverity | 'all') => void;
	readonly selectedStatus: AuditStatus | 'all';
	readonly onStatusChange: (status: AuditStatus | 'all') => void;
	readonly onlyAnomalies: boolean;
	readonly onToggleOnlyAnomalies: () => void;
	readonly anomaliesCount: number;
}

export function AuditTrailFilterToolbar({
	searchQuery,
	onSearchQueryChange,
	selectedEventType,
	onEventTypeChange,
	selectedSeverity,
	onSeverityChange,
	selectedStatus,
	onStatusChange,
	onlyAnomalies,
	onToggleOnlyAnomalies,
	anomaliesCount,
}: AuditTrailFilterToolbarProps): React.JSX.Element {
	return (
		<div
			data-testid="audit-filter-toolbar"
			className="grid grid-cols-2 gap-1.5 md:flex md:flex-nowrap md:items-center md:gap-2"
		>
			<DenteInput
				type="text"
				value={searchQuery}
				onChange={(e) => onSearchQueryChange(e.target.value)}
				onClear={searchQuery ? () => onSearchQueryChange('') : undefined}
				leftIcon={<Search className="w-4 h-4" strokeWidth={1.75} />}
				placeholder="Врач, пациент или действие"
				containerClassName="col-span-2 md:flex-1 md:min-w-[220px]"
			/>

			<DenteSelect
				ariaLabel="Тип события"
				value={selectedEventType}
				onChange={(val) => {
					const found = AUDIT_EVENT_TYPE_OPTIONS.find((opt) => opt.value === val);
					if (found) onEventTypeChange(found.value);
				}}
				options={AUDIT_EVENT_TYPE_OPTIONS}
				className="w-full md:w-[150px] md:shrink-0"
			/>

			<DenteSelect
				ariaLabel="Важность события"
				value={selectedSeverity}
				onChange={(val) => {
					const found = AUDIT_SEVERITY_OPTIONS.find((opt) => opt.value === val);
					if (found) onSeverityChange(found.value);
				}}
				options={AUDIT_SEVERITY_OPTIONS}
				className="w-full md:w-[120px] md:shrink-0"
			/>

			<DenteSelect
				ariaLabel="Статус события"
				value={selectedStatus}
				onChange={(val) => {
					const found = AUDIT_STATUS_OPTIONS.find((opt) => opt.value === val);
					if (found) onStatusChange(found.value);
				}}
				options={AUDIT_STATUS_OPTIONS}
				className="w-full md:w-[108px] md:shrink-0"
			/>

			<DenteButton
				type="button"
				variant={onlyAnomalies ? 'secondary' : 'ghost'}
				size="sm"
				onClick={onToggleOnlyAnomalies}
				data-testid="audit-anomalies-filter-btn"
				className={`w-full md:w-auto min-h-[44px] md:min-h-[36px] md:h-9 px-2.5 shrink-0 whitespace-nowrap justify-center ${
					onlyAnomalies ? 'border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]' : ''
				}`}
				leftIcon={<AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
			>
				{onlyAnomalies ? 'Все записи' : `Необычные (${anomaliesCount})`}
			</DenteButton>
		</div>
	);
}
