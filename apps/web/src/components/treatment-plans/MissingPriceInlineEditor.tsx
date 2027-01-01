/**
 * MissingPriceInlineEditor.tsx — Компактный инлайн-редактор цены услуги этапа лечения.
 * Спокойный вид без кричащих красных баннеров (Мандат 8e, Мандат 8am).
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Check, X } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney, getCurrencyInputMeta } from "../../i18n/formatDisplayMoney";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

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
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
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
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const zeroLabel = formatMajorDisplayMoney(0, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	});
	return (
		<div className="inline-flex items-center gap-1.5 flex-wrap">
			<div className="relative inline-flex items-center">
				<DenteInput
					ref={inputRef}
					type="text"
					inputMode={currencyMeta.inputMode}
					value={inputPrice}
					onChange={(e) => {
						setInputPrice(e.target.value);
						if (error) setError(null);
					}}
					onKeyDown={handleKeyDown}
					placeholder={currencyMeta.placeholder}
					containerClassName="!w-24"
					className="!h-7 !px-2 text-xs font-sans tabular-nums font-bold !border-[var(--teal-border)]"
					data-testid={`inline-price-input-${itemId}`}
					aria-label={`Цена услуги (${currencyMeta.symbol})`}
				/>
				<span className="ml-1 text-xs font-bold text-[var(--ink-muted,#64748b)]">{currencyMeta.symbol}</span>
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setInputPrice("0")}
				className="sm:!h-7 dente-money font-sans tabular-nums"
				title={`Установить ${zeroLabel} (Гарантия)`}
			>
				{zeroLabel}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleSavePrice}
				className="sm:!h-7 !border-[var(--teal-border)] !text-[var(--primary-text)] !bg-[var(--teal-soft)]"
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
