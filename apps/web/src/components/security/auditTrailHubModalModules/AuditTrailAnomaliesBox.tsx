import React, { useMemo, useState } from 'react';
import { formatPlural } from '@dental/shared/intl';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import type { AuditAnomalyAlert } from './types';
import { formatAuditTimeShort } from './auditUtils';
import { DenteBadge, DenteButton } from '../../ui';

export interface GroupedAuditAnomaly {
	readonly key: string;
	readonly anomaly: AuditAnomalyAlert;
	readonly items: readonly AuditAnomalyAlert[];
	readonly headlineRu: string;
	readonly timeRangeLabel: string;
	readonly count: number;
}

function getLocalDateKey(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return 'unknown';
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function groupAuditAnomalies(
	anomalies: readonly AuditAnomalyAlert[],
): GroupedAuditAnomaly[] {
	const buckets = new Map<string, AuditAnomalyAlert[]>();
	for (const anomaly of anomalies) {
		const actorKey = (anomaly.actorUserId ?? anomaly.actorFullName ?? 'unknown').trim().toLowerCase();
		const dateKey = getLocalDateKey(anomaly.detectedAt);
		const groupKey = `${anomaly.code}|${actorKey}|${dateKey}`;
		const existing = buckets.get(groupKey);
		if (existing) {
			existing.push(anomaly);
		} else {
			buckets.set(groupKey, [anomaly]);
		}
	}

	const groups: GroupedAuditAnomaly[] = [];
	for (const [key, list] of buckets.entries()) {
		const sorted = [...list].sort(
			(a, b) => new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime(),
		);
		const first = sorted[0];
		const last = sorted[sorted.length - 1];
		if (!first || !last) continue;

		const earliestTime = formatAuditTimeShort(first.detectedAt);
		const latestTime = formatAuditTimeShort(last.detectedAt);
		const timeRangeLabel =
			earliestTime === latestTime ? earliestTime : `${earliestTime}–${latestTime}`;
		const actorName = first.actorFullName ?? 'Сотрудник';
		const count = sorted.length;

		let headlineRu: string;
		if (count === 1) {
			headlineRu = first.titleRu;
		} else if (first.code === 'NIGHT_HOURS_ACCESS') {
			const nightPlural = formatPlural('ru-RU', count, {
				one: '{count} вход в карту ночью',
				few: '{count} входа в карты ночью',
				many: '{count} входов в карты ночью',
				other: '{count} входов в карты ночью',
			});
			headlineRu = `${actorName} · ${nightPlural} (${timeRangeLabel})`;
		} else {
			const countPlural = formatPlural('ru-RU', count, {
				one: '{count} случай',
				few: '{count} случая',
				many: '{count} случаев',
				other: '{count} случаев',
			});
			headlineRu = `${actorName} · ${first.titleRu} (${countPlural}, ${timeRangeLabel})`;
		}

		groups.push({
			key,
			anomaly: first,
			items: sorted,
			headlineRu,
			timeRangeLabel,
			count,
		});
	}

	return groups;
}

export interface AuditTrailAnomaliesBoxProps {
	readonly anomalies: readonly AuditAnomalyAlert[];
}

export function AuditTrailAnomaliesBox({
	anomalies,
}: AuditTrailAnomaliesBoxProps): React.JSX.Element | null {
	const groupedAnomalies = useMemo(() => groupAuditAnomalies(anomalies), [anomalies]);
	const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());

	if (anomalies.length === 0) return null;

	const toggleExpanded = (key: string): void => {
		setExpandedKeys((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const countLabel = formatPlural('ru-RU', anomalies.length, {
		one: '{count} случай',
		few: '{count} случая',
		many: '{count} случаев',
		other: '{count} случаев',
	});
	const hasNightAccess = groupedAnomalies.some((g) => g.anomaly.code === 'NIGHT_HOURS_ACCESS');

	return (
		<div className="audit-anomalies-box" data-testid="audit-anomalies-box">
			<div className="audit-anomalies-header flex-wrap gap-x-3 gap-y-0.5">
				<div className="flex items-center gap-2 min-w-0">
					<AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
					<span>Необычные входы ({countLabel})</span>
				</div>
				{hasNightAccess && (
					<span className="hidden sm:inline text-[11px] font-normal text-[var(--muted,#64748b)]">
						Уточните причину ночной работы с картами.
					</span>
				)}
			</div>

			<div
				className="audit-anomalies-list"
				style={{ maxHeight: expandedKeys.size > 0 ? '200px' : '152px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}
			>
				{groupedAnomalies.map((group) => {
					const isExpanded = expandedKeys.has(group.key);
					return (
						<div
							key={group.key}
							data-testid="audit-anomaly-group-card"
							className={`audit-anomaly-item ${group.anomaly.severity}`}
						>
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0 flex items-center gap-1.5 flex-wrap">
									<span className="font-semibold text-[var(--ink)] leading-tight">{group.headlineRu}</span>
									{group.count === 1 && (
										<DenteBadge tone="neutral">{group.timeRangeLabel}</DenteBadge>
									)}
								</div>
								{group.count > 1 && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => toggleExpanded(group.key)}
										data-testid="audit-anomaly-expand-btn"
										className="h-7 px-2 shrink-0 whitespace-nowrap"
										rightIcon={
											isExpanded ? (
												<ChevronUp className="w-3.5 h-3.5 shrink-0" />
											) : (
												<ChevronDown className="w-3.5 h-3.5 shrink-0" />
											)
										}
									>
										{isExpanded ? 'Скрыть детали' : 'Детали'}
									</DenteButton>
								)}
							</div>

							{group.count === 1 && (
								<div className="hidden sm:block text-[11px] text-[var(--muted,#64748b)] leading-tight">
									{group.anomaly.descriptionRu}
								</div>
							)}

							{isExpanded && group.count > 1 && (
								<div className="mt-1 pt-1.5 border-t border-[var(--line)] space-y-1 text-[11px] text-[var(--ink)]">
									{group.items.slice(0, 10).map((item) => (
										<div key={item.id} className="flex items-center justify-between gap-2">
											<span className="truncate">{item.descriptionRu}</span>
											<span className="font-mono tabular-nums text-[var(--muted)] shrink-0">
												{formatAuditTimeShort(item.detectedAt)}
											</span>
										</div>
									))}
									{group.items.length > 10 && (
										<div className="text-[var(--muted)]">
											И ещё{' '}
											{formatPlural('ru-RU', group.items.length - 10, {
												one: '{count} запись',
												few: '{count} записи',
												many: '{count} записей',
												other: '{count} записей',
											})}{' '}
											в этом периоде — включите фильтр «Необычные» для полного списка.
										</div>
									)}
								</div>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
}
