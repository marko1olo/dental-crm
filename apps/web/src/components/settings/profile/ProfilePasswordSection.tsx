import { Eye, EyeOff, KeyRound } from "lucide-react";
import type React from "react";
import { DenteButton, DenteInput } from "../../ui";
import { useProfilePasswordUpdate } from "./useProfilePasswordUpdate";

export const ProfilePasswordSection: React.FC = () => {
	const {
		oldPassword, setOldPassword,
		newPassword, setNewPassword,
		confirmPassword, setConfirmPassword,
		showOldPw, setShowOldPw,
		showNewPw, setShowNewPw,
		showConfirmPw, setShowConfirmPw,
		passwordLoading, handleUpdatePassword,
	} = useProfilePasswordUpdate();

	return (
		<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-5 shadow-xs">
			<div className="flex items-center gap-2.5 pb-2.5 border-b border-[var(--line)] mb-3">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<KeyRound size={16} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Смена пароля</h3>
					<p className="text-xs text-[var(--muted)] m-0">Пароль нужен для входа с личных устройств по электронной почте</p>
				</div>
			</div>

			<form onSubmit={handleUpdatePassword} className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
				<div className="md:col-span-2">
					<DenteInput
						label="Текущий пароль"
						type={showOldPw ? "text" : "password"}
						value={oldPassword}
						onChange={(e) => setOldPassword(e.target.value)}
						placeholder="••••••••"
						disabled={passwordLoading}
						rightSlot={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowOldPw((v) => !v)}
								aria-label={showOldPw ? "Скрыть" : "Показать"}
								className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
							>
								{showOldPw ? <EyeOff size={16} /> : <Eye size={16} />}
							</DenteButton>
						}
					/>
				</div>
				<div>
					<DenteInput
						label="Новый пароль"
						type={showNewPw ? "text" : "password"}
						value={newPassword}
						onChange={(e) => setNewPassword(e.target.value)}
						placeholder="Мин. 8 символов"
						disabled={passwordLoading}
						rightSlot={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowNewPw((v) => !v)}
								aria-label={showNewPw ? "Скрыть" : "Показать"}
								className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
							>
								{showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
							</DenteButton>
						}
					/>
				</div>
				<div>
					<DenteInput
						label="Подтвердите пароль"
						type={showConfirmPw ? "text" : "password"}
						value={confirmPassword}
						onChange={(e) => setConfirmPassword(e.target.value)}
						placeholder="Повторите новый пароль"
						disabled={passwordLoading}
						rightSlot={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowConfirmPw((v) => !v)}
								aria-label={showConfirmPw ? "Скрыть" : "Показать"}
								className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
							>
								{showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
							</DenteButton>
						}
					/>
				</div>
				<div className="md:col-span-2 pt-2">
					<DenteButton
						type="submit"
						variant="secondary"
						multiline={true}
						className="max-w-full"
						clinicalAutonomy={false}
						disabled={passwordLoading}
						leftIcon={<KeyRound size={16} />}
					>
						{passwordLoading ? "Сохраняем" : "Обновить пароль"}
					</DenteButton>
				</div>
			</form>
		</section>
	);
};
