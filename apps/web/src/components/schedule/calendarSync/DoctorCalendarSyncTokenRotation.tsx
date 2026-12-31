import { AlertTriangle, Key } from "lucide-react";
import React, { useState } from "react";
import { DenteButton } from "../../ui";

export interface DoctorCalendarSyncTokenRotationProps {
	isRotating: boolean;
	onRotateToken: () => Promise<void>;
}

export function DoctorCalendarSyncTokenRotation({
	isRotating,
	onRotateToken,
}: DoctorCalendarSyncTokenRotationProps) {
	const [showWarning, setShowWarning] = useState(false);

	return (
		<div className="pt-2 border-t border-[var(--line)]">
			{!showWarning ? (
				<div className="flex items-center justify-between gap-2">
					<div>
						<div className="text-xs font-semibold text-[var(--ink)]">
							Безопасность ссылки
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							Если ссылка была скомпрометирована или отправлена не тому лицу
						</div>
					</div>
					<DenteButton
						variant="destructive"
						size="sm"
						onClick={() => setShowWarning(true)}
						data-testid="rotate-calendar-token-btn"
						leftIcon={<Key />}
						className="shrink-0"
					>
						Отозвать ссылку
					</DenteButton>
				</div>
			) : (
				<div className="rounded-2xl bg-[var(--paper)]">
					<div className="p-3.5 rounded-2xl bg-[var(--bad-bg)] border border-[var(--bad-line)] space-y-2.5 animate-in fade-in duration-100">
						<div className="flex items-start gap-2.5">
							<AlertTriangle className="w-4 h-4 text-[var(--bad-fg)] shrink-0 mt-0.5" aria-hidden="true" />
							<div className="text-xs text-[var(--bad-fg)] leading-relaxed">
								Старая ссылка перестанет работать сразу — обновите её в подключённых календарях после выпуска новой.
							</div>
						</div>
						<div className="flex justify-end gap-2 flex-wrap">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => setShowWarning(false)}
								disabled={isRotating}
							>
								Отмена
							</DenteButton>
							<DenteButton
								variant="destructive"
								size="sm"
								loading={isRotating}
								onClick={async () => {
									await onRotateToken();
									setShowWarning(false);
								}}
								leftIcon={<Key className="text-current shrink-0" />}
							>
								Выпустить новую ссылку
							</DenteButton>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
