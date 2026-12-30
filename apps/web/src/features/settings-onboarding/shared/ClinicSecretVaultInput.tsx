import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, Trash2 } from "lucide-react";
import React, { useMemo, useState } from "react";
import { showToast } from "../../../components/GlobalToast";
import { DenteBadge, DenteButton, DenteInput } from "../../../components/ui";
import {
	useClinicSecretVault,
	type SecretProviderGroup,
} from "./connectionTesterApi";

export interface ClinicSecretVaultInputProps {
	readonly secretKey: string;
	readonly providerGroup: SecretProviderGroup;
	readonly label: string;
	readonly description?: string | undefined;
	readonly placeholder?: string | undefined;
	readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
	readonly scopeId?: string | null | undefined;
	readonly onSaved?: (() => void) | undefined;
	readonly testId?: string | undefined;
	readonly embedded?: boolean | undefined;
	readonly saveButtonVariant?: "primary" | "secondary" | undefined;
	readonly saveButtonLabel?: string | undefined;
	readonly updateButtonLabel?: string | undefined;
	readonly centerSaveButton?: boolean | undefined;
}

export function isSafeNewSecretValue(
	rawValue: string,
	existingMaskedHint?: string | null | undefined,
): boolean {
	const trimmed = rawValue.trim();
	if (!trimmed) return false;
	if (/^[•*·●]{2,}/.test(trimmed)) return false;
	if (existingMaskedHint && trimmed === existingMaskedHint.trim()) return false;
	return true;
}

export const ClinicSecretVaultInput: React.FC<ClinicSecretVaultInputProps> = ({
	secretKey,
	providerGroup,
	label,
	description,
	placeholder = "Ключ доступа",
	scopeType = "org",
	scopeId = null,
	onSaved,
	testId,
	embedded = false,
	saveButtonVariant = "secondary",
	saveButtonLabel = "Сохранить",
	updateButtonLabel = "Обновить",
	centerSaveButton = false,
}) => {
	const {
		secrets,
		isLoading,
		saveSecret,
		isSaving,
		deleteSecret,
		isDeleting,
	} = useClinicSecretVault(providerGroup);

	const [draftValue, setDraftValue] = useState("");
	const [isRevealed, setIsRevealed] = useState(false);

	const existingSecret = useMemo(
		() =>
			secrets.find(
				(item) =>
					item.secretKey === secretKey &&
					item.scopeType === scopeType &&
					(scopeId ? item.scopeId === scopeId : item.scopeId === null),
			) ??
			secrets.find((item) => item.secretKey === secretKey) ??
			null,
		[secrets, secretKey, scopeType, scopeId],
	);

	const handleSave = async () => {
		const trimmed = draftValue.trim();
		if (!isSafeNewSecretValue(trimmed, existingSecret?.maskedHint)) {
			showToast("Введите новый ключ доступа перед сохранением", "warning");
			return;
		}
		try {
			await saveSecret({
				scopeType,
				scopeId,
				secretKey,
				providerGroup,
				plaintextValue: trimmed,
				reason: `Обновление ключа ${secretKey}`,
			});
			setDraftValue("");
			setIsRevealed(false);
			showToast("Ключ зашифрован и сохранён в хранилище клиники", "success");
			onSaved?.();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось сохранить ключ";
			showToast(msg, "error");
		}
	};

	const handleDelete = async () => {
		if (!existingSecret) return;
		try {
			await deleteSecret(existingSecret.id);
			showToast("Ключ удалён из защищённого хранилища", "success");
			onSaved?.();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось удалить ключ";
			showToast(msg, "error");
		}
	};

	return (
		<div
			className={
				embedded
					? "scroll-mt-28 md:scroll-mt-20 pt-2 flex flex-col gap-2.5"
					: "scroll-mt-28 md:scroll-mt-20 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 flex flex-col gap-2.5"
			}
			data-testid={testId ?? `secret-vault-field-${secretKey}`}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Lock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span className="text-sm font-medium text-[var(--ink)]">{label}</span>
				</div>
				<div
					className="flex items-center gap-2"
					data-testid={`secret-vault-masked-${secretKey}`}
				>
					{isLoading ? (
						<DenteBadge tone="neutral" className="shrink-0 whitespace-nowrap">Проверяем</DenteBadge>
					) : existingSecret ? (
						<DenteBadge
							tone={
								existingSecret.lastVerifyOk === true
									? "success"
									: existingSecret.lastVerifyOk === false
										? "warning"
										: "neutral"
							}
						>
							{existingSecret.lastVerifyOk === true ? (
								<ShieldCheck className="w-3.5 h-3.5 mr-1 shrink-0" aria-hidden="true" />
							) : null}
							{existingSecret.lastVerifyOk === true
								? existingSecret.maskedHint || "Проверен"
								: existingSecret.lastVerifyOk === false
									? existingSecret.maskedHint || "Ошибка проверки"
									: existingSecret.maskedHint
										? `${existingSecret.maskedHint} · не проверен`
										: "Сохранён (не проверен)"}
						</DenteBadge>
					) : (
						<DenteBadge tone="neutral">Не задан</DenteBadge>
					)}
				</div>
			</div>

			{description ? (
				<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
					{description}
				</p>
			) : null}

			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
				<div className="flex-1 min-w-0">
					<DenteInput
						type={isRevealed ? "text" : "password"}
						value={draftValue}
						onChange={(e) => setDraftValue(e.target.value)}
						placeholder={
							existingSecret?.maskedHint
								? `Заменить (${existingSecret.maskedHint})`
								: placeholder
						}
						aria-label={label}
						data-testid={`secret-vault-input-${secretKey}`}
						className="pr-11 max-sm:min-h-[44px] max-sm:pr-12"
						rightSlot={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsRevealed((prev) => !prev)}
								aria-label={isRevealed ? "Скрыть вводимый ключ" : "Показать вводимый ключ"}
								className="w-8 h-8 min-h-[32px] min-w-[32px] max-sm:w-11 max-sm:h-11 max-sm:min-w-[44px] max-sm:min-h-[44px] p-0"
								leftIcon={
									isRevealed ? (
										<EyeOff className="w-4 h-4 shrink-0" aria-hidden="true" />
									) : (
										<Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
									)
								}
							/>
						}
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
					<DenteButton
						type="button"
						variant={saveButtonVariant}
						size="md"
						multiline={true}
						onClick={() => void handleSave()}
						loading={isSaving}
						data-testid={`secret-vault-save-${secretKey}`}
						className={
							centerSaveButton
								? "max-sm:min-h-[44px] w-full sm:w-auto justify-center"
								: "max-sm:min-h-[44px] w-full sm:w-auto"
						}
						leftIcon={<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{existingSecret ? updateButtonLabel : saveButtonLabel}</span>
					</DenteButton>

					{existingSecret ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							multiline={true}
							onClick={() => void handleDelete()}
							loading={isDeleting}
							aria-label={`Удалить ключ ${label}`}
							data-testid={`secret-vault-delete-${secretKey}`}
							className="max-sm:min-h-[44px] w-full sm:w-auto"
							leftIcon={<Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Удалить</span>
						</DenteButton>
					) : null}
				</div>
			</div>
		</div>
	);
};
