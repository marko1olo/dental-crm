/**
 * SelfCheckinExpressCard.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Express check-in card with:
 * - 1-Touch physiological norm check-in button
 * - 4-digit PIN display and tactile numeric keypad
 * - Primary confirmation CTA & QR-code bypass button
 */

import React, { memo } from "react";
import { CheckCircle2, Ticket } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import type { KioskSelectionMode } from "./SelfCheckinKioskModeTiles";
import { SelfCheckinNumericKeypad } from "./SelfCheckinNumericKeypad";
import { SelfCheckinPhoneInput } from "./SelfCheckinPhoneInput";

export interface SelfCheckinExpressCardProps {
	readonly patientName: string;
	readonly setPatientName?: ((name: string) => void) | undefined;
	readonly phoneDigits: string;
	readonly setPhoneDigits: (digits: string) => void;
	readonly setAuthError: (err: string | null) => void;
	readonly isSubmitting: boolean;
	readonly activeMode: KioskSelectionMode;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onOneTouchCheckin: () => void;
	readonly onDigitPress: (digit: string) => void;
	readonly onBackspace: () => void;
	readonly onClear: () => void;
}

export const SelfCheckinExpressCard: React.FC<SelfCheckinExpressCardProps> = memo(({
	patientName,
	setPatientName,
	phoneDigits,
	setPhoneDigits,
	setAuthError,
	isSubmitting,
	activeMode,
	onApplyPhysiologicalNorm,
	onOneTouchCheckin,
	onDigitPress,
	onBackspace,
	onClear,
}) => {
	const handleExpressNormClick = () => {
		if (activeMode !== "first_time" && !patientName && phoneDigits.length < 4) {
			setAuthError("Пожалуйста, введите 4 последние цифры номера мобильного телефона на клавиатуре ниже.");
			return;
		}
		if (activeMode === "first_time" && phoneDigits.length < 4) {
			setAuthError("Пожалуйста, введите номер телефона для первичной регистрации талона.");
			return;
		}
		onApplyPhysiologicalNorm();
		onOneTouchCheckin();
	};

	const handleConfirmArrival = () => {
		if (phoneDigits.length < 4) {
			setAuthError(
				activeMode === "first_time"
					? "Пожалуйста, введите номер телефона для регистрации первичного визита."
					: "Пожалуйста, введите 4 последние цифры номера мобильного телефона.",
			);
			return;
		}
		onOneTouchCheckin();
	};

	return (
		<div
			className="p-2 sm:p-3.5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft,var(--paper))] mb-1 sm:mb-2"
		>
			{/* 1-Touch Express Norm Button */}
			<DenteButton
				variant="secondary"
				size="lg"
				fullWidth
				multiline
				clinicalAutonomy
				className="selfcheckin-btn-kiosk-express min-h-[44px] sm:min-h-[54px] !h-auto py-1.5 sm:py-2 px-3 mb-1.5 sm:mb-2 !justify-start text-left border-[1.5px] border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-hover,#0f766e)] dark:text-[#5eead4]"
				onClick={handleExpressNormClick}
				data-testid="kiosk-express-norm-btn"
				title="Мгновенный самочекин: соматическая норма + получение талона очереди"
				leftIcon={<CheckCircle2 className="w-5 h-5 shrink-0" />}
			>
				<div className="flex flex-col items-start gap-0.5 text-left min-w-0">
					<span className="font-extrabold text-[14px] leading-snug">
						✓ Чувствую себя хорошо / Соматическая норма
					</span>
					<span className="text-xs opacity-85 font-medium leading-snug">
						Экспресс-чекин и получение талона очереди
					</span>
				</div>
			</DenteButton>

			{/* First-time patient name input */}
			{activeMode === "first_time" && (
				<div className="mb-3">
					<DenteInput
						id="kiosk-first-time-fullname"
						label="Ваше ФИО (для оформления первичного талона)"
						type="text"
						value={patientName}
						onChange={(e) => {
							setPatientName?.(e.target.value);
							setAuthError(null);
						}}
						placeholder="Фамилия Имя Отчество"
						data-testid="kiosk-first-time-name-input"
						className="h-11 rounded-xl text-center text-[15px] font-semibold"
					/>
				</div>
			)}

			{/* 4-Digit Display Input Component */}
			<SelfCheckinPhoneInput
				phoneDigits={phoneDigits}
				onChange={(val) => {
					setPhoneDigits(val);
					setAuthError(null);
				}}
				mode="four_digits"
				titleLabel={activeMode === "first_time" ? "Номер телефона для оформления" : "Введите 4 последние цифры номера телефона"}
			/>

			{/* Reusable Tactile Keypad */}
			<SelfCheckinNumericKeypad
				onDigitPress={onDigitPress}
				onBackspace={onBackspace}
				onClear={onClear}
			/>

			{/* Primary Confirmation CTA Button */}
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				clinicalAutonomy
				onClick={handleConfirmArrival}
				leftIcon={<CheckCircle2 className="w-5 h-5 shrink-0" />}
				title={
					isSubmitting
						? "Регистрация прибытия в клинику..."
						: phoneDigits.length < 4
							? "Введите 4 последние цифры номера телефона для подтверждения прибытия"
							: "Подтвердить прибытие в клинику и получить талон"
				}
				data-testid="one-touch-checkin-btn"
			>
				{isSubmitting ? "Регистрация прибытия..." : "Я в клинике — Получить талон"}
			</DenteButton>

			{/* QR-code check-in button */}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				multiline
				className="mt-1 sm:mt-1.5 max-sm:min-h-[44px] text-[var(--primary-hover,#0f766e)] dark:text-[#5eead4]"
				leftIcon={<Ticket className="w-4 h-4 shrink-0" />}
				onClick={() => {
					if (phoneDigits.length < 4 && !patientName) {
						setAuthError("Пожалуйста, поднесите QR-код из SMS/мессенджера к оптическому сканеру терминала или введите 4 цифры телефона.");
						return;
					}
					onOneTouchCheckin();
				}}
				title="Быстрый чекин по персональному QR-коду"
				data-testid="qr-checkin-btn"
			>
				<span className="hidden sm:inline">Быстрый чекин по QR-коду из приглашения</span>
				<span className="sm:hidden">Чекин по QR-коду</span>
			</DenteButton>
		</div>
	);
});

SelfCheckinExpressCard.displayName = "SelfCheckinExpressCard";
