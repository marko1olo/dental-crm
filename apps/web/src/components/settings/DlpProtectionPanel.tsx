/**
 * DlpProtectionPanel.tsx — Защита базы пациентов от массовой выгрузки (SEC-6 DLP).
 *
 * Инварианты:
 * - Ролевая изоляция (8n): строго владелец клиники (`owner`) в не-соло режиме; 0px для `solo_doctor`/`doctor`.
 * - Покрывает все 6 маршрутов `dlpSecurityApi`: политика (GET/PUT), инциденты (GET/PATCH), выдача одноразового разрешения (challenge + approval).
 * - Разблокированный Primary CTA (8e), честный Empty State и Error/Retry.
 */

import {
	parseStrictInteger,
	type DlpExportScope,
	type DlpIncident,
	type DlpPolicyResponse,
	type DlpVerificationMethod,
} from "@dental/shared";
import { CheckCircle2, KeyRound, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../GlobalToast";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	fetchDlpIncidentsApi,
	fetchDlpPolicyApi,
	issueDlpExportApprovalApi,
	requestDlpExportApprovalChallengeApi,
	resolveDlpIncidentApi,
	updateDlpPolicyApi,
} from "../../services/dlpSecurityApi";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
} from "../ui";

const TRIGGER_KIND_LABELS_RU: Readonly<Record<DlpIncident["triggerKind"], string>> = {
	foreign_cards_hourly_spike: "Массовое открытие чужих карт",
	keyset_scrape_burst: "Частая выгрузка списков пациентов",
	phone_reveal_spike: "Частое раскрытие номеров телефонов",
	unauthorized_export_attempt: "Попытка выгрузки без подтверждения",
};

const EXPORT_SCOPE_OPTIONS: ReadonlyArray<{
	readonly value: DlpExportScope;
	readonly label: string;
}> = [
	{ value: "patients_csv", label: "Список пациентов (CSV)" },
	{ value: "patients_xlsx", label: "Список пациентов (таблица)" },
	{ value: "patients_pdf", label: "Список пациентов (PDF)" },
	{ value: "finance_registry", label: "Финансовый реестр" },
	{ value: "full_backup_manual", label: "Ручная резервная копия" },
];

export interface DlpProtectionPanelProps {
	readonly userRole?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly initialPolicy?: DlpPolicyResponse | undefined;
	readonly initialIncidents?: readonly DlpIncident[] | undefined;
	readonly skipInitialFetch?: boolean | undefined;
}

export const DLP_FOREIGN_CARDS_HOURLY_MIN = 10;
export const DLP_FOREIGN_CARDS_HOURLY_MAX = 500;

export function parseDlpForeignCardsHourlyLimit(raw: string): number | null {
	const parsed = parseStrictInteger(raw, 10);
	if (parsed === null) return null;
	if (parsed < DLP_FOREIGN_CARDS_HOURLY_MIN || parsed > DLP_FOREIGN_CARDS_HOURLY_MAX) {
		return null;
	}
	return parsed;
}

function canManageDlp(role: string | undefined, isSoloDoctor: boolean): boolean {
	if (isSoloDoctor) return false;
	if (!role) return false;
	return role.trim().toLowerCase() === "owner";
}

export const DlpProtectionPanel: React.FC<DlpProtectionPanelProps> = ({
	userRole,
	isSoloDoctor: isSoloDoctorProp,
	initialPolicy,
	initialIncidents,
	skipInitialFetch = false,
}) => {
	const capabilities = useClinicCapabilities();
	const effectiveSolo = isSoloDoctorProp ?? capabilities.isSoloDoctor;
	const isDemoMode = isDemoShowcaseMode();

	const [policyData, setPolicyData] = useState<DlpPolicyResponse | null>(
		initialPolicy ?? null,
	);
	const [incidents, setIncidents] = useState<readonly DlpIncident[]>(
		initialIncidents ?? [],
	);
	const [isLoading, setIsLoading] = useState(!skipInitialFetch && !initialPolicy && !isDemoMode);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isSavingPolicy, setIsSavingPolicy] = useState(false);
	const [resolvingId, setResolvingId] = useState<string | null>(null);

	const [enabled, setEnabled] = useState(
		initialPolicy?.effective.shieldActive ?? false,
	);
	const [maskPhones, setMaskPhones] = useState(
		initialPolicy?.effective.policyConfigured
			? initialPolicy.policy.maskPhonesInLists
			: false,
	);
	const [requireStepup, setRequireStepup] = useState(
		initialPolicy?.effective.policyConfigured
			? initialPolicy.policy.requireOwnerStepupForExport
			: false,
	);
	const [foreignLimit, setForeignLimit] = useState(
		String(initialPolicy?.policy.foreignCardsHourlyLimit ?? 45),
	);

	const [exportScope, setExportScope] = useState<DlpExportScope>("patients_csv");
	const [verificationMethod, setVerificationMethod] =
		useState<DlpVerificationMethod>("password_reauth");
	const [verificationSecret, setVerificationSecret] = useState("");
	const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
	const [policyError, setPolicyError] = useState<string | null>(null);
	const [approvalError, setApprovalError] = useState<string | null>(null);
	const [isApprovalBusy, setIsApprovalBusy] = useState(false);

	const loadAll = useCallback(async (signal?: AbortSignal) => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const [policyRes, incidentsRes] = await Promise.all([
				fetchDlpPolicyApi(signal ? { signal } : undefined),
				fetchDlpIncidentsApi({ limit: 25 }, signal ? { signal } : undefined),
			]);
			setPolicyData(policyRes);
			const isConfigured = policyRes.effective.policyConfigured;
			setEnabled(isConfigured ? policyRes.policy.enabled : policyRes.effective.shieldActive);
			setMaskPhones(isConfigured ? policyRes.policy.maskPhonesInLists : false);
			setRequireStepup(isConfigured ? policyRes.policy.requireOwnerStepupForExport : false);
			setForeignLimit(String(policyRes.policy.foreignCardsHourlyLimit));
			setIncidents(incidentsRes);
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") return;
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить правила защиты базы пациентов.",
			);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		if (skipInitialFetch || isDemoMode || !canManageDlp(userRole, effectiveSolo)) {
			return;
		}
		const controller = new AbortController();
		void loadAll(controller.signal);
		return () => controller.abort();
	}, [effectiveSolo, isDemoMode, loadAll, skipInitialFetch, userRole]);

	if (!canManageDlp(userRole, effectiveSolo)) {
		return null;
	}

	if (isDemoMode && !initialPolicy) {
		return (
			<DenteCard
				title="Защита базы пациентов от выгрузки"
				subtitle="Ограничение массового просмотра чужих карт, маскирование телефонов и подтверждение выгрузок владельцем."
				data-testid="dlp-protection-panel"
			>
				<p className="m-0 text-sm text-[var(--ink-muted)]">
					Параметры защиты базы доступны после входа владельца клиники.
				</p>
			</DenteCard>
		);
	}

	const handleSavePolicy = async (event: React.FormEvent) => {
		event.preventDefault();
		const parsedLimit = parseDlpForeignCardsHourlyLimit(foreignLimit);
		if (parsedLimit === null) {
			const msg = `Укажите целое число от ${DLP_FOREIGN_CARDS_HOURLY_MIN} до ${DLP_FOREIGN_CARDS_HOURLY_MAX} для лимита чужих карт в час.`;
			setPolicyError(msg);
			showToast(msg, "error");
			return;
		}
		setPolicyError(null);
		setIsSavingPolicy(true);
		try {
			const updated = await updateDlpPolicyApi({
				enabled,
				maskPhonesInLists: maskPhones,
				requireOwnerStepupForExport: requireStepup,
				foreignCardsHourlyLimit: parsedLimit,
			});
			setPolicyData(updated);
			setForeignLimit(String(updated.policy.foreignCardsHourlyLimit));
			showToast("Правила защиты базы пациентов сохранены", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить правила защиты базы.";
			setPolicyError(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingPolicy(false);
		}
	};

	const handleResolveIncident = async (
		incidentId: string,
		status: "acknowledged_benign" | "confirmed_leak" | "resolved",
	) => {
		setResolvingId(incidentId);
		try {
			const updated = await resolveDlpIncidentApi(incidentId, {
				status,
				clearSoftBlock: status !== "confirmed_leak",
				resolutionNote:
					status === "confirmed_leak"
						? "Подтверждено нарушение руководителем"
						: "Проверено руководителем",
			});
			setIncidents((prev) =>
				prev.map((row) => (row.id === updated.id ? updated : row)),
			);
			showToast("Статус события обновлён", "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось обновить событие безопасности.",
				"error",
			);
		} finally {
			setResolvingId(null);
		}
	};

	const handleSendOtpChallenge = async () => {
		setApprovalError(null);
		setIsApprovalBusy(true);
		try {
			const res = await requestDlpExportApprovalChallengeApi(exportScope);
			setVerificationMethod("telegram_otp");
			setApprovalNotice(
				`Код подтверждения отправлен в Telegram (действует ${res.expiresInSeconds} сек).`,
			);
			showToast("Код подтверждения отправлен в Telegram", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить код подтверждения выгрузки.";
			setApprovalError(msg);
			showToast(msg, "error");
		} finally {
			setIsApprovalBusy(false);
		}
	};

	const handleIssueApproval = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!verificationSecret.trim()) {
			setApprovalError("Введите пароль владельца или одноразовый код подтверждения.");
			return;
		}
		setApprovalError(null);
		setIsApprovalBusy(true);
		try {
			const issued = await issueDlpExportApprovalApi({
				exportScope,
				verificationMethod,
				secret: verificationSecret.trim(),
			});
			setVerificationSecret("");
			setApprovalNotice(
				`Одноразовое разрешение на выгрузку активно ${issued.ttlSeconds} сек.`,
			);
			showToast("Разрешение на выгрузку базы подтверждено", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось подтвердить разрешение на выгрузку.";
			setApprovalError(msg);
			showToast(msg, "error");
		} finally {
			setIsApprovalBusy(false);
		}
	};

	const serverEnabled = policyData
		? policyData.effective.policyConfigured
			? policyData.policy.enabled
			: policyData.effective.shieldActive
		: false;
	const serverMaskPhones = policyData?.effective.policyConfigured
		? policyData.policy.maskPhonesInLists
		: false;
	const serverRequireStepup = policyData?.effective.policyConfigured
		? policyData.policy.requireOwnerStepupForExport
		: false;
	const parsedForeignLimit = parseDlpForeignCardsHourlyLimit(foreignLimit);
	const hasUnsavedPolicyChanges =
		policyData !== null &&
		(enabled !== serverEnabled ||
			maskPhones !== serverMaskPhones ||
			requireStepup !== serverRequireStepup ||
			parsedForeignLimit !== policyData.policy.foreignCardsHourlyLimit);

	return (
		<DenteCard
			title="Защита базы пациентов от выгрузки"
			subtitle="Ограничение массового просмотра чужих карт, маскирование телефонов и подтверждение выгрузок владельцем."
			data-testid="dlp-protection-panel"
			headerActions={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => void loadAll()}
					leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
					data-testid="btn-refresh-dlp"
				>
					Обновить
				</DenteButton>
			}
		>
			<div className="space-y-4">
				{loadError ? (
					<div
						className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 flex flex-wrap items-center justify-between gap-3"
						role="alert"
					>
						<span className="text-sm text-[var(--bad-fg)]">
							{loadError} Текущая защита базы продолжает действовать.
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadAll()}
							data-testid="btn-retry-dlp"
						>
							Повторить
						</DenteButton>
					</div>
				) : isLoading ? (
					<div className="py-5 text-sm text-[var(--ink-muted)] text-center">
						Загружаем настройки защиты базы пациентов
					</div>
				) : (
					<>
						<form
							noValidate
							onSubmit={(e) => void handleSavePolicy(e)}
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-4 space-y-3"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
									<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
									<span>Правила контроля доступа к базе</span>
								</div>
								{policyData ? (
									<DenteBadge
										tone={
											hasUnsavedPolicyChanges
												? "warning"
												: policyData.effective.shieldActive
													? "success"
													: "neutral"
										}
									>
										{hasUnsavedPolicyChanges
											? policyData.effective.shieldActive
												? "Активна (есть несохранённые изменения)"
												: "Отключена на сервере (есть несохранённые изменения)"
											: policyData.effective.shieldActive
												? "Защита активна"
												: "Отключена"}
									</DenteBadge>
								) : null}
							</div>

							<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-[var(--ink)]">
								<DenteCheckbox
									checked={enabled}
									onCheckedChange={setEnabled}
									label="Контролировать подозрительную активность в базе"
								/>
								<DenteCheckbox
									checked={maskPhones}
									onCheckedChange={setMaskPhones}
									label="Скрывать часть цифр телефона в общих списках"
								/>
								<DenteCheckbox
									checked={requireStepup}
									onCheckedChange={setRequireStepup}
									label="Запрашивать подтверждение владельца перед выгрузкой"
								/>
								<DenteInput
									label="Лимит чужих карт в час на сотрудника"
									type="number"
									min={DLP_FOREIGN_CARDS_HOURLY_MIN}
									max={DLP_FOREIGN_CARDS_HOURLY_MAX}
									step={1}
									value={foreignLimit}
									onChange={(e) => {
										setForeignLimit(e.target.value);
										if (policyError) setPolicyError(null);
									}}
									data-testid="dlp-foreign-limit-input"
								/>
							</div>

							{policyError ? (
								<p className="m-0 text-xs text-[var(--bad-fg)]" role="alert">
									{policyError}
								</p>
							) : null}

							<div className="flex justify-end">
								<DenteButton
									type="submit"
									variant="primary"
									size="sm"
									clinicalAutonomy={true}
									loading={isSavingPolicy}
									className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
									data-testid="btn-save-dlp-policy"
								>
									Сохранить правила защиты
								</DenteButton>
							</div>
						</form>

						<form
							onSubmit={(e) => void handleIssueApproval(e)}
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-4 space-y-3"
						>
							<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
								<KeyRound className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
								<span>Разовое подтверждение выгрузки</span>
							</div>
							<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
								<div className="flex flex-col gap-1.5">
									<span className="text-xs font-medium text-[var(--ink-2)]">
										Что выгружаем
									</span>
									<DenteSelect
										ariaLabel="Тип выгрузки"
										value={exportScope}
										onChange={(val) => {
											const match = EXPORT_SCOPE_OPTIONS.find(
												(opt) => opt.value === val,
											);
											if (match) setExportScope(match.value);
										}}
										options={EXPORT_SCOPE_OPTIONS.map((opt) => ({
											value: opt.value,
											label: opt.label,
										}))}
									/>
								</div>
								<div className="flex flex-col gap-1.5">
									<span className="text-xs font-medium text-[var(--ink-2)]">
										Способ подтверждения
									</span>
									<DenteSelect
										ariaLabel="Способ подтверждения"
										value={verificationMethod}
										onChange={(val) => {
											if (
												val === "password_reauth" ||
												val === "telegram_otp" ||
												val === "totp"
											) {
												setVerificationMethod(val);
											}
										}}
										options={[
											{ value: "password_reauth", label: "Пароль владельца" },
											{ value: "telegram_otp", label: "Код в Telegram" },
											{ value: "totp", label: "Код приложения" },
										]}
									/>
								</div>
								<DenteInput
									label="Пароль или одноразовый код"
									type="password"
									value={verificationSecret}
									onChange={(e) => setVerificationSecret(e.target.value)}
									placeholder="Введите подтверждение"
									data-testid="dlp-approval-secret-input"
								/>
							</div>
							<div className="flex flex-wrap justify-end gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isApprovalBusy}
									onClick={() => void handleSendOtpChallenge()}
									data-testid="btn-dlp-send-otp"
								>
									Запросить код в Telegram
								</DenteButton>
								<DenteButton
									type="submit"
									variant="secondary"
									size="sm"
									loading={isApprovalBusy}
									data-testid="btn-dlp-issue-approval"
								>
									Подтвердить выгрузку
								</DenteButton>
							</div>
							{approvalNotice ? (
								<p className="m-0 text-xs text-[var(--ok-fg)]">{approvalNotice}</p>
							) : null}
							{approvalError ? (
								<p className="m-0 text-xs text-[var(--bad-fg)]" role="alert">
									{approvalError}
								</p>
							) : null}
						</form>

						<div className="space-y-2">
							<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
								<ShieldAlert className="w-4 h-4 text-[var(--warn-fg)] shrink-0" />
								<span>События контроля базы</span>
							</div>
							{incidents.length === 0 ? (
								<DenteEmptyState
									icon={<CheckCircle2 className="w-9 h-9" />}
									title="Подозрительных выгрузок не зафиксировано"
									description="События появятся здесь автоматически, если кто-то превысит часовой лимит просмотра чужих карт или попробует выгрузить базу."
								/>
							) : (
								<div className="space-y-2" data-testid="dlp-incidents-list">
									{incidents.map((incident) => (
										<div
											key={incident.id}
											className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
										>
											<div className="min-w-0 space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="text-sm font-semibold text-[var(--ink)]">
														{TRIGGER_KIND_LABELS_RU[incident.triggerKind]}
													</span>
													<DenteBadge
														tone={
															incident.status === "open"
																? "warning"
																: incident.status === "confirmed_leak"
																	? "danger"
																	: "success"
														}
													>
														{incident.status === "open"
															? "Требует проверки"
															: incident.status === "confirmed_leak"
																? "Нарушение"
																: "Закрыто"}
													</DenteBadge>
												</div>
												<div className="text-xs text-[var(--ink-muted)]">
													Зафиксировано: {incident.observedCount} при пороге{" "}
													{incident.thresholdValue}
												</div>
											</div>
											{incident.status === "open" ? (
												<div className="flex flex-wrap gap-2 shrink-0">
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														loading={resolvingId === incident.id}
														onClick={() =>
															void handleResolveIncident(
																incident.id,
																"acknowledged_benign",
															)
														}
													>
														Штатная работа
													</DenteButton>
													<DenteButton
														type="button"
														variant="destructive-ghost"
														size="sm"
														loading={resolvingId === incident.id}
														onClick={() =>
															void handleResolveIncident(
																incident.id,
																"confirmed_leak",
															)
														}
													>
														Подтвердить утечку
													</DenteButton>
												</div>
											) : null}
										</div>
									))}
								</div>
							)}
						</div>
					</>
				)}
			</div>
		</DenteCard>
	);
};
