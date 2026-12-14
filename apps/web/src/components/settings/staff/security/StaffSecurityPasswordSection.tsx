import { evaluatePasswordEntropy, type StaffProfileExtended } from "@dental/shared";
import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import React, { useMemo, useState } from "react";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
}

export const StaffSecurityPasswordSection: React.FC<Props> = ({ staffMember, onSaved }) => {
	const [passwordDraft, setPasswordDraft] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [isSaving, setIsSaving] = useState(false);

	const entropy = useMemo(() => evaluatePasswordEntropy(passwordDraft), [passwordDraft]);

	const handleUpdatePassword = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!passwordDraft) {
			showToast("Введите новый пароль", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const res = await settingsRequestRawResult(
				"POST",
				`/api/settings/staff/${encodeURIComponent(staffMember.id)}/credentials`,
				{ password: passwordDraft },
			);
			if (!res.ok) {
				showToast("Не удалось обновить пароль", "error");
				return;
			}
			setPasswordDraft("");
			showToast("Пароль успешно обновлён", "success");
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityPasswordSection] Password update failed", err);
			showToast("Ошибка соединения с сервером", "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="p-4 border border-[var(--line)] rounded-xl bg-[var(--paper)] space-y-3">
			<div className="flex items-center gap-2">
				<Lock size={16} className="text-[var(--teal)]" />
				<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">Пароль для входа</h5>
			</div>
			<form onSubmit={handleUpdatePassword} className="space-y-2">
				<div className="relative">
					<DenteInput
						type={showPassword ? "text" : "password"}
						aria-label="Новый надёжный пароль"
						placeholder="Новый надёжный пароль"
						value={passwordDraft}
						onChange={(e) => setPasswordDraft(e.target.value)}
						className="pr-10"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setShowPassword(!showPassword)}
						aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
						className="!absolute right-1.5 top-1/2 -translate-y-1/2 !h-7 !min-h-0 !px-1.5"
					>
						{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
					</DenteButton>
				</div>
				{passwordDraft && (
					<div className="text-[11px] text-[var(--muted)] flex items-center justify-between">
						<span>Надёжность: {entropy.scorePercent >= 60 ? "Высокая" : "Средняя / Слабая"} ({entropy.labelRu})</span>
						<span>{entropy.effectiveEntropyBits} бит</span>
					</div>
				)}
				<DenteButton
					type="submit"
					variant="secondary"
					clinicalAutonomy={false}
					disabled={isSaving || !passwordDraft}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={<ShieldCheck size={14} />}
				>
					<span>{isSaving ? "Сохранение..." : "Сменить пароль"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
