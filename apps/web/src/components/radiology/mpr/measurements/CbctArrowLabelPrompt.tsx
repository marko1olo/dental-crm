/**
 * CbctArrowLabelPrompt.tsx — Компактный Darkroom-ввод подписи для инструмента
 * `Стрелка с подписью` (T) без `window.prompt` и без второго Primary CTA.
 */

import React, { useEffect, useRef, useState } from "react";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../../../hooks/useOverlayEscapeStack";
import { DenteButton, DenteInput } from "../../../ui";
import { CBCT_MAX_ARROW_LABEL_LEN, sanitizeArrowLabelText } from "./cbctAreaArrowTools";

export interface CbctArrowLabelPromptProps {
	readonly isOpen: boolean;
	readonly onSave: (text: string) => void;
	readonly onCancel: () => void;
}

export const CbctArrowLabelPrompt: React.FC<CbctArrowLabelPromptProps> = ({
	isOpen,
	onSave,
	onCancel,
}) => {
	const [draft, setDraft] = useState<string>("");
	const [errorText, setErrorText] = useState<string | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!isOpen) {
			setDraft("");
			setErrorText(null);
			return;
		}
		const id = setTimeout(() => {
			inputRef.current?.focus();
		}, 10);
		return () => clearTimeout(id);
	}, [isOpen]);

	const handleCancel = () => {
		setDraft("");
		setErrorText(null);
		onCancel();
	};

	const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		const cleaned = sanitizeArrowLabelText(draft);
		if (cleaned.length === 0) {
			setErrorText("Введите короткую подпись к стрелке");
			inputRef.current?.focus();
			return;
		}
		setDraft("");
		setErrorText(null);
		onSave(cleaned);
	};

	useOverlayEscapeStack({
		id: "cbct-arrow-label-prompt",
		isOpen,
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => {
			handleCancel();
			return true;
		},
	});

	if (!isOpen) return null;

	return (
		<form
			onSubmit={handleSubmit}
			role="dialog"
			aria-label="Подпись к стрелке"
			data-testid="cbct-arrow-label-prompt"
			data-radiology-darkroom="true"
			data-theme="dark"
			className="absolute bottom-14 left-1/2 -translate-x-1/2 z-[130] w-[min(420px,calc(100%-24px))] rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-3 shadow-2xl flex flex-col gap-2"
		>
			<div className="flex items-end gap-2">
				<DenteInput
					ref={inputRef}
					label="Подпись к стрелке"
					value={draft}
					onChange={(e) => {
						setDraft(e.target.value);
						if (errorText) setErrorText(null);
					}}
					maxLength={CBCT_MAX_ARROW_LABEL_LEN}
					placeholder="Например: очаг разрежения у апекса"
					error={errorText ?? undefined}
					data-testid="cbct-arrow-label-input"
					className="bg-[var(--paper-soft)] text-[var(--ink)]"
				/>
			</div>
			<div className="flex items-center justify-end gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleCancel}
					data-testid="cbct-arrow-label-cancel-btn"
					className="h-9 max-md:h-11 max-md:min-h-[44px]"
				>
					<span>Отмена</span>
				</DenteButton>
				<DenteButton
					type="submit"
					variant="secondary"
					size="sm"
					data-testid="cbct-arrow-label-save-btn"
					className="h-9 max-md:h-11 max-md:min-h-[44px]"
				>
					<span>Добавить подпись</span>
				</DenteButton>
			</div>
		</form>
	);
};
