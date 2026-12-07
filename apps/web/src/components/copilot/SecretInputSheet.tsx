/**
 * @file SecretInputSheet.tsx
 * @description Защищённая форма прямого ввода ключей и токенов в зашифрованное хранилище клиники
 * (по триггеру request_secret_input). Секрет никогда не попадает в чат ассистента и журнал.
 *
 * Инварианты: ResponsiveModalSurface (1 [X], BottomSheet на мобильном), 1 Primary CTA (#0d9488),
 * Reset draft при закрытии (Zero-Leak Draft), 0 dev-jargon (8zg), 0 silent catch.
 */

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";
import { denteQueryClient } from "../../lib/queryClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { saveSecretDirectToVault } from "./client/c1c4ConfiguratorApi";

export interface SecretInputPromptPayload {
	readonly secretKey: string;
	readonly providerGroup: string;
	readonly labelRu: string;
	readonly messageRu?: string | undefined;
	readonly allowedEgressHosts?: ReadonlyArray<string> | undefined;
	readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
	readonly scopeId?: string | undefined;
}

export interface SecretInputSheetProps {
	readonly open: boolean;
	readonly prompt: SecretInputPromptPayload | null;
	readonly apiBaseUrl?: string | null | undefined;
	readonly onClose: () => void;
	readonly onSaved?: ((result: {
		readonly secretKey: string;
		readonly maskedHint: string | null;
	}) => void) | undefined;
}

export const SecretInputSheet: React.FC<SecretInputSheetProps> = ({
	open,
	prompt,
	apiBaseUrl,
	onClose,
	onSaved,
}) => {
	const [plaintextValue, setPlaintextValue] = useState("");
	const [showSecret, setShowSecret] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const resetDraft = useCallback(() => {
		setPlaintextValue("");
		setShowSecret(false);
		setIsSaving(false);
		setErrorMessage(null);
	}, []);

	useEffect(() => {
		if (!open) {
			resetDraft();
		}
	}, [open, resetDraft]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [onClose, resetDraft]);

	const handleSave = useCallback(async () => {
		if (!prompt) {
			return;
		}
		const trimmed = plaintextValue.trim();
		if (trimmed.length === 0) {
			setErrorMessage("Введите секретный ключ или токен перед сохранением.");
			return;
		}

		setIsSaving(true);
		setErrorMessage(null);
		try {
			const saved = await saveSecretDirectToVault(
				{
					secretKey: prompt.secretKey,
					providerGroup: prompt.providerGroup,
					plaintextValue: trimmed,
					scopeType: prompt.scopeType ?? "org",
					...(prompt.scopeId ? { scopeId: prompt.scopeId } : {}),
					reason: `Прямой защищённый ввод ключа «${prompt.labelRu}»`,
				},
				apiBaseUrl,
			);
			void denteQueryClient.invalidateQueries({ queryKey: ["settings", "secrets"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["clinic"] });
			resetDraft();
			onSaved?.({
				secretKey: saved.secretKey,
				maskedHint: saved.maskedHint,
			});
			onClose();
		} catch (err: unknown) {
			clientLogger.warn("[SecretInputSheet] saveSecretDirectToVault failed:", err);
			setErrorMessage(
				err instanceof Error && err.message
					? err.message
					: "Не удалось сохранить ключ в защищённое хранилище клиники.",
			);
			setIsSaving(false);
		}
	}, [apiBaseUrl, onClose, onSaved, plaintextValue, prompt, resetDraft]);

	if (!open || !prompt) {
		return null;
	}

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleClose}
			title={prompt.labelRu || "Защищённый ввод ключа"}
			subtitle="Прямая запись в зашифрованный сейф клиники"
			size="md"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Сохранить в сейф",
				onClick: () => void handleSave(),
				loading: isSaving,
				variant: "primary",
			}}
			dirty={plaintextValue.trim().length > 0}
			testId="secret-input-sheet"
		>
			<div className="space-y-4">
				<div className="rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/8 p-3.5 flex items-start gap-3">
					<ShieldCheck className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" aria-hidden="true" />
					<div className="text-xs text-[var(--ink)] space-y-1 leading-relaxed">
						<div className="font-semibold">Секрет не попадёт в переписку с ассистентом</div>
						<p className="text-[var(--ink-muted)] m-0">
							{prompt.messageRu ||
								"Введённое значение шифруется сразу на сервере клиники и используется только для подключения выбранного сервиса."}
						</p>
					</div>
				</div>

				<div className="space-y-1.5">
					<label
						htmlFor="dente-secret-vault-input"
						className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5"
					>
						<KeyRound className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
						<span>Ключ доступа или токен</span>
					</label>
					<div className="flex items-center gap-2">
						<input
							id="dente-secret-vault-input"
							type={showSecret ? "text" : "password"}
							value={plaintextValue}
							onChange={(e) => {
								setPlaintextValue(e.target.value);
								if (errorMessage) {
									setErrorMessage(null);
								}
							}}
							autoComplete="off"
							spellCheck={false}
							placeholder="Вставьте секретный ключ или пароль интеграции"
							data-testid="secret-input-sheet-field"
							className="flex-1 min-w-0 h-11 md:h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/40"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => setShowSecret((prev) => !prev)}
							aria-label={showSecret ? "Скрыть значение ключа" : "Показать значение ключа"}
							className="max-md:min-h-[44px]"
							leftIcon={
								showSecret ? (
									<EyeOff className="w-4 h-4 shrink-0" aria-hidden="true" />
								) : (
									<Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
								)
							}
						>
							<span>{showSecret ? "Скрыть" : "Показать"}</span>
						</DenteButton>
					</div>
				</div>

				{prompt.allowedEgressHosts && prompt.allowedEgressHosts.length > 0 ? (
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)] flex items-start gap-2">
						<Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
						<div>
							<span className="font-medium text-[var(--ink)]">Разрешённые адреса: </span>
							<span>{prompt.allowedEgressHosts.join(", ")}</span>
						</div>
					</div>
				) : null}

				{errorMessage ? (
					<div
						role="alert"
						data-testid="secret-input-sheet-error"
						className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)] flex items-center gap-2"
					>
						<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span>{errorMessage}</span>
					</div>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
