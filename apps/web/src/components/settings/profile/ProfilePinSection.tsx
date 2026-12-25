import { Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { updateMyPinApi } from "../../../services/authApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput } from "../../ui";
import { DenteSegmented } from "../../ui/DenteSegmented";

export type PinConfirmMethod = "old_pin" | "password";

export const PROFILE_MIN_PIN_DIGITS = 4;
export const PROFILE_MAX_PIN_DIGITS = 12;

export function sanitizeProfilePinInput(raw: string): string {
	return raw.replace(/\D/g, "").slice(0, PROFILE_MAX_PIN_DIGITS);
}

export function isValidProfilePin(pin: string): boolean {
	return (
		pin.length >= PROFILE_MIN_PIN_DIGITS &&
		pin.length <= PROFILE_MAX_PIN_DIGITS &&
		/^\d+$/.test(pin)
	);
}

export interface ProfilePinSectionProps {
	readonly defaultConfirmMethod?: PinConfirmMethod | undefined;
	readonly onSaved?: (() => void) | undefined;
}

export const ProfilePinSection: React.FC<ProfilePinSectionProps> = ({
	defaultConfirmMethod = "old_pin",
	onSaved,
}) => {
	const [confirmMethod, setConfirmMethod] = useState<PinConfirmMethod>(defaultConfirmMethod);
	const [oldPin, setOldPin] = useState("");
	const [currentPassword, setCurrentPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [newPin, setNewPin] = useState("");
	const [confirmPin, setConfirmPin] = useState("");
	const [pinLoading, setPinLoading] = useState(false);

	const handleUpdatePin = async (e: React.FormEvent) => {
		e.preventDefault();
		const hasVerification =
			confirmMethod === "password"
				? currentPassword.trim().length > 0
				: oldPin.trim().length > 0;
		if (!hasVerification || !newPin || !confirmPin) {
			showToast(
				confirmMethod === "password"
					? "Введите пароль от входа и новый PIN-код"
					: "Введите текущий и новый PIN-код",
				"warning",
			);
			return;
		}
		if (newPin !== confirmPin) {
			showToast("Новые PIN-коды не совпадают", "error");
			return;
		}
		if (!isValidProfilePin(newPin)) {
			showToast("PIN-код должен содержать от 4 до 12 цифр", "warning");
			return;
		}

		setPinLoading(true);
		try {
			await updateMyPinApi({
				newPin,
				...(confirmMethod === "password"
					? { currentPassword }
					: { oldPin }),
			});
			showToast(
				"PIN-код обновлён. Текущая сессия сохранена, на планшете входите новым кодом.",
				"success",
			);
			setOldPin("");
			setCurrentPassword("");
			setNewPin("");
			setConfirmPin("");
			onSaved?.();
		} catch (err: unknown) {
			logger.error("[мой профиль] смена PIN не выполнена", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: actionFailureToast("PIN-код не изменён", err instanceof HttpResponseError ? err.status : null);
			showToast(msg, "error");
		} finally {
			setPinLoading(false);
		}
	};

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs space-y-4"
			data-testid="profile-pin-section"
		>
			<div className="flex items-center gap-3 pb-3 border-b border-[var(--line)]">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<ShieldCheck size={18} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Защитный PIN-код</h3>
					<p className="text-xs text-[var(--muted)] m-0">
						От 4 до 12 цифр для быстрого входа на общем планшете или компьютере в кабинете
					</p>
				</div>
			</div>

			<div className="space-y-1.5">
				<span className="block text-xs font-medium text-[var(--ink-muted)]">
					Способ подтверждения
				</span>
				<DenteSegmented
					ariaLabel="Способ подтверждения смены PIN-кода"
					size="sm"
					value={confirmMethod}
					onChange={(val) => {
						if (val === "old_pin" || val === "password") {
							setConfirmMethod(val);
						}
					}}
					options={[
						{ value: "old_pin", label: "Текущий PIN-код" },
						{ value: "password", label: "Пароль от входа" },
					]}
				/>
				<p className="text-[11px] text-[var(--muted)] m-0">
					{confirmMethod === "password"
						? "Подходит, если PIN ещё не задан или вы его забыли."
						: "Введите действующий PIN, чтобы задать новый."}
				</p>
			</div>

			<form className="grid grid-cols-1 md:grid-cols-2 gap-4" onSubmit={handleUpdatePin}>
				<div className="md:col-span-2">
					{confirmMethod === "password" ? (
						<DenteInput
							type={showPassword ? "text" : "password"}
							label="Текущий пароль от входа"
							value={currentPassword}
							onChange={(e) => setCurrentPassword(e.target.value)}
							placeholder="Введите ваш пароль"
							disabled={pinLoading}
							autoComplete="current-password"
							data-testid="input-profile-pin-current-password"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowPassword((v) => !v)}
									aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
									className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
								>
									{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
								</DenteButton>
							}
						/>
					) : (
						<DenteInput
							type="password"
							inputMode="numeric"
							label="Текущий PIN-код"
							value={oldPin}
							onChange={(e) => setOldPin(sanitizeProfilePinInput(e.target.value))}
							placeholder="4–12 цифр"
							maxLength={PROFILE_MAX_PIN_DIGITS}
							disabled={pinLoading}
							autoComplete="off"
							data-testid="input-profile-pin-old"
							className="tracking-widest font-mono"
						/>
					)}
				</div>

				<DenteInput
					type="password"
					inputMode="numeric"
					label="Новый PIN-код (4–12 цифр)"
					value={newPin}
					onChange={(e) => setNewPin(sanitizeProfilePinInput(e.target.value))}
					placeholder="4–12 цифр"
					maxLength={PROFILE_MAX_PIN_DIGITS}
					disabled={pinLoading}
					autoComplete="new-password"
					data-testid="input-profile-pin-new"
					className="tracking-widest font-mono"
				/>
				<DenteInput
					type="password"
					inputMode="numeric"
					label="Повторите новый PIN-код"
					value={confirmPin}
					onChange={(e) => setConfirmPin(sanitizeProfilePinInput(e.target.value))}
					placeholder="Повторите цифры"
					maxLength={PROFILE_MAX_PIN_DIGITS}
					disabled={pinLoading}
					autoComplete="new-password"
					data-testid="input-profile-pin-confirm"
					error={confirmPin && newPin !== confirmPin ? "PIN-коды не совпадают" : undefined}
					className="tracking-widest font-mono"
				/>
				<div className="md:col-span-2 pt-1 flex flex-wrap items-center justify-between gap-2">
					<DenteButton
						type="submit"
						variant="secondary"
						multiline={true}
						className="max-w-full max-md:min-h-[44px] max-md:h-11"
						clinicalAutonomy={true}
						loading={pinLoading}
						leftIcon={confirmMethod === "password" ? <KeyRound size={16} /> : <ShieldCheck size={16} />}
						data-testid="btn-profile-pin-submit"
					>
						{pinLoading ? "Сохраняем" : "Сохранить PIN-код"}
					</DenteButton>
				</div>
			</form>
		</section>
	);
};
