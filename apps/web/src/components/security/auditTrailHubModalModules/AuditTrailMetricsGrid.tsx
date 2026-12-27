import React from 'react';
import { FileText, Eye, FileSpreadsheet, Lock, AlertOctagon } from 'lucide-react';
import type { AuditMetrics } from './types';

export interface AuditTrailMetricsGridProps {
	readonly metrics: AuditMetrics;
}

export function AuditTrailMetricsGrid({ metrics }: AuditTrailMetricsGridProps): React.JSX.Element {
	return (
		<div
			data-testid="audit-metrics-grid"
			className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2"
		>
			<div className="audit-metric-card min-w-0">
				<div className="audit-metric-icon-box shrink-0">
					<FileText className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div className="min-w-0">
					<div className="audit-metric-label">Всего записей</div>
					<div className="audit-metric-val">{metrics.total}</div>
				</div>
			</div>

			<div className="audit-metric-card min-w-0">
				<div className="audit-metric-icon-box shrink-0" style={{ color: 'var(--teal, #0284c7)' }}>
					<Eye className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div className="min-w-0">
					<div className="audit-metric-label">Просмотров карт</div>
					<div className="audit-metric-val">{metrics.viewCards}</div>
				</div>
			</div>

			<div className="audit-metric-card min-w-0">
				<div className="audit-metric-icon-box shrink-0" style={{ color: 'var(--ok-fg, #059669)' }}>
					<FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div className="min-w-0">
					<div className="audit-metric-label">Операций со счетами</div>
					<div className="audit-metric-val">{metrics.bills}</div>
				</div>
			</div>

			<div className="audit-metric-card min-w-0">
				<div className="audit-metric-icon-box shrink-0" style={{ color: 'var(--info-fg, #7c3aed)' }}>
					<Lock className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div className="min-w-0">
					<div className="audit-metric-label">Согласий</div>
					<div className="audit-metric-val">{metrics.consents}</div>
				</div>
			</div>

			<div
				className="audit-metric-card col-span-2 sm:col-span-1 min-w-0"
				style={{
					borderColor: metrics.anomaliesCount > 0 ? 'var(--warn-fg, #f59e0b)' : undefined,
				}}
			>
				<div
					className="audit-metric-icon-box shrink-0"
					style={{
						color: metrics.anomaliesCount > 0 ? 'var(--bad-fg, #ef4444)' : 'var(--ok-fg)',
					}}
				>
					<AlertOctagon className="w-4 h-4 sm:w-5 sm:h-5" />
				</div>
				<div className="min-w-0 flex-1 flex items-center justify-between sm:block">
					<div className="audit-metric-label">Необычных входов</div>
					<div
						className="audit-metric-val"
						style={{
							color: metrics.anomaliesCount > 0 ? 'var(--bad-fg, #ef4444)' : undefined,
						}}
					>
						{metrics.anomaliesCount}
					</div>
				</div>
			</div>
		</div>
	);
}
