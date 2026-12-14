import { ShieldCheck } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { actionFailureToast } from "../../../lib/panelStateText";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput } from "../../ui";
import { parseStaffMutationPayload } from "../settingsInviteRoles";

export const ProfilePinSection: React.FC = () => {
	const [oldPin, setOldPin] = useState("");
	const [newPin, setNewPin] = useState("");
	const [confirmPin, setConfirmPin] = useState("");
	const [pinLoading, setPinLoading] = useState(false);

	const handleUpdatePin = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!oldPin || !newPin || !confirmPin) {
			showToast("Заполните все поля PIN-кода", "warning");
			return;
		}
		if (newPin !== confirmPin) {
			showToast("PIN-коды не совпадают", "error");
			return;
		}
		if (!/^\d{4}$/.test(newPin)) {
			showToast("PIN-код — 4 цифры", "warning");
			return;
		}

		setPinLoading(true);
		try {
			const r = await settingsRequestRawResult("POST", "/api/auth/user/update-pin", {
				oldPin,
				newPin,
			});
			const outcome = parseStaffMutationPayload(r.status, r.text);
			if (!outcome.ok) {
				logger.error("[мой профиль] PIN не изменён, ответ", outcome.status);
				showToast(outcome.message ?? actionFailureToast("PIN-код не изменён", outcome.status), "error");
				return;
			}
			showToast("PIN-код изменён. На планшете клиники входите уже новым.", "success");
			setOldPin("");
			setNewPin("");
			setConfirmPin("");
		} catch (err) {
			logger.error("[мой профиль] смена PIN не дошла до сервера", err);
			showToast(actionFailureToast("PIN-код не изменён", null), "error");
		} finally {
			setPinLoading(false);
		}
	};

	return (
		<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs">
			<div className="flex items-center gap-3 pb-3 border-b border-[var(--line)] mb-4">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<ShieldCheck size={18} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Защитный PIN-код</h3>
					<p className="text-xs text-[var(--muted)] m-0">Для быстрого разблокирования экрана при отсутствии на рабочем месте</p>
				</div>
			</div>

			<form className="grid grid-cols-1 md:grid-cols-2 gap-4" onSubmit={handleUpdatePin}>
				<DenteInput
					type="password"
					label="Новый PIN (4 цифры)"
					value={newPin}
					onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
					placeholder="••••"
					maxLength={4}
					disabled={pinLoading}
					className="text-center text-lg font-bold tracking-[8px]"
				/>
				<DenteInput
					type="password"
					label="Подтвердите PIN"
					value={confirmPin}
					onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
					placeholder="••••"
					maxLength={4}
					disabled={pinLoading}
					error={confirmPin && newPin !== confirmPin ? "PIN-коды не совпадают" : undefined}
					className="text-center text-lg font-bold tracking-[8px]"
				/>
				<div className="md:col-span-2 pt-2">
					<DenteButton
						type="submit"
						variant="secondary"
						multiline={true}
						className="max-w-full"
						clinicalAutonomy={false}
						disabled={pinLoading}
						leftIcon={<ShieldCheck size={16} />}
					>
						{pinLoading ? "Сохранение..." : "Сохранить PIN-код"}
					</DenteButton>
				</div>
			</form>
		</section>
	);
};
