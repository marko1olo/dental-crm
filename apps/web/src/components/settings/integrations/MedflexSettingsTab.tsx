/**
 * @file apps/web/src/components/settings/integrations/MedflexSettingsTab.tsx
 * @description Панель настроек интеграции с агрегаторами МедФлекс и ПроДокторов.
 * Мандаты 8d, 8e, 8am, 8bi (Apple HIG, 1 Primary CTA, Sentence case, токены CSS).
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	AlertCircle,
	Check,
	CheckCircle2,
	Clock,
	Copy,
	ExternalLink,
	Globe,
	Key,
	RefreshCw,
	Save,
	ShieldCheck,
	UserCheck,
} from "lucide-react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable } from "../../ui";

function getAuthHeaders(): Record<string, string> {
	return { "Content-Type": "application/json", ...getDenteAuthHeaders() };
}

export interface MedflexSettings {
	id?: string;
	organizationId?: string;
	clinicExternalId: string;
	apiKey: string;
	webhookSecret: string;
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

export const MedflexSettingsTab: React.FC = () => {
	const [settings, setSettings] = useState<MedflexSettings>({
		clinicExternalId: "",
		apiKey: "",
		webhookSecret: "",
		isActive: true,
		autoConfirmBookings: true,
		defaultChairId: null,
	});
	const [doctors, setDoctors] = useState<DoctorMappingItem[]>([]);
	const [logs, setLogs] = useState<WebhookLogItem[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [copiedField, setCopiedField] = useState<string | null>(null);

	const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:5173";
	const pricelistUrl = settings.clinicExternalId
		? `${origin}/api/integrations/medflex/${settings.clinicExternalId}/pricelist.xml`
		: `${origin}/api/integrations/medflex/pricelist.xml`;
	const webhookUrl = settings.clinicExternalId
		? `${origin}/api/integrations/medflex/${settings.clinicExternalId}/webhook/booking`
		: `${origin}/api/integrations/medflex/webhook/booking`;

	const loadData = useCallback(async () => {
		setIsLoading(true);
		try {
			const headers = getAuthHeaders();

			// 1. Загрузка настроек
			const settingsRes = await fetch("/api/integrations/medflex/settings", { headers });
			if (settingsRes.ok) {
				const settingsJson = await settingsRes.json();
				if (settingsJson.settings) {
					setSettings(settingsJson.settings);
				}
			} else {
				showToast(`Не удалось загрузить настройки МедФлекс (${settingsRes.status})`, "error");
			}

			// 2. Загрузка маппингов врачей
			const mappingsRes = await fetch("/api/integrations/medflex/doctor-mappings", { headers });
			if (mappingsRes.ok) {
				const mappingsJson = await mappingsRes.json();
				if (Array.isArray(mappingsJson.mappings)) {
					setDoctors(mappingsJson.mappings);
				}
			}

			// 3. Загрузка последних вебхуков
			const logsRes = await fetch("/api/integrations/medflex/webhook-logs?limit=15", { headers });
			if (logsRes.ok) {
				const logsJson = await logsRes.json();
				if (Array.isArray(logsJson.logs)) {
					setLogs(logsJson.logs);
				}
			}
		} catch (e) {
			clientLogger.error("Ошибка загрузки данных MedFlex:", e);
			showToast("Не удалось загрузить данные интеграции МедФлекс", "error");
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	const handleCopy = (text: string, fieldKey: string) => {
		if (navigator.clipboard) {
			void navigator.clipboard.writeText(text);
			setCopiedField(fieldKey);
			showToast("Ссылка скопирована в буфер обмена", "success");
			setTimeout(() => setCopiedField(null), 2000);
		}
	};

	const handleGenerateSecret = async () => {
		try {
			const headers = getAuthHeaders();
			const res = await fetch("/api/integrations/medflex/settings/generate-secret", {
				method: "POST",
				headers,
			});
			if (res.ok) {
				const json = await res.json();
				if (json.secret) {
					setSettings((prev) => ({ ...prev, webhookSecret: json.secret }));
					showToast("Сгенерирован новый криптографический секрет", "info");
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[MedflexSettingsTab] Ошибка генерации секрета:", err);
			showToast("Не удалось сгенерировать секрет", "error");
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
			const headers = getAuthHeaders();

			// Сохранение настроек
			const settingsRes = await fetch("/api/integrations/medflex/settings", {
				method: "PUT",
				headers,
				body: JSON.stringify(settings),
			});

			if (!settingsRes.ok) {
				throw new Error("Не удалось сохранить настройки");
			}

			// Сохранение маппингов врачей
			const mappingsRes = await fetch("/api/integrations/medflex/doctor-mappings", {
				method: "PUT",
				headers,
				body: JSON.stringify({
					mappings: doctors.map((d) => ({
						staffId: d.staffId,
						externalDoctorId: d.externalDoctorId,
						isSyncEnabled: d.isSyncEnabled,
					})),
				}),
			});

			if (!mappingsRes.ok) {
				throw new Error("Не удалось сохранить сопоставления врачей");
			}

			showToast("Настройки интеграции успешно сохранены", "success");
			void loadData();
		} catch (e) {
			showToast(e instanceof Error ? e.message : "Ошибка при сохранении", "error");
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
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)]/10 text-[var(--primary)]">
							<Globe className="h-6 w-6" />
						</div>
						<div>
							<div className="flex items-center gap-2">
								<h2 className="text-base font-semibold text-[var(--ink)]">
									МедФлекс и ПроДокторов
								</h2>
								<span
									className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
										settings.isActive
											? "bg-[var(--success-soft)] text-[var(--success)]"
											: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
									}`}
								>
									{settings.isActive ? "Активно" : "Отключено"}
								</span>
							</div>
							<p className="mt-1 text-sm text-[var(--ink-muted)]">
								Выгрузка прейскуранта услуг по номенклатуре, синхронизация свободных слотов расписания и приём онлайн-записи
							</p>
						</div>
					</div>

					<div className="flex items-center gap-3">
						<label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--ink)] select-none">
							<input
								type="checkbox"
								checked={settings.isActive}
								onChange={(e) => setSettings((prev) => ({ ...prev, isActive: e.target.checked }))}
								className="h-4 w-4 rounded-md border-[var(--line)] text-[var(--primary)] focus:ring-[var(--primary)]"
							/>
							<span>Включить интеграцию</span>
						</label>
					</div>
				</div>

				{/* Параметры подключения */}
				<div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
					<div>
						<label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
							Идентификатор клиники в МедФлекс (Clinic ID)
						</label>
						<input
							type="text"
							value={settings.clinicExternalId}
							onChange={(e) => setSettings((prev) => ({ ...prev, clinicExternalId: e.target.value }))}
							placeholder="Например: clinic-7890"
							className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] placeholder-[var(--ink-muted)]/50 focus:border-[var(--primary)] focus:outline-hidden"
						/>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							Используется для персонального маршрута выгрузки прейскуранта и слотов
						</p>
					</div>

					<div>
						<label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
							API Токен интеграции (при наличии)
						</label>
						<input
							type="password"
							value={settings.apiKey}
							onChange={(e) => setSettings((prev) => ({ ...prev, apiKey: e.target.value }))}
							placeholder="Вставьте токен из личного кабинета"
							className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] placeholder-[var(--ink-muted)]/50 focus:border-[var(--primary)] focus:outline-hidden"
						/>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							Токен для защищенного доступа к внешним методам агрегатора
						</p>
					</div>

					<div className="md:col-span-2">
						<label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
							Секрет проверки подписи вебхуков (HMAC-SHA256)
						</label>
						<div className="flex flex-col sm:flex-row gap-2">
							<input
								type="text"
								value={settings.webhookSecret}
								onChange={(e) => setSettings((prev) => ({ ...prev, webhookSecret: e.target.value }))}
								placeholder="Ключ для подписи x-medflex-signature"
								className="h-9 flex-1 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 font-mono text-sm text-[var(--ink)] placeholder-[var(--ink-muted)]/50 focus:border-[var(--primary)] focus:outline-hidden"
							/>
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
							Укажите этот ключ в личном кабинете МедФлекс для криптографической защиты от поддельных записей
						</p>
					</div>

					<div className="md:col-span-2">
						<label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 text-sm font-medium text-[var(--ink)] select-none">
							<input
								type="checkbox"
								checked={settings.autoConfirmBookings}
								onChange={(e) => setSettings((prev) => ({ ...prev, autoConfirmBookings: e.target.checked }))}
								className="h-4 w-4 rounded-md border-[var(--line)] text-[var(--primary)] focus:ring-[var(--primary)]"
							/>
							<div>
								<span>Автоматически подтверждать запись</span>
								<p className="text-xs font-normal text-[var(--ink-muted)]">
									При включении запись сразу переходит в статус «Подтверждён». При выключении остаётся «Запланирован» для модерации регистратором.
								</p>
							</div>
						</label>
					</div>
				</div>
			</div>

			{/* Карточка 2: Ссылки для агрегатора */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<h3 className="text-sm font-semibold text-[var(--ink)]">
					Ссылки для настройки в личном кабинете агрегатора
				</h3>
				<p className="mt-1 text-xs text-[var(--ink-muted)]">
					Скопируйте эти URL и вставьте их в соответствующие поля кабинета МедФлекс или ПроДокторов
				</p>

				<div className="mt-4 space-y-3.5">
					{/* Ссылка на XML */}
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-medium text-[var(--ink)]">
								URL XML-прейскуранта (YML-фид)
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleCopy(pricelistUrl, "xml")}
								leftIcon={
									copiedField === "xml"
										? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" aria-hidden="true" />
										: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								}
							>
								<span>{copiedField === "xml" ? "Скопировано" : "Копировать"}</span>
							</DenteButton>
						</div>
						<div className="mt-1.5 truncate font-mono text-xs text-[var(--ink-muted)]">
							{pricelistUrl}
						</div>
					</div>

					{/* Ссылка на Webhook */}
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-medium text-[var(--ink)]">
								URL входящего вебхука онлайн-записи
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleCopy(webhookUrl, "webhook")}
								leftIcon={
									copiedField === "webhook"
										? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" aria-hidden="true" />
										: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								}
							>
								<span>{copiedField === "webhook" ? "Скопировано" : "Копировать"}</span>
							</DenteButton>
						</div>
						<div className="mt-1.5 truncate font-mono text-xs text-[var(--ink-muted)]">
							{webhookUrl}
						</div>
					</div>
				</div>
			</div>

			{/* Карточка 3: Маппинг врачей */}
			<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs">
				<div className="flex items-center justify-between">
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Сопоставление врачей клиники
						</h3>
						<p className="mt-1 text-xs text-[var(--ink-muted)]">
							Укажите ID врача на портале ПроДокторов для каждого специалиста клиники
						</p>
					</div>
					<span className="text-xs text-[var(--ink-muted)]">
						Всего врачей: {doctors.length}
					</span>
				</div>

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
								title="В клинике пока нет активных врачей для сопоставления"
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
								header: "Внешний ID (ПроДокторов и МедФлекс)",
								render: (doc) => (
									<input
										type="text"
										value={doc.externalDoctorId}
										onChange={(e) => handleDoctorChange(doc.staffId, e.target.value, doc.isSyncEnabled)}
										placeholder="ID врача на ПроДокторов"
										className="h-8 w-full max-w-xs rounded-md border border-[var(--line)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)] placeholder-[var(--ink-muted)]/50 focus:border-[var(--primary)] focus:outline-hidden"
									/>
								),
							},
							{
								key: "sync",
								header: "Синхронизация",
								align: "right",
								render: (doc) => (
									<label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink)] select-none">
										<input
											type="checkbox"
											checked={doc.isSyncEnabled}
											onChange={(e) => handleDoctorChange(doc.staffId, doc.externalDoctorId, e.target.checked)}
											className="h-4 w-4 rounded-md border-[var(--line)] text-[var(--primary)] focus:ring-[var(--primary)]"
										/>
										<span>Активен</span>
									</label>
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
									<label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--ink)] shrink-0 select-none">
										<input
											type="checkbox"
											checked={doc.isSyncEnabled}
											onChange={(e) => handleDoctorChange(doc.staffId, doc.externalDoctorId, e.target.checked)}
											className="h-4 w-4 rounded-md border-[var(--line)] text-[var(--primary)] focus:ring-[var(--primary)]"
										/>
										<span>Активен</span>
									</label>
								</div>
								<input
									type="text"
									value={doc.externalDoctorId}
									onChange={(e) => handleDoctorChange(doc.staffId, e.target.value, doc.isSyncEnabled)}
									placeholder="ID врача на ПроДокторов"
									className="h-11 w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] placeholder-[var(--ink-muted)]/50 focus:border-[var(--primary)] focus:outline-hidden"
								/>
							</div>
						)}
					/>
				</div>
			</div>

			{/* Карточка 4: Журнал последних вебхуков */}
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
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Обновить</span>
					</DenteButton>
				</div>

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
								title="Входящих вебхуков пока не зафиксировано"
							/>
						}
						columns={[
							{
								key: "createdAt",
								header: "Дата и время",
								render: (log) => <span className="text-xs text-[var(--ink)]">{new Date(log.createdAt).toLocaleString("ru-RU")}</span>,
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
								header: "Идентификатор доставки",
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
													? "Ошибка"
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
													? "Ошибка"
													: "Игнорировано"}
									</DenteBadge>
								</div>
								<div className="flex items-center justify-between gap-2 text-[var(--ink-muted)]">
									<span>{new Date(log.createdAt).toLocaleString("ru-RU")}</span>
									<span className="font-mono">{log.deliveryId}</span>
								</div>
							</div>
						)}
					/>
				</div>
			</div>

			{/* Футер: ровно 1 Primary CTA кнопка (Мандат 8am) */}
			<div className="flex items-center justify-end gap-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 shadow-xs">
				<DenteButton
					type="button"
					variant="primary"
					onClick={handleSaveAll}
					loading={isSaving}
					leftIcon={
						isSaving
							? <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
							: <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
					}
				>
					<span>{isSaving ? "Сохранение..." : "Сохранить настройки"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
