import { Eye, EyeOff, KeyRound } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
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
		<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs">
			<div className="flex items-center gap-3 pb-3 border-b border-[var(--line)] mb-4">
				<div className="w-8 h-8 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<KeyRound size={18} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Смена пароля</h3>
					<p className="text-xs text-[var(--muted)] m-0">Пароль используется для входа в систему с личных устройств по email</p>
				</div>
			</div>

			<form onSubmit={handleUpdatePassword} className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<div className="flex flex-col gap-1.5 md:col-span-2">
					<label className="text-xs font-semibold text-[var(--muted)]">Текущий пароль</label>
					<div className="relative">
						<input
							type={showOldPw ? "text" : "password"}
							value={oldPassword}
							onChange={(e) => setOldPassword(e.target.value)}
							placeholder="••••••••"
							disabled={passwordLoading}
							className="w-full px-3.5 py-2.5 pr-12 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-sm focus:outline-none focus:border-[var(--teal)] transition-all"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowOldPw((v) => !v)}
							aria-label={showOldPw ? "Скрыть" : "Показать"}
							className="!absolute right-1 top-1/2 -translate-y-1/2 !h-7 !min-h-0 !px-1.5 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px]"
						>
							{showOldPw ? <EyeOff size={16} /> : <Eye size={16} />}
						</DenteButton>
					</div>
				</div>
				<div className="flex flex-col gap-1.5">
					<label className="text-xs font-semibold text-[var(--muted)]">Новый пароль</label>
					<div className="relative">
						<input
							type={showNewPw ? "text" : "password"}
							value={newPassword}
							onChange={(e) => setNewPassword(e.target.value)}
							placeholder="Мин. 8 символов"
							disabled={passwordLoading}
							className="w-full px-3.5 py-2.5 pr-12 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-sm focus:outline-none focus:border-[var(--teal)] transition-all"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowNewPw((v) => !v)}
							aria-label={showNewPw ? "Скрыть" : "Показать"}
							className="!absolute right-1 top-1/2 -translate-y-1/2 !h-7 !min-h-0 !px-1.5 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px]"
						>
							{showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
						</DenteButton>
					</div>
				</div>
				<div className="flex flex-col gap-1.5">
					<label className="text-xs font-semibold text-[var(--muted)]">Подтвердите пароль</label>
					<div className="relative">
						<input
							type={showConfirmPw ? "text" : "password"}
							value={confirmPassword}
							onChange={(e) => setConfirmPassword(e.target.value)}
							placeholder="Повторите новый пароль"
							disabled={passwordLoading}
							className="w-full px-3.5 py-2.5 pr-12 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-sm focus:outline-none focus:border-[var(--teal)] transition-all"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowConfirmPw((v) => !v)}
							aria-label={showConfirmPw ? "Скрыть" : "Показать"}
							className="!absolute right-1 top-1/2 -translate-y-1/2 !h-7 !min-h-0 !px-1.5 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px]"
						>
							{showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
						</DenteButton>
					</div>
				</div>
				<div className="md:col-span-2 pt-2">
					<DenteButton
						type="submit"
						variant="primary"
						clinicalAutonomy={false}
						disabled={passwordLoading}
						leftIcon={<KeyRound size={16} />}
					>
						{passwordLoading ? "Сохранение..." : "Обновить пароль"}
					</DenteButton>
				</div>
			</form>
		</section>
	);
};
