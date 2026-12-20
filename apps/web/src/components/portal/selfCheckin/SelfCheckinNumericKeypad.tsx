/**
 * SelfCheckinNumericKeypad.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Reusable Tactile Keypad for Kiosk Express Check-in & Mobile Terminals:
 * - Large physical touch targets (>= 64x56px, Apple HIG >= 44x44px minimum)
 * - Strict CSS design token compliance (var(--paper-card), var(--line), var(--ink))
 * - Integrated haptic feedback on digits, clear, and backspace
 * - Zero cartoon emojis — strictly clean Lucide vectors
 */

import React, { memo } from "react";
import { Delete } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { triggerHaptic } from "../../../native/mobileBridge";

export interface SelfCheckinNumericKeypadProps {
	readonly onDigitPress: (digit: string) => void;
	readonly onBackspace: () => void;
	readonly onClear: () => void;
	readonly disabled?: boolean | undefined;
}

const DIGIT_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export const SelfCheckinNumericKeypad: React.FC<SelfCheckinNumericKeypadProps> = memo(({
	onDigitPress,
	onBackspace,
	onClear,
	disabled = false,
}) => {
	const handleDigit = (digit: string) => {
		if (disabled) return;
		triggerHaptic("light");
		onDigitPress(digit);
	};

	const handleBackspaceClick = () => {
		if (disabled) return;
		triggerHaptic("light");
		onBackspace();
	};

	const handleClearClick = () => {
		if (disabled) return;
		triggerHaptic("medium");
		onClear();
	};

	return (
		<div
			className="kiosk-keypad-grid grid grid-cols-3 gap-1 sm:gap-1.5 max-w-[320px] mx-auto mb-1.5 sm:mb-2"
			data-testid="kiosk-keypad"
		>
			{DIGIT_KEYS.map((num) => (
				<DenteButton
					key={num}
					variant="secondary"
					size="lg"
					className="kiosk-keypad-btn min-w-[64px] min-h-[44px] sm:min-h-[46px] rounded-[14px] text-[20px] sm:text-[22px] font-bold"
					disabled={disabled}
					onClick={() => handleDigit(String(num))}
					data-testid={`keypad-digit-${num}`}
				>
					{num}
				</DenteButton>
			))}

			<DenteButton
				variant="secondary"
				size="lg"
				className="kiosk-keypad-btn min-w-[64px] min-h-[44px] sm:min-h-[46px] rounded-[14px] text-[15px] font-bold text-[var(--ink-muted)] bg-[var(--paper-soft)]"
				disabled={disabled}
				onClick={handleClearClick}
				title="Очистить ввод"
				data-testid="keypad-clear"
			>
				C
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="lg"
				className="kiosk-keypad-btn min-w-[64px] min-h-[44px] sm:min-h-[46px] rounded-[14px] text-[20px] sm:text-[22px] font-bold"
				disabled={disabled}
				onClick={() => handleDigit("0")}
				data-testid="keypad-digit-0"
			>
				0
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="lg"
				className="kiosk-keypad-btn min-w-[64px] min-h-[44px] sm:min-h-[46px] rounded-[14px] text-[var(--ink-muted)] bg-[var(--paper-soft)]"
				disabled={disabled}
				onClick={handleBackspaceClick}
				title="Стереть последнюю цифру"
				aria-label="Стереть последнюю цифру"
				data-testid="keypad-backspace"
				leftIcon={<Delete className="w-4 h-4 shrink-0 text-current" />}
			/>
		</div>
	);
});

SelfCheckinNumericKeypad.displayName = "SelfCheckinNumericKeypad";
