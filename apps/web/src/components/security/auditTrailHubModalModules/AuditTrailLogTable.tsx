import React from 'react';
import { Shield } from 'lucide-react';
import type { AuditTrailEntry } from './types';
import { AUDIT_EVENT_METADATA } from '../auditTrailEngine';
import { formatAuditDateTime, truncateHash } from './auditUtils';
import { AuditTrailDetailDrawer } from './AuditTrailDetailDrawer';
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from '../../ui';

export interface AuditTrailLogTableProps {
	readonly entries: readonly AuditTrailEntry[];
	readonly selectedEntry: AuditTrailEntry | null;
	readonly onSelectEntry: (entry: AuditTrailEntry | null) => void;
	readonly onCopyHash: (hash: string) => void;
}

export function AuditTrailLogTable({
	entries,
	selectedEntry,
	onSelectEntry,
	onCopyHash,
}: AuditTrailLogTableProps): React.JSX.Element {
	const columns: readonly DenteVirtualColumn<AuditTrailEntry>[] = [
		{
			key: 'seq',
			header: '№',
			widthClass: 'w-[72px]',
			render: (entry) => (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectEntry(selectedEntry?.id === entry.id ? null : entry)}
					className="!px-1.5 font-mono tabular-nums"
				>
					#{entry.sequenceNumber}
				</DenteButton>
			),
		},
		{
			key: 'time',
			header: 'Время (МСК)',
			widthClass: 'w-[140px]',
			render: (entry) => <span className="font-mono tabular-nums text-xs">{formatAuditDateTime(entry.timestamp)}</span>,
		},
		{
			key: 'event',
			header: 'Событие',
			render: (entry) => {
				const meta = AUDIT_EVENT_METADATA[entry.eventType];
				return <DenteBadge tone="neutral">{meta.labelRu}</DenteBadge>;
			},
		},
		{
			key: 'actor',
			header: 'Сотрудник',
			render: (entry) => (
				<div>
					<div className="font-semibold text-[var(--ink)]">{entry.actor.fullName}</div>
					<div className="text-xs text-[var(--ink-muted)]">{entry.actor.role}</div>
				</div>
			),
		},
		{
			key: 'ip',
			header: 'IP-адрес',
			widthClass: 'w-[120px]',
			render: (entry) => <span className="font-mono text-xs">{entry.actor.ipAddress}</span>,
		},
		{
			key: 'entity',
			header: 'Объект доступа',
			render: (entry) => (
				<div>
					<div>{entry.entity.entityName ?? entry.entity.entityId}</div>
					{entry.entity.patientNameMasked ? (
						<div className="text-xs text-[var(--ink-muted)]">Пациент: {entry.entity.patientNameMasked}</div>
					) : null}
				</div>
			),
		},
		{
			key: 'payload',
			header: 'Описание операции',
			render: (entry) => (
				<div>
					<div>{entry.payload.actionDescriptionRu}</div>
					{entry.payload.exportRecordCount ? (
						<div className="text-xs text-[var(--bad-fg)] font-semibold">
							Экспортировано: {entry.payload.exportRecordCount} записей
						</div>
					) : null}
				</div>
			),
		},
		{
			key: 'severity',
			header: 'Критичность',
			widthClass: 'w-[110px]',
			render: (entry) => (
				<DenteBadge tone={entry.severity === 'critical' ? 'danger' : entry.severity === 'warning' ? 'warning' : 'neutral'}>
					{entry.severity}
				</DenteBadge>
			),
		},
		{
			key: 'hash',
			header: 'Хэш SHA-256',
			widthClass: 'w-[130px]',
			render: (entry) => (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onCopyHash(entry.chainHash)}
					title="Скопировать полный SHA-256 хэш"
					className="font-mono text-xs !px-1.5"
				>
					{truncateHash(entry.chainHash, 8, 4)}
				</DenteButton>
			),
		},
	];

	return (
		<div className="space-y-3">
			<DenteVirtualTable<AuditTrailEntry>
				rows={[...entries]}
				columns={columns}
				getRowKey={(entry) => entry.id}
				rowHeightPx={64}
				containerHeightPx={420}
				emptyState={
					<DenteEmptyState
						icon={<Shield className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title="Событий по заданным критериям не найдено"
					/>
				}
				renderMobileCard={(entry) => {
					const isSelected = selectedEntry?.id === entry.id;
					const meta = AUDIT_EVENT_METADATA[entry.eventType];
					return (
						<div className="space-y-2">
							<div className="flex items-start justify-between gap-2">
								<div>
									<div className="font-semibold text-sm text-[var(--ink)]">{entry.actor.fullName}</div>
									<div className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
										#{entry.sequenceNumber} • {formatAuditDateTime(entry.timestamp)}
									</div>
								</div>
								<DenteBadge tone={entry.severity === 'critical' ? 'danger' : entry.severity === 'warning' ? 'warning' : 'neutral'}>
									{meta.labelRu}
								</DenteBadge>
							</div>
							<div className="text-xs text-[var(--ink)]">{entry.payload.actionDescriptionRu}</div>
							<div className="flex items-center justify-between gap-2">
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => onCopyHash(entry.chainHash)}
									className="font-mono text-xs"
								>
									{truncateHash(entry.chainHash, 8, 4)}
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => onSelectEntry(isSelected ? null : entry)}
								>
									{isSelected ? 'Свернуть' : 'Детали'}
								</DenteButton>
							</div>
						</div>
					);
				}}
			/>

			{selectedEntry ? (
				<AuditTrailDetailDrawer
					entry={selectedEntry}
					onClose={() => onSelectEntry(null)}
				/>
			) : null}
		</div>
	);
}
