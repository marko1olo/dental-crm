/**
 * MissingPriceInlineEditor.tsx — Компактный инлайн-редактор цены услуги этапа лечения.
 * Спокойный вид без кричащих красных баннеров (Мандат 8e, Мандат 8am).
 */

import React from "react";
import { Check, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export interface MissingPriceInlineEditorProps {
	readonly itemId: string;
	readonly inputRef: React.RefObject<HTMLInputElement | null>;
	readonly inputPrice: string;
	readonly setInputPrice: (val: string) => void;
	readonly error: string | null;
	readonly setError: (err: string | null) => void;
	readonly handleKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
	readonly handleSavePrice: () => void;
	readonly setIsEditing: (isEditing: boolean) => void;
}

export const MissingPriceInlineEditor: React.FC<MissingPriceInlineEditorProps> = ({
	itemId,
	inputRef,
	inputPrice,
	setInputPrice,
	error,
	setError,
	handleKeyDown,
	handleSavePrice,
	setIsEditing,
}) => {
	return (
		<div className="inline-flex items-center gap-1.5 flex-wrap">
			<div className="relative inline-flex items-center">
				<input
					ref={inputRef}
					type="text"
					inputMode="decimal"
					value={inputPrice}
					onChange={(e) => {
						setInputPrice(e.target.value);
						if (error) setError(null);
					}}
					onKeyDown={handleKeyDown}
					placeholder="0"
					className="w-24 px-2 py-1 text-xs font-mono font-bold bg-[var(--paper-strong,#ffffff)] text-[var(--ink,#0f172a)] border border-[var(--primary,#0d9488)] rounded-lg outline-none shadow-2xs focus:ring-1 focus:ring-[var(--primary)] transition-all"
					data-testid={`inline-price-input-${itemId}`}
					aria-label="Цена услуги в рублях"
				/>
				<span className="ml-1 text-xs font-bold text-[var(--ink-muted,#64748b)]">₽</span>
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setInputPrice("0")}
				className="sm:!h-7 font-mono"
				title="Установить 0 ₽ (Гарантийный случай)"
			>
				0 ₽
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleSavePrice}
				className="sm:!h-7 !border-[var(--primary)]/40 !text-[var(--primary)] !bg-[var(--primary-soft)]"
				title="Сохранить цену (Enter)"
				data-testid={`inline-price-save-btn-${itemId}`}
				leftIcon={<Check className="w-3.5 h-3.5" />}
			>
				<span className="hidden sm:inline">Готово</span>
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => {
					setIsEditing(false);
					setError(null);
				}}
				className="sm:!h-7 sm:!w-7 !px-0"
				title="Отмена (Esc)"
				aria-label="Отменить ввод цены"
				data-testid={`inline-price-cancel-btn-${itemId}`}
				leftIcon={<X className="w-3.5 h-3.5" />}
			/>

			{error && (
				<span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">{error}</span>
			)}
		</div>
	);
};

export default MissingPriceInlineEditor;
