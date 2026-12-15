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
}

export const ClinicSecretVaultInput: React.FC<ClinicSecretVaultInputProps> = ({
	secretKey,
	providerGroup,
	label,
	description,
	placeholder = "Введите новый ключ для сохранения",
	scopeType = "org",
	scopeId = null,
	onSaved,
	testId,
	embedded = false,
	saveButtonVariant = "secondary",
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
		if (!trimmed) {
			showToast("Введите значение ключа перед сохранением", "warning");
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
					? "pt-3 border-t border-[var(--line)] space-y-2.5"
					: "rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5"
			}
			data-testid={testId ?? `secret-vault-field-${secretKey}`}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Lock className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<span className="text-sm font-medium text-[var(--ink)]">{label}</span>
				</div>
				<div
					className="flex items-center gap-2"
					data-testid={`secret-vault-masked-${secretKey}`}
				>
					{isLoading ? (
						<DenteBadge tone="neutral">Проверка...</DenteBadge>
					) : existingSecret ? (
						<DenteBadge
							tone={existingSecret.lastVerifyOk === false ? "warning" : "success"}
						>
							<ShieldCheck className="w-3.5 h-3.5 mr-1 shrink-0" aria-hidden="true" />
							{existingSecret.maskedHint || "Сохранён"}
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
				<div className="relative flex-1 min-w-0">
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
						className="pr-11 max-sm:min-h-[44px]"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsRevealed((prev) => !prev)}
						aria-label={isRevealed ? "Скрыть вводимый ключ" : "Показать вводимый ключ"}
						className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 max-sm:w-10 max-sm:h-10"
						leftIcon={
							isRevealed ? (
								<EyeOff className="w-4 h-4 shrink-0" aria-hidden="true" />
							) : (
								<Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
							)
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
						className="max-sm:min-h-[44px] w-full sm:w-auto"
						leftIcon={<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{existingSecret ? "Обновить" : "Сохранить"}</span>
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
