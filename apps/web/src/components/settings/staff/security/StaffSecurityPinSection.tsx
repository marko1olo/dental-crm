import type { StaffProfileExtended } from "@dental/shared";
import { KeyRound, Smartphone } from "lucide-react";
import React, { useState } from "react";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
}

export const StaffSecurityPinSection: React.FC<Props> = ({ staffMember, onSaved }) => {
	const [pinDraft, setPinDraft] = useState("");
	const [isSaving, setIsSaving] = useState(false);

	const handleUpdatePin = async (e: React.FormEvent) => {
		e.preventDefault();
		if (pinDraft.length !== 4) {
			showToast("PIN-код должен содержать 4 цифры", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const res = await settingsRequestRawResult(
				"POST",
				`/api/settings/staff/${encodeURIComponent(staffMember.id)}/credentials`,
				{ pinCode: pinDraft },
			);
			if (!res.ok) {
				showToast("Не удалось обновить PIN-код", "error");
				return;
			}
			setPinDraft("");
			showToast("PIN-код для планшета обновлён", "success");
			onSaved?.();
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityPinSection] PIN update failed", err);
			showToast("Ошибка связи с сервером", "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="p-4 border border-[var(--line)] rounded-xl bg-[var(--paper)] space-y-3">
			<div className="flex items-center gap-2">
				<Smartphone size={16} className="text-[var(--teal)]" />
				<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">PIN-код для планшета у кресла</h5>
			</div>
			<p className="text-xs text-[var(--muted)] m-0">
				4-значный код для мгновенной авторизации врача и ассистента в планшетном интерфейсе.
			</p>
			<form onSubmit={handleUpdatePin} className="flex gap-2 items-center">
				<div className="w-24 shrink-0">
					<DenteInput
						type="password"
						aria-label="PIN-код для планшета"
						maxLength={4}
						placeholder="••••"
						value={pinDraft}
						onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ""))}
						className="text-center tracking-widest"
					/>
				</div>
				<DenteButton
					type="submit"
					variant="secondary"
					clinicalAutonomy={false}
					disabled={isSaving || pinDraft.length !== 4}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={<KeyRound size={14} />}
				>
					<span>{isSaving ? "Сохранение..." : "Установить PIN"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
