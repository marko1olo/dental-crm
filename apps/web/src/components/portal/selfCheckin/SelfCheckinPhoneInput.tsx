/**
 * SelfCheckinPhoneInput.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Touchscreen Phone Number Input Display:
 * - High-contrast 4-digit PIN-style box display for kiosk readability
 * - Hidden native input for physical barcode scanners, magnetic cards, and physical keyboards
 * - 0px horizontal overflow, full touch target accessibility
 * - Support for quick clear and paste
 */

import React, { memo } from "react";
import { XCircle } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

export interface SelfCheckinPhoneInputProps {
	readonly phoneDigits: string;
	readonly onChange: (value: string) => void;
	readonly mode?: "four_digits" | "full_phone" | undefined;
	readonly titleLabel?: string | undefined;
	readonly disabled?: boolean | undefined;
}

export const SelfCheckinPhoneInput: React.FC<SelfCheckinPhoneInputProps> = memo(({
	phoneDigits,
	onChange,
	mode = "four_digits",
	titleLabel,
	disabled = false,
}) => {
	const maxLen = mode === "four_digits" ? 4 : 11;

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const rawDigits = e.target.value.replace(/\D/g, "").slice(0, maxLen);
		onChange(rawDigits);
	};

	const handleClear = () => {
		if (disabled) return;
		onChange("");
	};

	const defaultLabel =
		mode === "four_digits"
			? "Введите 4 последние цифры номера телефона"
			: "Номер телефона для оформления";

	return (
		<div className="selfcheckin-phone-input-container w-full mb-2">
			<div className="text-center text-xs font-semibold text-[var(--muted)] mb-1.5">
				{titleLabel || defaultLabel}
			</div>

			{/* 4-Digit Display Box + Clean External Clear Target */}
			<div
				className="flex justify-center items-center gap-2 sm:gap-2.5 mb-1 sm:mb-1.5"
				data-testid="kiosk-digits-display"
			>
				{[0, 1, 2, 3].map((idx) => {
					const digit = phoneDigits[idx];
					return (
						<div
							key={idx}
							className="w-11 h-11 sm:w-14 sm:h-[54px] rounded-xl flex items-center justify-center text-2xl font-extrabold text-[var(--ink)] transition-all"
							style={{
								border: digit ? "2px solid var(--primary)" : "2px dashed var(--line)",
								backgroundColor: digit ? "var(--primary-soft)" : "var(--paper)",
								boxShadow: digit ? "0 0 0 2px var(--primary-soft)" : "none",
							}}
						>
							{digit || "•"}
						</div>
					);
				})}

				{/* Quick Clear Button placed cleanly outside digit boxes */}
				{phoneDigits.length > 0 && !disabled && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleClear}
						title="Очистить номер"
						aria-label="Очистить номер"
						className="!min-w-[44px] !min-h-[44px] !w-11 !h-11 !px-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
						leftIcon={<XCircle className="w-5 h-5" />}
					/>
				)}
			</div>

			{/* Hidden native input for hardware barcode/magnetic/keyboard input */}
			<DenteInput
				type="text"
				value={phoneDigits}
				onChange={handleInputChange}
				disabled={disabled}
				containerClassName="sr-only"
				aria-label="Номер телефона для регистрации"
				data-testid="one-touch-phone-input"
				maxLength={maxLen}
				autoComplete="off"
				inputMode="numeric"
			/>
		</div>
	);
});

SelfCheckinPhoneInput.displayName = "SelfCheckinPhoneInput";
