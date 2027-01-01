/**
 * @file apps/web/src/components/settings/integrations/MedflexSettingsTab.tsx
 * @description Панель настроек интеграции с агрегаторами МедФлекс и ПроДокторов.
 * Мандаты 8d, 8e, 8am, 8bi (Apple HIG, 1 Primary CTA, Sentence case, токены CSS).
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import {
	Check,
	Clock,
	Copy,
	Globe,
	RefreshCw,
	Save,
	UserCheck,
} from "lucide-react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	readSettingsErrorMessage,
	settingsMutateVoid,
	settingsRequestRawResult,
} from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import {
	copyToClinicClipboard,
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteStatusBanner,
	DenteVirtualTable,
} from "../../ui";

function formatEventTimestampInClinicTz(iso: string, clinicTimezone: string): string {
	if (!iso) return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY HH:mm");
}

export interface MedflexSettings {
	id?: string;
	organizationId?: string;
	clinicExternalId: string;
	apiKey: string;
	webhookSecret: string;
	hasApiKey?: boolean;
	hasWebhookSecret?: boolean;
	apiKeyMasked?: string | null;
	webhookSecretMasked?: string | null;
	isActive: boolean;
	autoConfirmBookings: boolean;
	defaultChairId: string | null;
}

export interface DoctorMappingItem {
	staffId: string;
	fullName: string;
	role: string;
	specialties: string[];
	externalDoctorId: string;
	isSyncEnabled: boolean;
}

export interface WebhookLogItem {
	id: string;
	eventType: string;
	deliveryId: string;
	status: string;
	errorMessage: string | null;
	createdAt: string;
}

const COPY_FEEDBACK_RESET_MS = 2000;

export const MedflexSettingsTab: React.FC = () => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const [settings, setSettings] = useState<MedflexSettings>({
		clinicExternalId: "",
		apiKey: "",
		webhookSecret: "",
		isActive: false,
		autoConfirmBookings: false,
		defaultChairId: null,
	});
	const [savedClinicExternalId, setSavedClinicExternalId] = useState("");
	const [doctors, setDoctors] = useState<DoctorMappingItem[]>([]);
	const [logs, setLogs] = useState<WebhookLogItem[]>([]);
	const [mappingsError, setMappingsError] = useState<string | null>(null);
	const [logsError, setLogsError] = useState<string | null>(null);
	const [logsForbiddenMessage, setLogsForbiddenMessage] = useState<string | null>(null);
	const [hasLoadedSettings, setHasLoadedSettings] = useState(false);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [copiedField, setCopiedField] = useState<string | null>(null);
	const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (copyResetTimerRef.current !== null) {
				clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	const origin = typeof window !== "undefined" ? window.location.origin : "";
	const trimmedSavedExternalId = savedClinicExternalId.trim();
	const hasSavedExternalClinicId = trimmedSavedExternalId.length > 0;
	const hasUnsavedExternalId =
		settings.clinicExternalId.trim() !== trimmedSavedExternalId;
	const encodedExternalId = encodeURIComponent(trimmedSavedExternalId);
	const pricelistUrl = hasSavedExternalClinicId
		? `${origin}/api/integrations/medflex/${encodedExternalId}/pricelist.xml`
		: null;
	const webhookUrl = hasSavedExternalClinicId
		? `${origin}/api/integrations/medflex/${encodedExternalId}/webhook/booking`
		: null;

	const loadData = useCallback(async () => {
		setIsLoading(true);
		try {
			// 1. Загрузка настроек
			const settingsRes = await settingsRequestRawResult(
				"GET",
				"/api/integrations/medflex/settings",
			);
			if (settingsRes.ok) {
				const rawSettings = isPlainRecord(settingsRes.data)
					? settingsRes.data.settings
					: null;
				if (isPlainRecord(rawSettings)) {
					const loadedExternalId =
						typeof rawSettings.clinicExternalId === "string"
							? rawSettings.clinicExternalId
							: "";
					setSavedClinicExternalId(loadedExternalId);
					setSettings({
						...(typeof rawSettings.id === "string" ? { id: rawSettings.id } : {}),
						...(typeof rawSettings.organizationId === "string"
							? { organizationId: rawSettings.organizationId }
							: {}),
						clinicExternalId: loadedExternalId,
						apiKey: "",
						webhookSecret: "",
						hasApiKey:
							typeof rawSettings.hasApiKey === "boolean"
								? rawSettings.hasApiKey
								: Boolean(typeof rawSettings.apiKey === "string" && rawSettings.apiKey.trim()),
						hasWebhookSecret:
							typeof rawSettings.hasWebhookSecret === "boolean"
								? rawSettings.hasWebhookSecret
								: Boolean(
										typeof rawSettings.webhookSecret === "string" &&
											rawSettings.webhookSecret.trim(),
									),
						apiKeyMasked:
							typeof rawSettings.apiKeyMasked === "string"
								? rawSettings.apiKeyMasked
								: null,
						webhookSecretMasked:
							typeof rawSettings.webhookSecretMasked === "string"
								? rawSettings.webhookSecretMasked
								: null,
						isActive:
							typeof rawSettings.isActive === "boolean" ? rawSettings.isActive : false,
						autoConfirmBookings:
							typeof rawSettings.autoConfirmBookings === "boolean"
								? rawSettings.autoConfirmBookings
								: false,
						defaultChairId:
							typeof rawSettings.defaultChairId === "string"
								? rawSettings.defaultChairId
								: null,
					});
				}
				setHasLoadedSettings(true);
			} else {
				showToast(actionFailureToast("Не удалось загрузить настройки МедФлекс", settingsRes.status), "error");
			}

			// 2. Загрузка маппингов врачей
			const mappingsRes = await settingsRequestRawResult(
				"GET",
				"/api/integrations/medflex/doctor-mappings",
			);
			if (mappingsRes.ok && isPlainRecord(mappingsRes.data) && Array.isArray(mappingsRes.data.mappings)) {
				const nextDoctors: DoctorMappingItem[] = [];
				for (const item of mappingsRes.data.mappings) {
					if (!isPlainRecord(item) || typeof item.staffId !== "string") continue;
					nextDoctors.push({
						staffId: item.staffId,
						fullName: typeof item.fullName === "string" ? item.fullName : "",
						role: typeof item.role === "string" ? item.role : "",
						specialties: Array.isArray(item.specialties)
							? item.specialties.filter((s): s is string => typeof s === "string")
							: [],
						externalDoctorId:
							typeof item.externalDoctorId === "string" ? item.externalDoctorId : "",
						isSyncEnabled:
							typeof item.isSyncEnabled === "boolean" ? item.isSyncEnabled : false,
					});
				}
				setDoctors(nextDoctors);
				setMappingsError(null);
			} else if (mappingsRes.status === 403) {
				clientLogger.warn("[MedflexSettingsTab] Doctor mappings forbidden", { status: mappingsRes.status });
				setMappingsError("Сопоставление врачей доступно сотрудникам с правом управления расписанием и интеграциями.");
			} else {
				const msg = actionFailureToast("Не удалось загрузить сопоставления врачей", mappingsRes.status);
				clientLogger.warn("[MedflexSettingsTab] Failed to load doctor mappings", { status: mappingsRes.status });
				setMappingsError(msg);
				showToast(msg, "warning");
			}

			// 3. Загрузка последних входящих уведомлений
			const logsRes = await settingsRequestRawResult(
				"GET",
				"/api/integrations/medflex/webhook-logs?limit=15",
			);
			if (logsRes.ok && isPlainRecord(logsRes.data) && Array.isArray(logsRes.data.logs)) {
				const nextLogs: WebhookLogItem[] = [];
				for (const item of logsRes.data.logs) {
					if (!isPlainRecord(item) || typeof item.id !== "string") continue;
					nextLogs.push({
						id: item.id,
						eventType: typeof item.eventType === "string" ? item.eventType : "",
						deliveryId: typeof item.deliveryId === "string" ? item.deliveryId : "",
						status: typeof item.status === "string" ? item.status : "",
						errorMessage: typeof item.errorMessage === "string" ? item.errorMessage : null,
						createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
					});
				}
				setLogs(nextLogs);
				setLogsError(null);
				setLogsForbiddenMessage(null);
			} else if (logsRes.status === 403) {
				clientLogger.warn("[MedflexSettingsTab] Incoming event logs forbidden", { status: logsRes.status });
				setLogs([]);
				setLogsError(null);
				setLogsForbiddenMessage("Журнал входящих событий доступен медицинскому персоналу.");
			} else {
				const msg = actionFailureToast("Не удалось загрузить журнал входящих событий", logsRes.status);
				clientLogger.warn("[MedflexSettingsTab] Failed to load incoming event logs", { status: logsRes.status });
				setLogsForbiddenMessage(null);
				setLogsError(msg);
				showToast(msg, "warning");
			}
		} catch (e) {
			clientLogger.error("Ошибка загрузки данных MedFlex:", e);
			showToast("Не удалось загрузить данные МедФлекс — нет связи с сервером. Нажмите «Обновить».", "error");
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	const handleCopy = (text: string, fieldKey: string) => {
		void copyToClinicClipboard(text).then((copied) => {
			if (!copied) {
				showToast("Не удалось скопировать ссылку в буфер обмена", "warning");
				return;
			}
			setCopiedField(fieldKey);
			showToast("Ссылка скопирована в буфер обмена", "success");
			if (copyResetTimerRef.current !== null) {
				clearTimeout(copyResetTimerRef.current);
			}
			copyResetTimerRef.current = setTimeout(() => {
				copyResetTimerRef.current = null;
				setCopiedField(null);
			}, COPY_FEEDBACK_RESET_MS);
		});
	};

	const handleGenerateSecret = async () => {
		try {
			const res = await settingsRequestRawResult(
				"POST",
				"/api/integrations/medflex/settings/generate-secret",
			);
			if (res.ok && isPlainRecord(res.data) && typeof res.data.secret === "string") {
				const secret = res.data.secret;
				setSettings((prev) => ({ ...prev, webhookSecret: secret }));
				showToast("Создан новый ключ подписи. Нажмите «Сохранить настройки», чтобы он начал работать.", "info");
			} else if (!res.ok) {
				showToast("Не удалось создать новый ключ подписи. Текущий ключ не изменился — попробуйте снова.", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[MedflexSettingsTab] Ошибка генерации секрета:", err);
			showToast("Не удалось создать новый ключ подписи. Текущий ключ не изменился — попробуйте снова.", "error");
		}
	};

	const handleDoctorChange = (staffId: string, externalDoctorId: string, isSyncEnabled: boolean) => {
		setDoctors((prev) =>
			prev.map((d) => (d.staffId === staffId ? { ...d, externalDoctorId, isSyncEnabled } : d)),
		);
	};

	const handleSaveAll = async () => {
		setIsSaving(true);
		try {
			const trimmedApiKey = settings.apiKey.trim();
			const trimmedWebhookSecret = settings.webhookSecret.trim();
			const settingsPayload = {
				...(settings.clinicExternalId.trim()
					? { clinicExternalId: settings.clinicExternalId.trim() }
					: {}),
				...(trimmedApiKey && !trimmedApiKey.startsWith("••••")
					? { apiKey: trimmedApiKey }
					: {}),
				...(trimmedWebhookSecret && !trimmedWebhookSecret.startsWith("••••")
					? { webhookSecret: trimmedWebhookSecret }
					: {}),
				isActive: settings.isActive,
				autoConfirmBookings: settings.autoConfirmBookings,
				defaultChairId: settings.defaultChairId,
			};
			await settingsMutateVoid(
				"PUT",
				"/api/integrations/medflex/settings",
				settingsPayload,
				undefined,
				"Не удалось сохранить настройки",
			);

			await settingsMutateVoid(
				"PUT",
				"/api/integrations/medflex/doctor-mappings",
				{
					mappings: doctors.map((d) => ({
						staffId: d.staffId,
						externalDoctorId: d.externalDoctorId,
						isSyncEnabled: d.isSyncEnabled,
					})),
				},
				undefined,
				"Не удалось сохранить сопоставления врачей",
			);

			showToast("Настройки интеграции сохранены", "success");
			void loadData();
		} catch (e) {
			showToast(readSettingsErrorMessage(e, "Не удалось сохранить настройки — изменения остались в форме. Попробуйте снова."), "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="space-y-6">
			{/* Карточка 1: Шапка и статус */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
					<div className="flex items-start gap-3.5">
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)]">
							<Globe className="h-6 w-6" />
						</div>
						<div>
							<div className="flex items-center gap-2">
								<h2 className="text-base font-semibold text-[var(--ink)]">
									МедФлекс и ПроДокторов
								</h2>
								<span
									className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
										hasLoadedSettings && settings.isActive
											? "bg-[var(--success-soft)] text-[var(--success)]"
											: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
									}`}
								>
									{!hasLoadedSettings
										? "Загрузка"
										: settings.isActive
											? "Активно"
											: "Отключено"}
								</span>
							</div>
							<p className="mt-1 text-sm text-[var(--ink-muted)]">
								Выгрузка прейскуранта услуг по номенклатуре, синхронизация свободных слотов расписания и приём онлайн-записи
							</p>
						</div>
					</div>

					<div className="flex items-center gap-3">
						<DenteCheckbox
							checked={settings.isActive}
							onCheckedChange={(checked) =>
								setSettings((prev) => ({ ...prev, isActive: checked }))
							}
							label="Включить интеграцию"
						/>
					</div>
				</div>

				{/* Параметры подключения */}
				<div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
					<DenteInput
						type="text"
						label="Идентификатор клиники в МедФлекс"
						value={settings.clinicExternalId}
						onChange={(e) => setSettings((prev) => ({ ...prev, clinicExternalId: e.target.value }))}
						placeholder="Например: clinic-7890"
						hint="Используется для персонального маршрута выгрузки прейскуранта и слотов"
					/>

					<DenteInput
						type="password"
						label="Токен интеграции (необязательно)"
						value={settings.apiKey}
						onChange={(e) => setSettings((prev) => ({ ...prev, apiKey: e.target.value }))}
						placeholder={
							settings.hasApiKey
								? `Сохранён: ${settings.apiKeyMasked ?? "••••"}`
								: "Вставьте токен из личного кабинета"
						}
						hint={
							settings.hasApiKey
								? "Оставьте поле пустым, чтобы не менять текущий токен."
								: "Ключ доступа к методам обмена с агрегатором"
						}
					/>

					<div className="md:col-span-2">
						<label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
							Ключ проверки подписи уведомлений
						</label>
						<div className="flex flex-col sm:flex-row gap-2">
							<div className="flex-1 min-w-0">
								<DenteInput
									type="password"
									aria-label="Ключ проверки подписи уведомлений"
									value={settings.webhookSecret}
									onChange={(e) => setSettings((prev) => ({ ...prev, webhookSecret: e.target.value }))}
									placeholder={
										settings.hasWebhookSecret
											? `Сохранён: ${settings.webhookSecretMasked ?? "••••"}`
											: "Ключ для проверки подписи"
									}
									className="font-mono"
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								onClick={handleGenerateSecret}
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Сгенерировать</span>
							</DenteButton>
						</div>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							{settings.hasWebhookSecret
								? "Ключ уже сохранён на сервере — оставьте поле пустым, чтобы не менять его. После генерации нового ключа нажмите «Сохранить настройки»."
								: "Укажите этот ключ в личном кабинете МедФлекс для криптографической защиты от поддельных записей"}
						</p>
					</div>

					<div className="md:col-span-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
						<DenteCheckbox
							checked={settings.autoConfirmBookings}
							onCheckedChange={(checked) =>
								setSettings((prev) => ({ ...prev, autoConfirmBookings: checked }))
							}
							label="Автоматически подтверждать запись"
							description="При включении запись сразу переходит в статус «Подтверждён». При выключении остаётся «Запланирован» для модерации регистратором."
						/>
					</div>
				</div>
			</div>

			{/* Карточка 2: Ссылки для агрегатора */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<h3 className="text-sm font-semibold text-[var(--ink)]">
					Ссылки для настройки в личном кабинете агрегатора
				</h3>
				<p className="mt-1 text-xs text-[var(--ink-muted)]">
					{hasSavedExternalClinicId && !hasUnsavedExternalId
						? "Скопируйте ссылки и вставьте их в настройки кабинета МедФлекс или ПроДокторов."
						: "Сначала укажите идентификатор клиники выше и нажмите «Сохранить настройки»."}
				</p>

				{pricelistUrl && webhookUrl && !hasUnsavedExternalId ? (
					<div className="mt-4 space-y-3.5">
						{/* Ссылка на выгрузку прейскуранта */}
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-medium text-[var(--ink)]">
									Ссылка на выгрузку прейскуранта
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleCopy(pricelistUrl, "xml")}
									data-testid="medflex-copy-pricelist-url"
									leftIcon={
										copiedField === "xml"
											? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" aria-hidden="true" />
											: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									}
								>
									<span>{copiedField === "xml" ? "Скопировано" : "Копировать"}</span>
								</DenteButton>
							</div>
							<div className="mt-1.5 break-all font-mono text-xs text-[var(--ink-muted)]">
								{pricelistUrl}
							</div>
						</div>

						{/* Ссылка для приёма онлайн-записи */}
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-medium text-[var(--ink)]">
									Ссылка для приёма онлайн-записи
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleCopy(webhookUrl, "webhook")}
									data-testid="medflex-copy-webhook-url"
									leftIcon={
										copiedField === "webhook"
											? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" aria-hidden="true" />
											: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									}
								>
									<span>{copiedField === "webhook" ? "Скопировано" : "Копировать"}</span>
								</DenteButton>
							</div>
							<div className="mt-1.5 break-all font-mono text-xs text-[var(--ink-muted)]">
								{webhookUrl}
							</div>
						</div>
					</div>
				) : (
					<div
						className="mt-4 rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5 text-xs text-[var(--ink-muted)]"
						data-testid="medflex-urls-pending-clinic-id"
					>
						{hasUnsavedExternalId && hasSavedExternalClinicId
							? "Идентификатор клиники изменён — сохраните настройки, чтобы обновить рабочие ссылки."
							: "Рабочие ссылки появятся здесь после ввода и сохранения идентификатора клиники."}
					</div>
				)}
			</div>

			{/* Карточка 3: Маппинг врачей */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<div className="flex items-center justify-between">
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Сопоставление врачей клиники
						</h3>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							Укажите код врача на портале ПроДокторов для каждого специалиста клиники
						</p>
					</div>
					<span className="text-xs text-[var(--ink-muted)]">
						Всего врачей: {doctors.length}
					</span>
				</div>

				{mappingsError ? (
					<div className="mt-3" data-testid="medflex-mappings-error">
						<DenteStatusBanner
							tone="warning"
							message={mappingsError}
							actionLabel="Повторить"
							onAction={() => void loadData()}
						/>
					</div>
				) : null}

				<div className="mt-4">
					<DenteVirtualTable
						rows={doctors}
						getRowKey={(doc) => doc.staffId}
						rowHeightPx={60}
						containerHeightPx={360}
						ariaLabel="Сопоставление врачей клиники"
						emptyState={
							<DenteEmptyState
								icon={<UserCheck className="w-8 h-8 stroke-1" />}
								title="Активных врачей для сопоставления пока нет"
								description="Добавьте врачей в разделе «Настройки → Персонал», после чего они появятся здесь."
							/>
						}
						columns={[
							{
								key: "doctor",
								header: "Врач клиники",
								widthClass: "min-w-[180px]",
								render: (doc) => (
									<div>
										<div className="font-medium text-[var(--ink)]">{doc.fullName}</div>
										<div className="text-xs text-[var(--ink-muted)]">
											{doc.specialties.length > 0 ? doc.specialties.join(", ") : doc.role}
										</div>
									</div>
								),
							},
							{
								key: "externalId",
								header: "Код врача на портале",
								render: (doc) => (
									<div className="max-w-xs">
										<DenteInput
											type="text"
											aria-label={`Код врача ${doc.fullName}`}
											value={doc.externalDoctorId}
											onChange={(e) => handleDoctorChange(doc.staffId, e.target.value, doc.isSyncEnabled)}
											placeholder="Код врача на ПроДокторов"
										/>
									</div>
								),
							},
							{
								key: "sync",
								header: "Синхронизация",
								align: "right",
								render: (doc) => (
									<DenteCheckbox
										checked={doc.isSyncEnabled}
										onCheckedChange={(checked) =>
											handleDoctorChange(doc.staffId, doc.externalDoctorId, checked)
										}
										label="Активен"
									/>
								),
							},
						]}
						renderMobileCard={(doc) => (
							<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2.5">
								<div className="flex items-start justify-between gap-2">
									<div>
										<div className="font-medium text-sm text-[var(--ink)]">{doc.fullName}</div>
										<div className="text-xs text-[var(--ink-muted)]">
											{doc.specialties.length > 0 ? doc.specialties.join(", ") : doc.role}
										</div>
									</div>
									<DenteCheckbox
										checked={doc.isSyncEnabled}
										onCheckedChange={(checked) =>
											handleDoctorChange(doc.staffId, doc.externalDoctorId, checked)
										}
										label="Активен"
									/>
								</div>
								<DenteInput
									type="text"
									aria-label={`Код врача ${doc.fullName}`}
									value={doc.externalDoctorId}
									onChange={(e) => handleDoctorChange(doc.staffId, e.target.value, doc.isSyncEnabled)}
									placeholder="Код врача на ПроДокторов"
								/>
							</div>
						)}
					/>
				</div>
			</div>

			{/* Карточка 4: Журнал последних входящих событий */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<div className="flex items-center justify-between gap-2">
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Журнал последних входящих событий
						</h3>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							История доставки и обработки запросов от МедФлекс и ПроДокторов
						</p>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={loadData}
						aria-busy={isLoading}
						leftIcon={
							<RefreshCw
								className={`w-3.5 h-3.5 shrink-0${isLoading ? " animate-spin" : ""}`}
								aria-hidden="true"
							/>
						}
					>
						<span>Обновить</span>
					</DenteButton>
				</div>

				{logsForbiddenMessage ? (
					<div
						className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5 text-xs text-[var(--ink-muted)]"
						data-testid="medflex-logs-forbidden"
					>
						{logsForbiddenMessage}
					</div>
				) : logsError ? (
					<div className="mt-3" data-testid="medflex-logs-error">
						<DenteStatusBanner
							tone="warning"
							message={logsError}
							actionLabel="Повторить"
							onAction={() => void loadData()}
						/>
					</div>
				) : null}

				{!logsForbiddenMessage ? (
				<div className="mt-4">
					<DenteVirtualTable
						rows={logs}
						getRowKey={(log) => log.id}
						rowHeightPx={48}
						containerHeightPx={320}
						ariaLabel="Журнал последних входящих событий"
						emptyState={
							<DenteEmptyState
								icon={<Clock className="w-8 h-8 stroke-1" />}
								title="Входящих записей пока нет"
								description="После подключения ссылок в кабинете агрегатора новые записи и отмены появятся в этом журнале."
							/>
						}
						columns={[
							{
								key: "createdAt",
								header: "Дата и время",
								render: (log) => (
									<span className="text-xs text-[var(--ink)]">
										{formatEventTimestampInClinicTz(log.createdAt, clinicTimezone)}
									</span>
								),
							},
							{
								key: "eventType",
								header: "Событие",
								render: (log) => (
									<span className="text-xs font-medium text-[var(--ink)]">
										{log.eventType === "booking_created"
											? "Новая запись"
											: log.eventType === "booking_cancelled"
												? "Отмена записи"
												: log.eventType}
									</span>
								),
							},
							{
								key: "deliveryId",
								header: "Номер доставки",
								render: (log) => <span className="font-mono text-xs text-[var(--ink-muted)]">{log.deliveryId}</span>,
							},
							{
								key: "status",
								header: "Статус",
								align: "right",
								render: (log) => (
									<DenteBadge
										tone={
											log.status === "processed"
												? "success"
												: log.status === "conflict"
													? "warning"
													: log.status === "error"
														? "danger"
														: "neutral"
										}
									>
										{log.status === "processed"
											? "Обработано"
											: log.status === "conflict"
												? "Конфликт"
												: log.status === "error"
													? "Сбой"
													: "Игнорировано"}
									</DenteBadge>
								),
							},
						]}
						renderMobileCard={(log) => (
							<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-semibold text-[var(--ink)]">
										{log.eventType === "booking_created"
											? "Новая запись"
											: log.eventType === "booking_cancelled"
												? "Отмена записи"
												: log.eventType}
									</span>
									<DenteBadge
										tone={
											log.status === "processed"
												? "success"
												: log.status === "conflict"
													? "warning"
													: log.status === "error"
														? "danger"
														: "neutral"
										}
									>
										{log.status === "processed"
											? "Обработано"
											: log.status === "conflict"
												? "Конфликт"
												: log.status === "error"
													? "Сбой"
													: "Игнорировано"}
									</DenteBadge>
								</div>
								<div className="flex items-center justify-between gap-2 text-[var(--ink-muted)]">
									<span>{formatEventTimestampInClinicTz(log.createdAt, clinicTimezone)}</span>
									<span className="font-mono">{log.deliveryId}</span>
								</div>
							</div>
						)}
					/>
				</div>
				) : null}
			</div>

			<div className="flex items-center justify-end gap-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 shadow-xs">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleSaveAll}
					loading={isSaving}
					leftIcon={
						isSaving
							? <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
							: <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
					}
				>
					<span>{isSaving ? "Сохраняем" : "Сохранить настройки"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
