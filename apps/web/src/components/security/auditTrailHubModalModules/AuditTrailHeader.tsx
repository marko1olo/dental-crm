import React from 'react';
import { Shield } from 'lucide-react';
import { DenteBadge } from '../../ui';

export interface AuditTrailHeaderProps {
	readonly onClose?: () => void;
}

export function AuditTrailHeader(_props: AuditTrailHeaderProps): React.JSX.Element {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 pb-1">
			<div className="flex items-center gap-2.5">
				<div className="audit-logo-box">
					<Shield className="w-5 h-5" strokeWidth={1.75} />
				</div>
				<div>
					<div className="flex flex-wrap items-center gap-2">
						<span className="audit-title-main">
							Журнал аудита доступа и безопасности ПДн
						</span>
						<DenteBadge tone="info">Безопасность персональных данных</DenteBadge>
					</div>
					<div className="audit-title-sub">
						Криптографический реестр обращений к медицинским картам, счетам, экспорту и согласиям
					</div>
				</div>
			</div>
		</div>
	);
}
