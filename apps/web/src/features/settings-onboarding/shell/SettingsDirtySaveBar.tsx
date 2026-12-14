import React, { useEffect } from "react";
import { Check, RotateCcw } from "lucide-react";
import { DenteButton } from "../../../components/ui/index.js";

export interface SettingsDirtySaveBarProps {
	readonly dirtyCount: number;
	readonly isSaving: boolean;
	readonly saveError?: string | null | undefined;
	readonly onSave: () => void | Promise<void>;
	readonly onDiscard: () => void;
}

export const SettingsDirtySaveBar: React.FC<SettingsDirtySaveBarProps> = ({
	dirtyCount,
	isSaving,
	saveError,
	onSave,
	onDiscard,
}) => {
	useEffect(() => {
		if (dirtyCount <= 0 || typeof window === "undefined") return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
				event.preventDefault();
				if (!isSaving) {
					void onSave();
				}
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [dirtyCount, isSaving, onSave]);

	if (dirtyCount <= 0) {
		return null;
	}

	return (
		<div
			role="region"
			aria-label="Сохранение изменённых настроек"
			data-testid="settings-dirty-save-bar"
			className="sticky bottom-3 z-30 mt-4 rounded-2xl border border-[var(--line-strong)] bg-[var(--paper-strong)] shadow-lg px-4 py-2.5 min-h-[56px] max-md:min-h-[64px] flex flex-wrap items-center justify-between gap-3"
		>
			<div className="flex flex-col gap-0.5 min-w-0">
				<div className="flex items-center gap-2 min-w-0">
					<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" aria-hidden="true" />
					<span className="text-sm font-medium text-[var(--ink)]">
						Несохранённые изменения: {dirtyCount}
					</span>
					<span className="hidden sm:inline text-xs text-[var(--ink-muted)]">
						Ctrl+S для быстрого сохранения
					</span>
				</div>
				{saveError ? (
					<span
						role="alert"
						data-testid="settings-dirty-save-error"
						className="text-xs font-medium text-[var(--bad-fg)] pl-4"
					>
						{saveError}
					</span>
				) : null}
			</div>

			<div className="flex items-center gap-2.5 shrink-0 max-md:w-full max-md:justify-end">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onDiscard}
					data-testid="settings-dirty-discard-btn"
					leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
				>
					Отменить
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					loading={isSaving}
					onClick={() => void onSave()}
					data-testid="settings-dirty-save-btn"
					leftIcon={<Check className="w-4 h-4 shrink-0" />}
				>
					Сохранить изменения
				</DenteButton>
			</div>
		</div>
	);
};
