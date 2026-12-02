import React from 'react';
import { Search, AlertTriangle } from 'lucide-react';
import type { AuditEventType, AuditSeverity, AuditStatus } from './types';
import {
	AUDIT_EVENT_TYPE_OPTIONS,
	AUDIT_SEVERITY_OPTIONS,
	AUDIT_STATUS_OPTIONS,
} from './auditConstants';
import { DenteButton, DenteInput } from '../../ui';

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
		<div className="audit-filter-bar flex flex-wrap items-center gap-2">
			<DenteInput
				type="text"
				value={searchQuery}
				onChange={(e) => onSearchQueryChange(e.target.value)}
				onClear={searchQuery ? () => onSearchQueryChange('') : undefined}
				leftIcon={<Search className="w-4 h-4" strokeWidth={1.75} />}
				placeholder="Поиск по ФИО, пациенту, IP или действию..."
				containerClassName="flex-1 min-w-[220px]"
			/>

			<select
				value={selectedEventType}
				onChange={(e) => {
					const found = AUDIT_EVENT_TYPE_OPTIONS.find((opt) => opt.value === e.target.value);
					if (found) onEventTypeChange(found.value);
				}}
				className="audit-filter-select h-9 max-md:h-11"
			>
				{AUDIT_EVENT_TYPE_OPTIONS.map((opt) => (
					<option key={opt.value} value={opt.value}>
						{opt.label}
					</option>
				))}
			</select>

			<select
				value={selectedSeverity}
				onChange={(e) => {
					const found = AUDIT_SEVERITY_OPTIONS.find((opt) => opt.value === e.target.value);
					if (found) onSeverityChange(found.value);
				}}
				className="audit-filter-select h-9 max-md:h-11"
			>
				{AUDIT_SEVERITY_OPTIONS.map((opt) => (
					<option key={opt.value} value={opt.value}>
						{opt.label}
					</option>
				))}
			</select>

			<select
				value={selectedStatus}
				onChange={(e) => {
					const found = AUDIT_STATUS_OPTIONS.find((opt) => opt.value === e.target.value);
					if (found) onStatusChange(found.value);
				}}
				className="audit-filter-select h-9 max-md:h-11"
			>
				{AUDIT_STATUS_OPTIONS.map((opt) => (
					<option key={opt.value} value={opt.value}>
						{opt.label}
					</option>
				))}
			</select>

			<DenteButton
				variant={onlyAnomalies ? 'secondary' : 'ghost'}
				size="sm"
				onClick={onToggleOnlyAnomalies}
				className={onlyAnomalies ? 'border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]' : ''}
				leftIcon={<AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				Аномалии ({anomaliesCount})
			</DenteButton>
		</div>
	);
}
