import { evaluatePasswordEntropy, type StaffProfileExtended } from "@dental/shared";
import { Check, Copy, Eye, EyeOff, Link2, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../../lib/panelStateText";
import {
	issueStaffRecoveryLinkApi,
	type StaffRecoveryLinkResult,
} from "../../../../services/authApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	evaluateStaffPasswordApi,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard, DenteButton, DenteCheckbox, DenteInput } from "../../../ui";
import { formatSessionTimestampInClinicTz } from "../../profile/ProfileSessionsSection";
import { parseStaffMutationPayload } from "../../settingsInviteRoles";

const UPPER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER_CHARS = "abcdefghijkmnopqrstuvwxyz";
const DIGIT_CHARS = "23456789";
const ALL_PASSWORD_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}`;

function nextCryptoIndex(maxExclusive: number): number {
	if (maxExclusive <= 1) return 0;
	const buf = new Uint32Array(1);
	const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
	for (;;) {
		crypto.getRandomValues(buf);
		const value = buf[0] ?? 0;
		if (value < limit) return value % maxExclusive;
	}
}

/**
 * Генерирует криптостойкий 12-символьный временный пароль без путаных символов (`0/O/l/1/I`),
 * гарантируя наличие заглавных, строчных букв и цифр.
 */
export function generateStrongTemporaryPassword(length = 12): string {
	const safeLen = Math.max(12, Math.min(24, Math.trunc(length)));
	const chars: string[] = [
		UPPER_CHARS[nextCryptoIndex(UPPER_CHARS.length)] ?? "A",
		LOWER_CHARS[nextCryptoIndex(LOWER_CHARS.length)] ?? "a",
		DIGIT_CHARS[nextCryptoIndex(DIGIT_CHARS.length)] ?? "7",
		UPPER_CHARS[nextCryptoIndex(UPPER_CHARS.length)] ?? "K",
		LOWER_CHARS[nextCryptoIndex(LOWER_CHARS.length)] ?? "m",
		DIGIT_CHARS[nextCryptoIndex(DIGIT_CHARS.length)] ?? "4",
	];
	while (chars.length < safeLen) {
		chars.push(ALL_PASSWORD_CHARS[nextCryptoIndex(ALL_PASSWORD_CHARS.length)] ?? "x");
	}
	for (let i = chars.length - 1; i > 0; i -= 1) {
		const j = nextCryptoIndex(i + 1);
		const tmp = chars[i];
		chars[i] = chars[j] ?? "";
		chars[j] = tmp ?? "";
	}
	return chars.join("");
}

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
	readonly requirePasswordChange?: boolean | undefined;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly toastText: string }> {
	try {
		const res = await settingsRequestRawResult(
			"POST",
			`/api/settings/staff/${encodeURIComponent(params.staffId)}/credentials`,
			{
				password: params.password,
				...(params.requirePasswordChange !== undefined
					? { requirePasswordChange: params.requirePasswordChange }
					: {}),
			},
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
	clinicTimezone?: string | null | undefined;
}

export const StaffSecurityPasswordSection: React.FC<Props> = ({
	staffMember,
	onSaved,
	clinicTimezone,
}) => {
	const [passwordDraft, setPasswordDraft] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [copied, setCopied] = useState(false);
	const [isGeneratedDraft, setIsGeneratedDraft] = useState(false);
	const [requirePasswordChange, setRequirePasswordChange] = useState(false);
	const [issuingLink, setIssuingLink] = useState(false);
	const [recoveryLink, setRecoveryLink] = useState<StaffRecoveryLinkResult | null>(null);
	const [linkCopied, setLinkCopied] = useState(false);
	const [serverEval, setServerEval] = useState<{
		readonly scorePercent: number;
		readonly labelRu: string;
	} | null>(null);

	const handleGeneratePassword = () => {
		const generated = generateStrongTemporaryPassword(12);
		setPasswordDraft(generated);
		setShowPassword(true);
		setCopied(false);
		setIsGeneratedDraft(true);
		setRequirePasswordChange(true);
	};

	const handleIssueRecoveryLink = async () => {
		setIssuingLink(true);
		setLinkCopied(false);
		try {
			const res = await issueStaffRecoveryLinkApi(staffMember.id);
			setRecoveryLink(res);
			showToast(
				"Одноразовая ссылка создана — она действует 15 минут",
				"success",
			);
		} catch (err: unknown) {
			clientLogger.warn("[StaffSecurityPasswordSection] Recovery link issue failed", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: actionFailureToast("Не удалось выдать ссылку сброса", null);
			showToast(msg, "error");
		} finally {
			setIssuingLink(false);
		}
	};

	const handleCopyRecoveryLink = async () => {
		if (!recoveryLink) return;
		const origin =
			typeof window !== "undefined" && window.location?.origin
				? window.location.origin
				: "";
		const fullUrl = origin ? `${origin}/${recoveryLink.recoveryPath}` : recoveryLink.recoveryPath;
		const ok = await copyToClinicClipboard(fullUrl);
		if (ok) {
			setLinkCopied(true);
			showToast("Одноразовая ссылка скопирована", "success");
		} else {
			showToast("Не удалось скопировать ссылку автоматически", "warning");
		}
	};

	const handleCopyPassword = async () => {
		if (!passwordDraft) return;
		const ok = await copyToClinicClipboard(passwordDraft);
		if (ok) {
			setCopied(true);
			showToast("Временный пароль скопирован — передайте его сотруднику", "success");
		} else {
			showToast("Не удалось скопировать пароль автоматически — выделите текст в поле", "warning");
		}
	};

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
					setServerEval({ scorePercent, labelRu });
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
	}, [passwordDraft, localEntropy.scorePercent, localEntropy.labelRu]);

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
				requirePasswordChange,
			});
			if (!result.ok) {
				showToast(result.toastText, "error");
				return;
			}
			setPasswordDraft("");
			setIsGeneratedDraft(false);
			setRequirePasswordChange(false);
			setCopied(false);
			showToast("Пароль обновлён — старый пароль больше не работает", "success");
			onSaved?.();
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="p-4 border border-[var(--line)] rounded-xl bg-[var(--paper)] space-y-3">
			<div className="flex items-center gap-2">
				<Lock size={16} className="text-[var(--teal-text)]" />
				<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">Пароль для входа</h5>
			</div>
			<form onSubmit={handleUpdatePassword} className="space-y-2">
				<div className="relative">
					<DenteInput
						type={showPassword ? "text" : "password"}
						aria-label="Новый надёжный пароль"
						placeholder="Новый надёжный пароль"
						value={passwordDraft}
						onChange={(e) => {
							setPasswordDraft(e.target.value);
							setIsGeneratedDraft(false);
						}}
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
					<div className="space-y-1">
						<div className="text-xs text-[var(--muted)] flex items-center justify-between gap-2">
							<span className="min-w-0 break-words">Стойкость: {entropy.labelRu}</span>
						</div>
						<div className="h-1.5 w-full rounded-full bg-[var(--paper-soft)] overflow-hidden">
							<div
								className="h-full rounded-full bg-[var(--primary)] transition-all"
								style={{ width: `${Math.max(8, Math.min(100, entropy.scorePercent))}%` }}
							/>
						</div>
					</div>
				)}
				{passwordDraft ? (
					<DenteCheckbox
						checked={requirePasswordChange}
						onCheckedChange={setRequirePasswordChange}
						label="Попросить сотрудника сменить пароль при входе"
						data-testid="checkbox-require-password-change"
					/>
				) : null}
				{isGeneratedDraft && passwordDraft ? (
					<p
						className="m-0 text-xs text-[var(--warn-fg,var(--amber-fg,#b45309))] bg-[var(--warn-bg,var(--paper-soft))] border border-[var(--line)] rounded-lg px-2.5 py-1.5"
						data-testid="staff-security-generated-unsaved-hint"
					>
						Новый пароль пока не применён — нажмите «Сменить пароль», иначе вход по нему не сработает.
					</p>
				) : null}
				<div className="flex flex-wrap items-center gap-2 pt-0.5">
					<DenteButton
						type="submit"
						variant="secondary"
						multiline={true}
						clinicalAutonomy={true}
						loading={isSaving}
						disabled={isSaving || !passwordDraft}
						className="min-h-[44px] sm:min-h-[36px] max-sm:w-full"
						leftIcon={<ShieldCheck size={14} />}
						data-testid="btn-staff-security-save-password"
					>
						<span>{isSaving ? "Сохраняем" : "Сменить пароль"}</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline={true}
						disabled={isSaving}
						onClick={handleGeneratePassword}
						className="min-h-[44px] sm:min-h-[36px] max-sm:w-full"
						leftIcon={<RefreshCw size={14} />}
						data-testid="btn-staff-security-generate-password"
					>
						Сгенерировать пароль
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline={true}
						loading={issuingLink}
						disabled={isSaving || issuingLink}
						onClick={() => void handleIssueRecoveryLink()}
						className="min-h-[44px] sm:min-h-[36px] max-sm:w-full"
						leftIcon={<Link2 size={14} />}
						data-testid="btn-staff-security-issue-recovery-link"
					>
						Ссылка для входа на 15 мин
					</DenteButton>
					{passwordDraft ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							multiline={true}
							onClick={() => void handleCopyPassword()}
							className="min-h-[44px] sm:min-h-[36px] max-sm:w-full"
							leftIcon={copied ? <Check size={14} /> : <Copy size={14} />}
							data-testid="btn-staff-security-copy-password"
						>
							{copied ? "Скопировано" : "Скопировать"}
						</DenteButton>
					) : null}
				</div>
				{recoveryLink ? (
					<div
						className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3 space-y-2"
						data-testid="staff-security-recovery-link-box"
					>
						<div className="text-xs text-[var(--ink)] font-medium">
							Одноразовая ссылка для {recoveryLink.targetStaffName}
						</div>
						<div className="text-[11px] text-[var(--muted)]">
							Действует до {formatSessionTimestampInClinicTz(recoveryLink.expiresAt, clinicTimezone)}. После использования перестанет работать.
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleCopyRecoveryLink()}
								leftIcon={linkCopied ? <Check size={14} /> : <Copy size={14} />}
								className="min-h-[44px] sm:min-h-[32px]"
								data-testid="btn-staff-security-copy-recovery-link"
							>
								{linkCopied ? "Ссылка скопирована" : "Скопировать ссылку"}
							</DenteButton>
						</div>
					</div>
				) : null}
			</form>
		</div>
	);
};
