import { evaluatePasswordEntropy, type StaffProfileExtended } from "@dental/shared";
import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { actionFailureToast } from "../../../../lib/panelStateText";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	evaluateStaffPasswordApi,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";
import { parseStaffMutationPayload } from "../../settingsInviteRoles";

const TECHNICAL_ERROR_LEAK_RE = /\b(?:HTTP\s*\d{3}|SQL|UUID|JSON|ECONNREFUSED|FastifyError|TypeError|SyntaxError)\b/i;

export function resolveServerPasswordError(status: number, serverMessage: string | null): string {
	if (serverMessage && /[А-Яа-яЁё]/.test(serverMessage) && !TECHNICAL_ERROR_LEAK_RE.test(serverMessage)) {
		return serverMessage;
	}
	return actionFailureToast("Пароль не обновлён", status);
}

export async function submitStaffSecurityPasswordUpdate(params: {
	readonly staffId: string;
	readonly password: string;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly toastText: string }> {
	try {
		const res = await settingsRequestRawResult(
			"POST",
			`/api/settings/staff/${encodeURIComponent(params.staffId)}/credentials`,
			{ password: params.password },
		);
		const outcome = parseStaffMutationPayload(res.status, res.text);
		if (!outcome.ok) {
			return {
				ok: false,
				toastText: resolveServerPasswordError(outcome.status, outcome.message),
			};
		}
		return { ok: true };
	} catch (err: unknown) {
		clientLogger.warn("[StaffSecurityPasswordSection] Password update failed", err);
		return {
			ok: false,
			toastText: actionFailureToast("Пароль не обновлён", null),
		};
	}
}

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
}

export const StaffSecurityPasswordSection: React.FC<Props> = ({ staffMember, onSaved }) => {
	const [passwordDraft, setPasswordDraft] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [serverEval, setServerEval] = useState<{
		readonly scorePercent: number;
		readonly labelRu: string;
		readonly effectiveEntropyBits: number;
	} | null>(null);

	const localEntropy = useMemo(() => evaluatePasswordEntropy(passwordDraft), [passwordDraft]);

	useEffect(() => {
		if (passwordDraft.length < 4) {
			setServerEval(null);
			return;
		}
		const controller = new AbortController();
		const timer = setTimeout(() => {
			void evaluateStaffPasswordApi(passwordDraft, { signal: controller.signal })
				.then((res) => {
					if (controller.signal.aborted) return;
					const scorePercent =
						typeof res.scorePercent === "number" ? res.scorePercent : localEntropy.scorePercent;
					const labelRu =
						typeof res.labelRu === "string" && res.labelRu.trim()
							? res.labelRu
							: localEntropy.labelRu;
					const effectiveEntropyBits =
						typeof res.effectiveEntropyBits === "number"
							? res.effectiveEntropyBits
							: localEntropy.effectiveEntropyBits;
					setServerEval({ scorePercent, labelRu, effectiveEntropyBits });
				})
				.catch((err: unknown) => {
					if (controller.signal.aborted) return;
					if (err instanceof DOMException && err.name === "AbortError") return;
					clientLogger.warn("[StaffSecurityPasswordSection] Server password evaluation skipped", err, {
						module: "StaffSecurityPasswordSection",
					});
					setServerEval(null);
				});
		}, 280);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [passwordDraft, localEntropy.scorePercent, localEntropy.labelRu, localEntropy.effectiveEntropyBits]);

	const entropy = serverEval ?? localEntropy;

	const handleUpdatePassword = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!passwordDraft) {
			showToast("Введите новый пароль", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const result = await submitStaffSecurityPasswordUpdate({
				staffId: staffMember.id,
				password: passwordDraft,
			});
			if (!result.ok) {
				showToast(result.toastText, "error");
				return;
			}
			setPasswordDraft("");
			showToast("Пароль обновлён — старый пароль больше не работает", "success");
			onSaved?.();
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
					<span>{isSaving ? "Сохраняем" : "Сменить пароль"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
