import type { StaffProfileExtended } from "@dental/shared";
import { KeyRound, Smartphone } from "lucide-react";
import React, { useState } from "react";
import { actionFailureToast } from "../../../../lib/panelStateText";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";
import { parseStaffMutationPayload } from "../../settingsInviteRoles";

export const MIN_PIN_DIGITS = 4;
export const MAX_PIN_DIGITS = 12;
const TECHNICAL_ERROR_LEAK_RE = /\b(?:HTTP\s*\d{3}|SQL|UUID|JSON|ECONNREFUSED|FastifyError|TypeError|SyntaxError)\b/i;

export function sanitizeStaffPinDraft(raw: string): string {
	return raw.replace(/\D/g, "").slice(0, MAX_PIN_DIGITS);
}

export function isValidStaffPinDraft(pin: string): boolean {
	return pin.length >= MIN_PIN_DIGITS && pin.length <= MAX_PIN_DIGITS && /^\d+$/.test(pin);
}

export function resolveServerPinError(status: number, serverMessage: string | null): string {
	if (serverMessage && /[А-Яа-яЁё]/.test(serverMessage) && !TECHNICAL_ERROR_LEAK_RE.test(serverMessage)) {
		return serverMessage;
	}
	return actionFailureToast("PIN-код не обновлён", status);
}

export async function submitStaffSecurityPinUpdate(params: {
	readonly staffId: string;
	readonly pinCode: string;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly toastText: string }> {
	if (!isValidStaffPinDraft(params.pinCode)) {
		return { ok: false, toastText: "PIN-код должен содержать от 4 до 12 цифр" };
	}
	try {
		const res = await settingsRequestRawResult(
			"POST",
			`/api/settings/staff/${encodeURIComponent(params.staffId)}/credentials`,
			{ pinCode: params.pinCode },
		);
		const outcome = parseStaffMutationPayload(res.status, res.text);
		if (!outcome.ok) {
			return {
				ok: false,
				toastText: resolveServerPinError(outcome.status, outcome.message),
			};
		}
		return { ok: true };
	} catch (err: unknown) {
		clientLogger.warn("[StaffSecurityPinSection] PIN update failed", err);
		return {
			ok: false,
			toastText: actionFailureToast("PIN-код не обновлён", null),
		};
	}
}

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
}

export const StaffSecurityPinSection: React.FC<Props> = ({ staffMember, onSaved }) => {
	const [pinDraft, setPinDraft] = useState("");
	const [isSaving, setIsSaving] = useState(false);

	const isPinLengthValid = isValidStaffPinDraft(pinDraft);

	const handleUpdatePin = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!isPinLengthValid) {
			showToast("PIN-код должен содержать от 4 до 12 цифр", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const result = await submitStaffSecurityPinUpdate({
				staffId: staffMember.id,
				pinCode: pinDraft,
			});
			if (!result.ok) {
				showToast(result.toastText, "error");
				return;
			}
			setPinDraft("");
			showToast("PIN-код для планшета обновлён", "success");
			onSaved?.();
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
				От 4 до 12 цифр для быстрого входа врача и ассистента на планшете у кресла.
			</p>
			<form onSubmit={handleUpdatePin} className="flex gap-2 items-center">
				<div className="w-36 shrink-0">
					<DenteInput
						type="password"
						aria-label="PIN-код для планшета"
						maxLength={MAX_PIN_DIGITS}
						placeholder="4–12 цифр"
						value={pinDraft}
						onChange={(e) => setPinDraft(sanitizeStaffPinDraft(e.target.value))}
						className="text-center tracking-widest"
					/>
				</div>
				<DenteButton
					type="submit"
					variant="secondary"
					clinicalAutonomy={false}
					disabled={isSaving || !isPinLengthValid}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={<KeyRound size={14} />}
				>
					<span>{isSaving ? "Сохраняем" : "Установить PIN"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
