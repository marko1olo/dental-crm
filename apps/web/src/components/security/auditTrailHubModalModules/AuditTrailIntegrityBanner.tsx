import React from 'react';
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

	return (
		<div className={`audit-integrity-banner ${verificationResult.isValid ? 'valid' : 'invalid'}`}>
			<div className="flex items-center gap-2">
				{verificationResult.isValid ? (
					<>
						<ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>
							Цепочка криптографических хэшей SHA-256 валидна: {verificationResult.verifiedCount} блоков верифицировано. Несанкционированных изменений не обнаружено.
						</span>
					</>
				) : (
					<>
						<ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>
							КРИТИЧЕСКИЙ СБОЙ: Нарушена целостность на блоке #{verificationResult.brokenAtIndex !== undefined ? verificationResult.brokenAtIndex + 1 : '?'}. {verificationResult.reason}
						</span>
					</>
				)}
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => onCopyHash(latestHash)}
				title="Нажмите, чтобы скопировать хэш последнего блока"
				leftIcon={<Lock className="w-3.5 h-3.5" strokeWidth={1.75} />}
				rightIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				<span className="font-mono text-xs">{latestHash.slice(0, 10)}...{latestHash.slice(-6)}</span>
			</DenteButton>
		</div>
	);
}
