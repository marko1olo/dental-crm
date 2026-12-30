/**
 * PlatformApiKeysCard.tsx — Управление ключами внешнего доступа клиники (Open Platform).
 *
 * Инварианты:
 * - Ролевая изоляция (8n): 0px для `solo_doctor` и врача (`doctor`).
 * - Однократный показ выпущенного секрета с кнопкой копирования; отзыв ключа через DELETE.
 * - Разблокированный Primary CTA (8e), честный Empty State и Error/Retry.
 */

import {
	OPEN_API_SCOPES,
	type OpenApiScope,
	type OrganizationApiKeyDto,
} from "@dental/shared";
import {
	CheckSquare,
	Copy,
	KeyRound,
	Plus,
	RefreshCw,
	ShieldAlert,
	Square,
	Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../GlobalToast";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities";
import {
	createPlatformApiKeyApi,
	fetchPlatformApiKeysApi,
	revokePlatformApiKeyApi,
} from "../../services/platformApiKeysApi";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
} from "../ui";
import { copyToClinicClipboard } from "../ui/CopyableValue";

const SCOPE_LABELS_RU: Readonly<Record<OpenApiScope, string>> = {
	"patients:read": "Пациенты",
	"schedule:read": "Записи (чтение)",
	"schedule:write": "Записи (запись)",
	"finance:read": "Финансы",
	"finance:write": "Ссылки оплаты",
	"analytics:read": "Аналитика",
	"emr:read": "Медкарты",
	"webhooks:manage": "Уведомления",
};

const ALLOWED_KEY_ADMIN_ROLES = new Set(["owner", "admin", "senior_admin"]);

export interface PlatformApiKeysCardProps {
	readonly userRole?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly initialKeys?: readonly OrganizationApiKeyDto[] | undefined;
	readonly skipInitialFetch?: boolean | undefined;
}

function canManagePlatformKeys(
	role: string | undefined,
	isSoloDoctor: boolean,
): boolean {
	if (isSoloDoctor) return false;
	if (!role) return false;
	return ALLOWED_KEY_ADMIN_ROLES.has(role.trim().toLowerCase());
}

export const PlatformApiKeysCard: React.FC<PlatformApiKeysCardProps> = ({
	userRole,
	isSoloDoctor: isSoloDoctorProp,
	initialKeys,
	skipInitialFetch = false,
}) => {
	const capabilities = useClinicCapabilities();
	const effectiveSolo = isSoloDoctorProp ?? capabilities.isSoloDoctor;

	const [keys, setKeys] = useState<readonly OrganizationApiKeyDto[]>(initialKeys ?? []);
	const [isLoading, setIsLoading] = useState(!skipInitialFetch && !initialKeys);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [revokingId, setRevokingId] = useState<string | null>(null);

	const [keyName, setKeyName] = useState("");
	const [rateLimitRpm, setRateLimitRpm] = useState("120");
	const [selectedScopes, setSelectedScopes] = useState<readonly OpenApiScope[]>([
		"schedule:read",
		"analytics:read",
	]);
	const [formError, setFormError] = useState<string | null>(null);
	const [revealedSecret, setRevealedSecret] = useState<{
		readonly name: string;
		readonly plainTextKey: string;
	} | null>(null);

	const loadKeys = useCallback(async (signal?: AbortSignal) => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const rows = await fetchPlatformApiKeysApi(signal ? { signal } : undefined);
			setKeys(rows);
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") return;
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить ключи внешнего доступа.",
			);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		if (skipInitialFetch || !canManagePlatformKeys(userRole, effectiveSolo)) {
			return;
		}
		const controller = new AbortController();
		void loadKeys(controller.signal);
		return () => controller.abort();
	}, [effectiveSolo, loadKeys, skipInitialFetch, userRole]);

	if (!canManagePlatformKeys(userRole, effectiveSolo)) {
		return null;
	}

	const toggleScope = (scope: OpenApiScope) => {
		setSelectedScopes((prev) =>
			prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
		);
	};

	const handleCreateKey = async (event: React.FormEvent) => {
		event.preventDefault();
		const cleanName = keyName.trim();
		if (cleanName.length < 2) {
			setFormError("Укажите понятное название интеграции от 2 символов.");
			return;
		}
		if (selectedScopes.length === 0) {
			setFormError("Выберите хотя бы одно право доступа для ключа.");
			return;
		}
		const rpm = Math.max(1, Math.min(10_000, Number.parseInt(rateLimitRpm, 10) || 120));
		setFormError(null);
		setIsSaving(true);
		try {
			const created = await createPlatformApiKeyApi({
				name: cleanName,
				scopes: [...selectedScopes],
				rateLimitRpm: rpm,
				allowClinicalDiagnoses: false,
			});
			setKeyName("");
			setRevealedSecret({
				name: created.apiKey.name,
				plainTextKey: created.plainTextKey,
			});
			showToast(`Ключ доступа «${created.apiKey.name}» выпущен`, "success");
			await loadKeys();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось выпустить ключ доступа.";
			setFormError(msg);
			showToast(msg, "error");
		} finally {
			setIsSaving(false);
		}
	};

	const handleRevokeKey = async (item: OrganizationApiKeyDto) => {
		setRevokingId(item.id);
		try {
			await revokePlatformApiKeyApi(item.id);
			showToast(`Ключ «${item.name}» отозван`, "info");
			await loadKeys();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось отозвать ключ доступа.";
			showToast(msg, "error");
		} finally {
			setRevokingId(null);
		}
	};

	const handleCopySecret = async () => {
		if (!revealedSecret) return;
		const ok = await copyToClinicClipboard(revealedSecret.plainTextKey);
		if (ok) {
			showToast("Ключ скопирован", "success");
		} else {
			showToast("Выделите и скопируйте ключ вручную", "warning");
		}
	};

	return (
		<DenteCard
			title="Ключи внешнего доступа клиники"
			subtitle="Выпускайте ключи с ограниченными правами для внешних отчётов и автоматизаций. Секрет показывается один раз."
			data-testid="platform-api-keys-card"
			headerActions={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => void loadKeys()}
					leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
					data-testid="btn-refresh-platform-keys"
				>
					Обновить
				</DenteButton>
			}
		>
			<div className="space-y-3">
				{revealedSecret ? (
					<div
						className="rounded-xl border border-[var(--warn-line)] bg-[var(--warn-bg)] p-3.5 space-y-2"
						data-testid="platform-api-key-one-time-secret"
					>
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<ShieldAlert className="w-4 h-4 text-[var(--warn-fg)] shrink-0" />
							<span>
								Сохраните ключ «{revealedSecret.name}» сейчас — повторно его показать
								нельзя
							</span>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<code className="flex-1 min-w-0 break-all rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-1.5 text-xs font-mono text-[var(--ink)]">
								{revealedSecret.plainTextKey}
							</code>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleCopySecret()}
								leftIcon={<Copy className="w-4 h-4 shrink-0" />}
							>
								Скопировать
							</DenteButton>
						</div>
					</div>
				) : null}

				{loadError ? (
					<div
						className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 flex flex-wrap items-center justify-between gap-3"
						role="alert"
					>
						<span className="text-sm text-[var(--bad-fg)]">
							{loadError} Действующие ключи продолжают работать.
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadKeys()}
							data-testid="btn-retry-platform-keys"
						>
							Повторить
						</DenteButton>
					</div>
				) : isLoading ? (
					<div className="py-5 text-sm text-[var(--ink-muted)] text-center">
						Загружаем список ключей доступа
					</div>
				) : keys.length === 0 ? (
					<div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 flex items-center gap-2 text-xs text-[var(--ink-muted)]">
						<KeyRound className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
						<span>
							Ключей пока нет — выпустите первый ключ ниже.
						</span>
					</div>
				) : (
					<div className="space-y-2" data-testid="platform-api-keys-list">
						{keys.map((item) => {
							const isRevoked = item.revokedAt !== null;
							return (
								<div
									key={item.id}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-sm font-semibold text-[var(--ink)]">
												{item.name}
											</span>
											<code className="text-xs font-mono text-[var(--ink-muted)]">
												{item.keyPrefix}•••
											</code>
											<DenteBadge tone={isRevoked ? "neutral" : "success"}>
												{isRevoked ? "Отозван" : "Активен"}
											</DenteBadge>
											<DenteBadge tone="info">
												{item.rateLimitRpm} запросов в минуту
											</DenteBadge>
										</div>
										<div className="flex flex-wrap gap-1.5">
											{item.scopes.map((scope) => (
												<DenteBadge key={scope} tone="neutral">
													{SCOPE_LABELS_RU[scope] ?? scope}
												</DenteBadge>
											))}
										</div>
									</div>
									{!isRevoked ? (
										<DenteButton
											type="button"
											variant="destructive-ghost"
											size="sm"
											loading={revokingId === item.id}
											onClick={() => void handleRevokeKey(item)}
											leftIcon={<Trash2 className="w-4 h-4 shrink-0" />}
											data-testid={`btn-revoke-platform-key-${item.id}`}
										>
											Отозвать ключ
										</DenteButton>
									) : null}
								</div>
							);
						})}
					</div>
				)}

				<form
					onSubmit={(e) => void handleCreateKey(e)}
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 sm:p-4 space-y-2.5 sm:space-y-3"
				>
					<div className="grid grid-cols-[minmax(0,1fr)_96px] sm:grid-cols-2 gap-2 sm:gap-3">
						<DenteInput
							label="Название подключения"
							value={keyName}
							onChange={(e) => setKeyName(e.target.value)}
							placeholder="Отчёты клиники"
							data-testid="platform-key-name-input"
						/>
						<DenteInput
							label="Лимит/мин"
							type="number"
							min={1}
							max={10000}
							value={rateLimitRpm}
							onChange={(e) => setRateLimitRpm(e.target.value)}
						/>
					</div>

					<div className="space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							Права ключа
						</span>
						<div className="flex flex-wrap gap-1.5 sm:gap-2">
							{OPEN_API_SCOPES.map((scope) => {
								const active = selectedScopes.includes(scope);
								return (
									<DenteButton
										key={scope}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => toggleScope(scope)}
										aria-pressed={active}
										leftIcon={
											active ? (
												<CheckSquare className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
											) : (
												<Square className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
											)
										}
										className={
											active
												? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)] font-semibold max-md:px-2.5 max-md:text-xs"
												: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-2)] max-md:px-2.5 max-md:text-xs"
										}
									>
										{SCOPE_LABELS_RU[scope]}
									</DenteButton>
								);
							})}
						</div>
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
							clinicalAutonomy={true}
							loading={isSaving}
							className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
							leftIcon={<Plus className="w-4 h-4 shrink-0" />}
							data-testid="btn-create-platform-api-key"
						>
							Выпустить ключ доступа
						</DenteButton>
					</div>
				</form>
			</div>
		</DenteCard>
	);
};
