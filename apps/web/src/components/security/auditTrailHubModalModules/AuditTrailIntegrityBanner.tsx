import React from 'react';
import { formatPlural } from '@dental/shared/intl';
import { ShieldCheck, ShieldAlert, Lock, Check, Copy } from 'lucide-react';
import type { AuditVerificationResult } from './types';
import { DenteButton } from '../../ui';

export interface AuditTrailIntegrityBannerProps {
	readonly verificationResult: AuditVerificationResult;
	readonly copiedHash: string | null;
	readonly onCopyHash: (hash: string) => void;
}

export function AuditTrailIntegrityBanner({
	verificationResult,
	copiedHash,
	onCopyHash,
}: AuditTrailIntegrityBannerProps): React.JSX.Element {
	const latestHash = verificationResult.latestHash;
	const isCopied = copiedHash === latestHash;
	const count = verificationResult.verifiedCount;
	const validMessage =
		count === 0
			? 'Записей пока нет.'
			: count === 1
				? 'Запись подлинна — подмен и удалений не было.'
				: `Все ${formatPlural('ru-RU', count, {
						one: '{count} запись',
						few: '{count} записи',
						many: '{count} записей',
						other: '{count} записей',
					})} подлинны — подмен и удалений не было.`;
	const compactValidMessage =
		count === 0
			? 'Записей нет.'
			: count === 1
				? 'Запись подлинна.'
				: `Все ${formatPlural('ru-RU', count, {
						one: '{count} запись',
						few: '{count} записи',
						many: '{count} записей',
						other: '{count} записей',
					})} подлинны.`;

	return (
		<div
			data-testid="audit-integrity-banner"
			className={`audit-integrity-banner ${verificationResult.isValid ? 'valid' : 'invalid'}`}
		>
			<div className="flex items-center gap-1.5 min-w-0 flex-1">
				{verificationResult.isValid ? (
					<>
						<ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span className="leading-tight sm:hidden">{compactValidMessage}</span>
						<span className="leading-tight hidden sm:inline">{validMessage}</span>
					</>
				) : (
					<>
						<ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span className="leading-tight">
							Нарушена целостность на записи #{verificationResult.brokenAtIndex !== undefined ? verificationResult.brokenAtIndex + 1 : '?'}. {verificationResult.reason}
						</span>
					</>
				)}
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => onCopyHash(latestHash)}
				data-testid="audit-integrity-code-btn"
				title="Скопировать полный код сверки журнала"
				className="shrink-0"
				leftIcon={<Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
				rightIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0" strokeWidth={1.75} /> : <Copy className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
			>
				<span className="text-xs whitespace-nowrap">
					Код сверки: <span className="font-mono tabular-nums">{latestHash.slice(0, 10)}</span>
				</span>
			</DenteButton>
		</div>
	);
}
