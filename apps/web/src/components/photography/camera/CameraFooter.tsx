/**
 * Intraoral Camera Modal Footer Action Controls
 */

import React from 'react';
import { Camera, Check, RefreshCw } from 'lucide-react';
import { DenteButton } from '../../ui/DenteButton';

interface CameraFooterProps {
	capturedDataUrl: string | null;
	isProcessing: boolean;
	onCapture: () => void;
	onRetake: () => void;
	onConfirm: (keepCapturing: boolean) => void;
}

export const CameraFooter: React.FC<CameraFooterProps> = ({
	capturedDataUrl, isProcessing, onCapture, onRetake, onConfirm,
}) => {
	return (
		<div className="flex items-center justify-between border-t border-[var(--line)] px-4 py-3 bg-[var(--paper-soft)]">
			<div className="text-xs text-[var(--muted)] flex items-center gap-1.5">
				<span className="inline-block px-1.5 py-0.5 rounded bg-[var(--paper-strong)] border border-[var(--line)] font-mono text-[10px] text-[var(--ink)]">
					Пробел / Enter
				</span>
				<span>— {capturedDataUrl ? 'прикрепить снимок' : 'сделать снимок'}</span>
			</div>

			<div className="flex items-center gap-2">
				{capturedDataUrl ? (
					<>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onRetake}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							className="text-xs"
						>
							Переснять
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => onConfirm(true)}
							className="text-xs"
							title="Прикрепить этот снимок и сразу сделать следующий"
						>
							Прикрепить и снять ещё
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => onConfirm(false)}
							leftIcon={<Check className="w-3.5 h-3.5" />}
							className="text-xs"
						>
							{isProcessing ? 'Сохранение...' : 'Прикрепить к приёму'}
						</DenteButton>
					</>
				) : (
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={onCapture}
						leftIcon={<Camera className="w-4 h-4" />}
						className="text-xs font-semibold px-5"
					>
						Сделать снимок
					</DenteButton>
				)}
			</div>
		</div>
	);
};
