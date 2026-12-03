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
			style={{
				padding: "12px 14px",
				borderRadius: "16px",
				border: "1px solid var(--line)",
				backgroundColor: "var(--paper-soft, var(--paper))",
				marginBottom: "10px",
			}}
		>
			{/* 1-Touch Express Norm Button */}
			<DenteButton
				variant="secondary"
				size="lg"
				fullWidth
				clinicalAutonomy
				className="selfcheckin-btn-kiosk-express min-h-[60px] !h-auto py-3 px-4 mb-2.5 !justify-start text-left !whitespace-normal [&>span]:flex [&>span]:flex-1 [&>span]:min-w-0 [&>span]:flex-col [&>span]:items-start [&>span]:gap-0.5 [&>span]:whitespace-normal [&>span]:overflow-visible border-[1.5px] border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
				onClick={handleExpressNormClick}
				data-testid="kiosk-express-norm-btn"
				title="Мгновенный самочекин: соматическая норма + получение талона очереди"
				leftIcon={<CheckCircle2 size={24} className="shrink-0" />}
			>
				<span className="font-extrabold text-[15px] leading-snug">
					✓ Чувствую себя хорошо / Соматическая норма
				</span>
				<span className="text-xs opacity-85 font-medium leading-snug">
					Экспресс-чекин и получение талона очереди
				</span>
			</DenteButton>

			{/* First-time patient name input */}
			{activeMode === "first_time" && (
				<div style={{ marginBottom: "12px" }}>
					<label
						htmlFor="kiosk-first-time-fullname"
						style={{
							display: "block",
							fontSize: "12px",
							fontWeight: 600,
							color: "var(--muted)",
							marginBottom: "6px",
							textAlign: "center",
						}}
					>
						Ваше ФИО (для оформления первичного талона)
					</label>
					<input
						id="kiosk-first-time-fullname"
						type="text"
						value={patientName}
						onChange={(e) => {
							setPatientName?.(e.target.value);
							setAuthError(null);
						}}
						placeholder="Фамилия Имя Отчество"
						data-testid="kiosk-first-time-name-input"
						style={{
							width: "100%",
							height: "44px",
							borderRadius: "12px",
							border: "1px solid var(--line)",
							backgroundColor: "var(--paper-card, var(--paper))",
							padding: "0 14px",
							fontSize: "15px",
							color: "var(--ink)",
							textAlign: "center",
							fontWeight: 600,
							outline: "none",
						}}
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
				className="mt-2 text-[var(--primary)]"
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
				Быстрый чекин по QR-коду из приглашения
			</DenteButton>
		</div>
	);
});

SelfCheckinExpressCard.displayName = "SelfCheckinExpressCard";
