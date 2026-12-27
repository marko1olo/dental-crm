import React from 'react';
import type { AuditTrailEntry } from './types';
import { DenteButton } from '../../ui';

export interface AuditTrailDetailDrawerProps {
	readonly entry: AuditTrailEntry;
	readonly onClose: () => void;
}

export function AuditTrailDetailDrawer({
	entry,
	onClose,
}: AuditTrailDetailDrawerProps): React.JSX.Element {
	return (
		<div className="audit-detail-drawer">
			<div className="audit-detail-header">
				<span>Детали записи #{entry.sequenceNumber}</span>
				<DenteButton variant="ghost" size="sm" onClick={onClose}>
					Свернуть
				</DenteButton>
			</div>

			<div className="audit-detail-grid">
				<div className="audit-detail-field">
					<span className="audit-detail-label">Код сверки записи:</span>
					<div className="audit-hash-block">{entry.chainHash}</div>
				</div>
				<div className="audit-detail-field">
					<span className="audit-detail-label">Предыдущий код сверки:</span>
					<div className="audit-hash-block">{entry.previousHash}</div>
				</div>
				<div className="audit-detail-field">
					<span className="audit-detail-label">Адрес устройства:</span>
					<div className="audit-detail-val font-mono tabular-nums">{entry.actor.ipAddress}</div>
				</div>
				<div className="audit-detail-field">
					<span className="audit-detail-label">Идентификатор объекта:</span>
					<div className="audit-hash-block">{entry.entity.entityId}</div>
				</div>
				<div className="audit-detail-field">
					<span className="audit-detail-label">Основание:</span>
					<div className="audit-detail-val">
						{entry.payload.justificationReason || 'Обычная работа сотрудника'}
					</div>
				</div>
				{entry.payload.oldValue !== undefined && entry.payload.oldValue !== null && (
					<div className="audit-detail-field">
						<span className="audit-detail-label">Старое значение:</span>
						<div className="audit-hash-block">{JSON.stringify(entry.payload.oldValue)}</div>
					</div>
				)}
				{entry.payload.newValue !== undefined && entry.payload.newValue !== null && (
					<div className="audit-detail-field">
						<span className="audit-detail-label">Новое значение:</span>
						<div className="audit-hash-block">{JSON.stringify(entry.payload.newValue)}</div>
					</div>
				)}
			</div>
		</div>
	);
}
