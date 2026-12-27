import React from 'react';
import { formatPlural } from '@dental/shared/intl';
import { Shield } from 'lucide-react';
import type { AuditTrailEntry } from './types';
import { AUDIT_EVENT_METADATA } from '../auditTrailEngine';
import { formatAuditDateTime, normalizeAuditDescriptionText } from './auditUtils';
import { AuditTrailDetailDrawer } from './AuditTrailDetailDrawer';
import { humanizeAuditRole } from '../../settings/auditModules/AuditLogFilterBar';
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from '../../ui';

const SEVERITY_LABEL_RU: Record<AuditTrailEntry['severity'], string> = {
	info: 'Событие',
	warning: 'Важно',
	critical: 'Критично',
	alert: 'Внимание',
};

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAW_TECH_ID_RE = /^(?:[0-9a-f]{16,}|unknown)$/i;

const AUDIT_ENTITY_TYPE_RU: Readonly<Record<AuditTrailEntry['entity']['entityType'], string>> = {
	patient: 'Карта пациента',
	patient_card_043: 'Медкарта приёма',
	appointment: 'Запись на приём',
	invoice_bill: 'Счёт или оплата',
	consent_document: 'Согласие пациента',
	staff_user: 'Профиль сотрудника',
	system_config: 'Настройки клиники',
	audit_log: 'Журнал доступа',
};

export function formatEntityLabelForTable(entry: AuditTrailEntry): string {
	const rawName = entry.entity.entityName?.trim() ?? '';
	if (rawName && !UUID_LIKE_RE.test(rawName) && !RAW_TECH_ID_RE.test(rawName)) {
		return normalizeAuditDescriptionText(rawName);
	}
	const fallback = AUDIT_ENTITY_TYPE_RU[entry.entity.entityType] ?? 'Раздел клиники';
	if (entry.entity.patientNameMasked) {
		return `${fallback} · ${entry.entity.patientNameMasked}`;
	}
	return fallback;
}

function formatShortHash(hash: string): string {
	return hash.length > 8 ? hash.slice(0, 8) : hash;
}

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
			key: 'seqTime',
			header: '№ и время',
			widthClass: 'w-[122px]',
			render: (entry) => (
				<div className="space-y-0.5">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectEntry(selectedEntry?.id === entry.id ? null : entry)}
						className="h-6 px-1.5 font-mono tabular-nums text-xs font-semibold text-[var(--primary-text,var(--primary))]"
					>
						#{entry.sequenceNumber}
					</DenteButton>
					<div className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)] leading-tight">
						{formatAuditDateTime(entry.timestamp)}
					</div>
				</div>
			),
		},
		{
			key: 'event',
			header: 'Событие',
			widthClass: 'w-[144px]',
			render: (entry) => {
				const meta = AUDIT_EVENT_METADATA[entry.eventType];
				return <DenteBadge tone="neutral">{meta.labelRu}</DenteBadge>;
			},
		},
		{
			key: 'actor',
			header: 'Сотрудник',
			widthClass: 'w-[152px]',
			render: (entry) => (
				<div className="min-w-0">
					<div className="font-semibold text-[var(--ink)] text-xs leading-tight break-words">{entry.actor.fullName}</div>
					<div className="text-[11px] text-[var(--ink-muted)] leading-tight">{humanizeAuditRole(entry.actor.role)}</div>
				</div>
			),
		},
		{
			key: 'entity',
			header: 'Карта или раздел',
			widthClass: 'w-[156px]',
			render: (entry) => (
				<div className="min-w-0 text-xs leading-tight">
					<div className="break-words">{formatEntityLabelForTable(entry)}</div>
				</div>
			),
		},
		{
			key: 'payload',
			header: 'Действие',
			render: (entry) => (
				<div className="min-w-0 text-xs leading-tight">
					<div className="break-words">{normalizeAuditDescriptionText(entry.payload.actionDescriptionRu)}</div>
					{entry.payload.exportRecordCount ? (
						<div className="text-[11px] text-[var(--bad-fg)] font-semibold mt-0.5">
							Выгружено:{' '}
							{formatPlural('ru-RU', entry.payload.exportRecordCount, {
								one: '{count} запись',
								few: '{count} записи',
								many: '{count} записей',
								other: '{count} записей',
							})}
						</div>
					) : null}
				</div>
			),
		},
		{
			key: 'severity',
			header: 'Важность',
			widthClass: 'w-[104px]',
			render: (entry) => (
				<DenteBadge tone={entry.severity === 'critical' ? 'danger' : entry.severity === 'warning' ? 'warning' : 'neutral'}>
					{SEVERITY_LABEL_RU[entry.severity]}
				</DenteBadge>
			),
		},
	];

	return (
		<div className="space-y-3" data-testid="audit-log-table-wrapper">
			<DenteVirtualTable<AuditTrailEntry>
				rows={[...entries]}
				columns={columns}
				getRowKey={(entry) => entry.id}
				rowHeightPx={46}
				containerHeightPx={320}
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
										#{entry.sequenceNumber} · {formatAuditDateTime(entry.timestamp)}
									</div>
								</div>
								<DenteBadge tone={entry.severity === 'critical' ? 'danger' : entry.severity === 'warning' ? 'warning' : 'neutral'}>
									{meta.labelRu}
								</DenteBadge>
							</div>
							<div className="text-xs text-[var(--ink)]">{normalizeAuditDescriptionText(entry.payload.actionDescriptionRu)}</div>
							<div className="flex items-center justify-between gap-2">
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => onCopyHash(entry.chainHash)}
									className="font-mono text-xs"
								>
									Код: {formatShortHash(entry.chainHash)}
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
