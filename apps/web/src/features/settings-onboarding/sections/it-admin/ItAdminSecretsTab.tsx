import React, { Suspense, lazy, useState } from "react";
import { KeyRound, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
} from "../../../../components/ui";
import {
	SECRET_PROVIDER_GROUPS,
	useClinicSecretVault,
	type SecretProviderGroup,
} from "../../shared";
import { ConnectionTestersOverviewCard } from "../../shared/ConnectionTestersOverviewCard";
import type { SettingsVisibilityContext } from "../../shell/types";
import { rotateVaultSecrets } from "./itAdminApi";

const PlatformApiKeysCard = lazy(() =>
	import("../../../../components/settings/PlatformApiKeysCard").then((m) => ({
		default: m.PlatformApiKeysCard,
	})),
);

const GROUP_LABELS_RU: Readonly<Record<SecretProviderGroup, string>> = {
	ai: "ИИ и голос",
	messengers: "Мессенджеры и рассылки",
	telephony: "Телефония и АТС",
	acquiring: "Эквайринг и СБП",
	backup: "Облачные бэкапы",
	gov: "Госсистемы",
	lookup: "Справочники и ИНН",
	network: "Сетевой шлюз",
};

function parseProviderGroup(val: string): SecretProviderGroup {
	for (const group of SECRET_PROVIDER_GROUPS) {
		if (group === val) {
			return group;
		}
	}
	return "network";
}

export interface ItAdminSecretsTabProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
}

export const ItAdminSecretsTab: React.FC<ItAdminSecretsTabProps> = ({
	visibility,
}) => {
	const {
		secrets,
		isLoading,
		isError,
		error,
		refetch,
		saveSecret,
		isSaving,
		deleteSecret,
		isDeleting,
	} = useClinicSecretVault();

	const [isRotating, setIsRotating] = useState(false);
	const [secretKeyInput, setSecretKeyInput] = useState("");
	const [providerGroupInput, setProviderGroupInput] = useState<SecretProviderGroup>("ai");
	const [plaintextInput, setPlaintextInput] = useState("");
	const [formError, setFormError] = useState<string | null>(null);

	const handleRotateAll = async () => {
		setIsRotating(true);
		try {
			const res = await rotateVaultSecrets();
			await refetch();
			showToast(
				`Перешифровано ключей: ${res.rotatedCount} из ${res.totalCount}`,
				"success",
			);
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось выполнить перешифровку ключей";
			showToast(msg, "error");
		} finally {
			setIsRotating(false);
		}
	};

	const handleSaveNewSecret = async (event: React.FormEvent) => {
		event.preventDefault();
		const cleanKey = secretKeyInput.trim();
		const cleanVal = plaintextInput.trim();
		if (cleanKey.length < 3 || cleanVal.length === 0) {
			setFormError("Укажите ключ параметра и новое секретное значение.");
			return;
		}
		setFormError(null);
		try {
			await saveSecret({
				scopeType: "org",
				secretKey: cleanKey,
				providerGroup: providerGroupInput,
				plaintextValue: cleanVal,
				reason: "Сохранено через инженерную консоль",
			});
			setSecretKeyInput("");
			setPlaintextInput("");
			showToast(`Ключ «${cleanKey}» сохранён в зашифрованном сейфе`, "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось сохранить секрет";
			setFormError(msg);
			showToast(msg, "error");
		}
	};

	const handleDeleteSecret = async (id: string, keyName: string) => {
		try {
			await deleteSecret(id);
			showToast(`Секрет «${keyName}» удалён из сейфа`, "info");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось удалить секрет";
			showToast(msg, "error");
		}
	};

	const needsRotationCount = secrets.filter((s) => s.needsRotation).length;

	return (
		<div className="space-y-4" data-testid="it-admin-secrets-tab">
			<DenteCard
				title="Зашифрованный сейф секретов"
				subtitle="Значения ключей шифруются на сервере и никогда не передаются обратно в браузер."
				headerActions={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isRotating}
						onClick={() => void handleRotateAll()}
						data-testid="btn-rotate-vault-secrets"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Перешифровать сейф
					</DenteButton>
				}
			>
				{needsRotationCount > 0 ? (
					<div className="mb-3 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-center gap-2 text-xs text-[var(--ink)]">
						<ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
						<span>
							Обнаружено ключей для ротации на актуальный мастер-ключ: {needsRotationCount}.
						</span>
					</div>
				) : null}

				{isError ? (
					<div
						className="p-4 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-3"
						role="alert"
					>
						<span className="text-sm text-[var(--bad-fg)]">
							{error instanceof Error
								? error.message
								: "Не удалось загрузить метаданные сейфа секретов."}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void refetch()}
							data-testid="btn-retry-vault-secrets"
						>
							Повторить
						</DenteButton>
					</div>
				) : isLoading ? (
					<div className="py-6 text-sm text-[var(--ink-muted)] text-center">
						Загрузка реестра секретов...
					</div>
				) : secrets.length === 0 ? (
					<DenteEmptyState
						icon={<KeyRound className="w-10 h-10" />}
						title="В сейфе пока нет сохранённых ключей"
						description="Добавьте ключ ниже или в настройках нужной интеграции — он будет защищён шифрованием."
					/>
				) : (
					<div className="space-y-2.5" data-testid="it-admin-secrets-list">
						{secrets.map((item) => (
							<div
								key={item.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
							>
								<div className="min-w-0 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-xs font-mono font-semibold text-[var(--ink)] break-all">
											{item.secretKey}
										</span>
										<DenteBadge tone="neutral">
											{GROUP_LABELS_RU[parseProviderGroup(item.providerGroup)]}
										</DenteBadge>
										{item.maskedHint ? (
											<DenteBadge tone="accent">{item.maskedHint}</DenteBadge>
										) : null}
										{item.lastVerifyOk === true ? (
											<DenteBadge tone="success">Проверен</DenteBadge>
										) : item.lastVerifyOk === false ? (
											<DenteBadge tone="danger">Ошибка</DenteBadge>
										) : null}
									</div>
									<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
										<span>Уровень: {item.scopeType}</span>
										{item.encryptionKid ? <span>• Ключ: {item.encryptionKid}</span> : null}
										{item.lastVerifyMessage ? (
											<span>• {item.lastVerifyMessage}</span>
										) : null}
									</div>
								</div>

								<DenteButton
									type="button"
									variant="destructive-ghost"
									size="sm"
									loading={isDeleting}
									onClick={() => void handleDeleteSecret(item.id, item.secretKey)}
									data-testid={`btn-delete-secret-${item.secretKey}`}
									leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
								>
									Удалить
								</DenteButton>
							</div>
						))}
					</div>
				)}
			</DenteCard>

			<DenteCard
				title="Добавить или обновить ключ"
				subtitle="Новое значение перезапишет существующий ключ в зашифрованном хранилище."
			>
				<form onSubmit={(e) => void handleSaveNewSecret(e)} className="space-y-3">
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
						<DenteInput
							label="Ключ настройки"
							value={secretKeyInput}
							onChange={(e) => setSecretKeyInput(e.target.value)}
							placeholder="integrations.telegram.bot_token"
							data-testid="it-admin-secret-key-input"
						/>
						<div className="flex flex-col gap-1.5">
							<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
								Контур интеграции
							</span>
							<DenteSelect
								ariaLabel="Контур интеграции"
								value={providerGroupInput}
								onChange={(val) => setProviderGroupInput(parseProviderGroup(val))}
								options={SECRET_PROVIDER_GROUPS.map((g) => ({
									value: g,
									label: GROUP_LABELS_RU[g],
								}))}
							/>
						</div>
						<DenteInput
							label="Секретное значение"
							type="password"
							value={plaintextInput}
							onChange={(e) => setPlaintextInput(e.target.value)}
							placeholder="Введите токен или ключ"
							data-testid="it-admin-secret-value-input"
						/>
					</div>

					{formError ? (
						<p className="m-0 text-xs text-[var(--bad-fg)]" role="alert">
							{formError}
						</p>
					) : null}

					<div className="flex justify-end">
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							loading={isSaving}
							data-testid="btn-save-it-admin-secret"
						>
							Сохранить ключ в сейф
						</DenteButton>
					</div>
				</form>
			</DenteCard>

			<Suspense fallback={null}>
				<PlatformApiKeysCard
					userRole={visibility?.role ?? undefined}
					isSoloDoctor={visibility?.isSoloDoctor}
				/>
			</Suspense>

			<ConnectionTestersOverviewCard />
		</div>
	);
};
