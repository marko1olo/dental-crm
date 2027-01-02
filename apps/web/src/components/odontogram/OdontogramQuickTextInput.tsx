/**
 * apps/web/src/components/odontogram/OdontogramQuickTextInput.tsx
 *
 * DENTE Dental CRM — Rapid End-to-End Dental Formula Text Input.
 *
 * Allows the dentist or chairside nurse to type or dictate shorthand like:
 * "16к 25п 36о" or "47пт 14кр 26и 11зд" or "13-23зд 33-43гигиена"
 * which instantly parses into FDI teeth states and applies them in 1 click without mouse clicking servitude.
 *
 * Invariants:
 * - Realtime parsing preview chips.
 * - Enter or button applies batch in 1 click.
 * - Mobile HIG touch targets >= 44x44px.
 * - Zero cartoon emojis.
 * - Mandate 8b <= 250 lines.
 */

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { Keyboard, ArrowRight, X, Check, Sparkles } from "lucide-react";
import {
	parseDentalFormulaShorthand,
	type ParsedToothItem,
} from "@dental/shared";
import { SoundFeedbackService } from "../../services/audio/SoundFeedbackService";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput } from "../ui";
import { CANONICAL_STAMP_MATRIX } from "@dental/shared";
import type { ToothState } from "./ToothChart";

export interface OdontogramQuickTextInputProps {
	readonly onApplyBatch: (
		items: Array<{ toothNumber: number; state: ToothState; surfaces?: string[] }>,
	) => void;
	readonly className?: string | undefined;
	readonly placeholder?: string | undefined;
}

export const OdontogramQuickTextInput: React.FC<OdontogramQuickTextInputProps> = React.memo(({
	onApplyBatch,
	className = "",
	placeholder = "Быстрый ввод: 16к 25п 36о",
}) => {
	const [text, setText] = useState("");
	const [isFocused, setIsFocused] = useState(false);
	const [isMobileViewport, setIsMobileViewport] = useState(false);

	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia("(max-width: 639px)");
		const sync = () => setIsMobileViewport(mq.matches);
		sync();
		mq.addEventListener?.("change", sync);
		return () => mq.removeEventListener?.("change", sync);
	}, []);

	const effectivePlaceholder =
		isMobileViewport && placeholder === "Быстрый ввод: 16к 25п 36о"
			? "16 кариес, 25 пломба, 36 отсутствует"
			: placeholder === "Быстрый ввод: 16к 25п 36о"
				? "Например: 16 кариес, 25 пломба, 36 отсутствует (или 16к 25п 36о)"
				: placeholder;

	const parseResult = useMemo(() => {
		return parseDentalFormulaShorthand(text);
	}, [text]);

	const handleApply = useCallback(() => {
		if (parseResult.items.length === 0) {
			showToast("Введите формулу, например: 16к 25п 36о", "info");
			return;
		}

		const batch = parseResult.items.map((it) => ({
			toothNumber: it.toothNumber,
			state: it.state,
			...(it.surfaces ? { surfaces: [...it.surfaces] } : {}),
		}));

		onApplyBatch(batch);
		SoundFeedbackService.getInstance().playActionSuccess();
		showToast(
			`Применено к зубной формуле: ${batch.length} ${
				batch.length === 1 ? "зуб" : batch.length < 5 ? "зуба" : "зубов"
			} (${batch.map((b) => `${b.toothNumber} ${b.state}`).join(", ")})`,
			"success",
			4000,
		);
		setText("");
	}, [parseResult, onApplyBatch]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent<HTMLInputElement>) => {
			if (e.key === "Enter" && parseResult.items.length > 0) {
				e.preventDefault();
				handleApply();
			} else if (e.key === "Escape") {
				setText("");
			}
		},
		[handleApply, parseResult.items.length],
	);

	return (
		<div
			className={`odontogram-quick-text-input flex flex-col gap-1.5 w-full bg-[var(--paper-soft)] p-2 sm:p-2.5 rounded-2xl border border-[var(--line)] transition-all ${
				isFocused
					? "ring-2 ring-[var(--teal-ring)] border-[var(--primary)] shadow-xs"
					: ""
			} ${className}`}
			data-testid="odontogram-quick-text-input"
		>
			<div className="flex items-center gap-1.5 w-full">
				<DenteInput
					type="text"
					value={text}
					onChange={(e) => setText(e.target.value)}
					onFocus={() => setIsFocused(true)}
					onBlur={() => setIsFocused(false)}
					onKeyDown={handleKeyDown}
					placeholder={effectivePlaceholder}
					data-testid="odontogram-quick-input-field"
					id="odontogram-quick-formula-input"
					containerClassName="flex-1 min-w-0"
					leftIcon={<Keyboard className="w-4 h-4 shrink-0" />}
					rightSlot={
						text ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setText("")}
								className="!px-1.5"
								title="Очистить ввод"
								aria-label="Очистить ввод"
								leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
							/>
						) : undefined
					}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleApply}
					className="h-9 min-h-[36px] max-md:min-h-[44px] max-md:h-11 max-md:px-3 shrink-0"
					data-testid="odontogram-quick-input-apply-btn"
					title={
						parseResult.items.length > 0
							? `Применить ${parseResult.items.length} зубных статусов`
							: "Применить формулу (нажмите для подсказки)"
					}
					leftIcon={<Check className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>Применить</span>
				</DenteButton>
			</div>

			{/* Realtime Parsed Chips Preview */}
			{parseResult.items.length > 0 && (
				<div
					className="flex items-center gap-1.5 flex-wrap pt-1 px-0.5 animate-in fade-in duration-150"
					data-testid="quick-input-chips-preview"
				>
					<span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 flex items-center gap-1 mr-1">
						<Sparkles className="w-3 h-3 text-[var(--primary-text)]" />
						<span>Распознано ({parseResult.items.length}):</span>
					</span>
					{parseResult.items.map((item: ParsedToothItem) => {
						const stampInfo = CANONICAL_STAMP_MATRIX[item.state];
						return (
							<span
								key={item.toothNumber}
								className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold border shadow-2xs"
								style={{
									backgroundColor: stampInfo?.badgeBg ?? "rgba(13, 148, 136, 0.12)",
									color: stampInfo?.badgeText ?? "#0f766e",
									borderColor: stampInfo?.badgeBorder ?? "rgba(13, 148, 136, 0.3)",
								}}
							>
								<span className="font-mono font-black">{item.toothNumber}</span>
								<span>{stampInfo?.shortRu ?? item.state}</span>
							</span>
						);
					})}
					<span className="text-[10px] text-[var(--ink-muted)] ml-auto">
						Нажмите <kbd className="px-1 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-mono text-[9px]">Enter</kbd>
					</span>
				</div>
			)}
		</div>
	);
});

OdontogramQuickTextInput.displayName = "OdontogramQuickTextInput";
