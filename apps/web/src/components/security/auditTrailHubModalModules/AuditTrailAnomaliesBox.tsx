import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { AuditAnomalyAlert } from './types';
import { formatAuditTimeShort } from './auditUtils';
import { DenteButton } from '../../ui';

export interface AuditTrailAnomaliesBoxProps {
	readonly anomalies: readonly AuditAnomalyAlert[];
	readonly onlyAnomalies: boolean;
	readonly onToggleOnlyAnomalies: () => void;
}

export function AuditTrailAnomaliesBox({
	anomalies,
	onlyAnomalies,
	onToggleOnlyAnomalies,
}: AuditTrailAnomaliesBoxProps): React.JSX.Element | null {
	if (anomalies.length === 0) return null;

	return (
		<div className="audit-anomalies-box">
			<div className="audit-anomalies-header">
				<div className="flex items-center gap-2">
					<AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
					<span>Обнаружено аномальных событий доступа ({anomalies.length}):</span>
				</div>
				<DenteButton
					variant={onlyAnomalies ? 'secondary' : 'ghost'}
					size="sm"
					onClick={onToggleOnlyAnomalies}
					className={onlyAnomalies ? 'border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]' : ''}
				>
					{onlyAnomalies ? 'Показать все записи' : 'Фильтровать только аномалии'}
				</DenteButton>
			</div>

			<div
				className="audit-anomalies-list"
				style={{ maxHeight: '140px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
			>
				{anomalies.map((anomaly) => (
					<div key={anomaly.id} className={`audit-anomaly-item ${anomaly.severity}`}>
						<div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
							<span>{anomaly.titleRu}</span>
							<span style={{ color: 'var(--muted, #64748b)' }}>
								{formatAuditTimeShort(anomaly.detectedAt)}
							</span>
						</div>
						<div>{anomaly.descriptionRu}</div>
						<div style={{ fontSize: '0.6875rem', color: 'var(--muted, #64748b)' }}>
							<strong>Рекомендация:</strong> {anomaly.recommendationRu}
						</div>
					</div>
				))}
			</div>
		</div>
	);
}
