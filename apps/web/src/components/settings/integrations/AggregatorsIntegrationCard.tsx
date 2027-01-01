import React, { useCallback, useEffect, useRef, useState } from "react";
import { canViewFinancialReports } from "@dental/shared";
import {
	CalendarCheck,
	Globe,
	RefreshCw,
	Save,
	TrendingUp,
	Wifi,
} from "lucide-react";
import {
	fetchAggregatorPublicSlotsApi,
	fetchAggregatorRoiApi,
	fetchAggregatorSettingsApi,
	probeAggregatorHealthApi,
	saveAggregatorSettingsApi,
	syncAggregatorAppointmentStatusApi,
	trackAggregatorSlotClickedApi,
	type AggregatorChannelClient,
	type AggregatorProbeResponse,
	type AggregatorRoiResponse,
	type AggregatorStoredChannelDto,
} from "../../../services/aggregatorsApi.js";
import { useAppStore } from "../../../store/appStore.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { showToast } from "../../GlobalToast.js";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
} from "../../ui";

const CHANNEL_OPTIONS: readonly {
	readonly value: AggregatorChannelClient;
	readonly label: string;
}[] = [
	{ value: "yandex_maps", label: "Яндекс Карты и Медицина" },
	{ value: "two_gis", label: "2ГИС Онлайн-запись" },
	{ value: "sberhealth", label: "СберЗдоровье" },
	{ value: "napopravku", label: "НаПоправку" },
	{ value: "idoctor_kz", label: "iDoctor (Казахстан)" },
	{ value: "one_zero_three_by", label: "103.by (Беларусь)" },
];

function isAggregatorChannel(val: string): val is AggregatorChannelClient {
	return CHANNEL_OPTIONS.some((o) => o.value === val);
}

export const AggregatorsIntegrationCard: React.FC = () => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const isSoloDoctor = clinicMode === "solo_doctor";
	const canViewRoiPnl =
		!isSoloDoctor && canViewFinancialReports(selectedWorkspaceRole);

	const [channels, setChannels] = useState<readonly AggregatorStoredChannelDto[]>([]);
	const [selectedChannel, setSelectedChannel] =
		useState<AggregatorChannelClient>("yandex_maps");
	const [clinicExternalId, setClinicExternalId] = useState("");
	const [webhookUrl, setWebhookUrl] = useState("");
	const [apiToken, setApiToken] = useState("");
	const [webhookSecret, setWebhookSecret] = useState("");
	const [apiTokenMasked, setApiTokenMasked] = useState<string | null>(null);
	const [webhookSecretMasked, setWebhookSecretMasked] = useState<string | null>(null);
	const [isEnabled, setIsEnabled] = useState(true);
	const [autoConfirm, setAutoConfirm] = useState(true);
	const [probeResult, setProbeResult] = useState<AggregatorProbeResponse | null>(null);
	const [slotsCountSummary, setSlotsCountSummary] = useState<string | null>(null);
	const [roiReport, setRoiReport] = useState<AggregatorRoiResponse | null>(null);
	const [bookingSyncRef, setBookingSyncRef] = useState("");
	const [clickVerifySlotIso, setClickVerifySlotIso] = useState("");
	const [clickVerifyId, setClickVerifyId] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const selectedChannelRef = useRef<AggregatorChannelClient>(selectedChannel);
	selectedChannelRef.current = selectedChannel;
	const isFormDirtyRef = useRef(false);

	const applyChannelToForm = useCallback(
		(list: readonly AggregatorStoredChannelDto[], channel: AggregatorChannelClient) => {
			const matched = list.find((c) => c.channel === channel);
			if (matched) {
				setClinicExternalId(matched.clinicExternalId);
				setWebhookUrl(matched.webhookUrl ?? "");
				setApiTokenMasked(matched.hasApiToken ? (matched.apiTokenMasked ?? "••••") : null);
				setWebhookSecretMasked(
					matched.hasWebhookSecret ? (matched.webhookSecretMasked ?? "••••") : null,
				);
				setIsEnabled(matched.isEnabled);
				setAutoConfirm(matched.autoConfirmBookings ?? true);
			} else {
				setClinicExternalId("");
				setWebhookUrl("");
				setApiTokenMasked(null);
				setWebhookSecretMasked(null);
				setIsEnabled(true);
				setAutoConfirm(true);
			}
		},
		[],
	);

	const loadSettings = useCallback(
		async (opts?: { readonly force?: boolean }) => {
			try {
				const list = await fetchAggregatorSettingsApi();
				setChannels(list);
				if (opts?.force || !isFormDirtyRef.current) {
					applyChannelToForm(list, selectedChannelRef.current);
				}
			} catch (err) {
				showToast(
					err instanceof Error
						? err.message
						: "Не удалось загрузить настройки площадок онлайн-записи",
					"warning",
				);
			}
		},
		[applyChannelToForm],
	);

	useEffect(() => {
		void loadSettings();
	}, [loadSettings]);

	const handleSelectChannel = (next: string) => {
		if (!isAggregatorChannel(next)) return;
		isFormDirtyRef.current = false;
		setSelectedChannel(next);
		setProbeResult(null);
		setSlotsCountSummary(null);
		setApiToken("");
		setWebhookSecret("");
		applyChannelToForm(channels, next);
	};

	const runStep = async (key: string, fn: () => Promise<void>) => {
		setBusy(key);
		try {
			await fn();
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию для площадки записи",
				"error",
			);
		} finally {
			setBusy(null);
		}
	};

	const handleSave = () => {
		const extId = clinicExternalId.trim();
		if (!extId) {
			showToast("Укажите идентификатор клиники на выбранной площадке", "warning");
			return;
		}
		void runStep("save", async () => {
			const trimmedWebhookUrl = webhookUrl.trim();
			const trimmedApiToken = apiToken.trim();
			const trimmedWebhookSecret = webhookSecret.trim();
			await saveAggregatorSettingsApi({
				channel: selectedChannel,
				isEnabled,
				clinicExternalId: extId,
				webhookUrl: trimmedWebhookUrl ? trimmedWebhookUrl : null,
				...(trimmedApiToken ? { apiToken: trimmedApiToken } : {}),
				...(trimmedWebhookSecret ? { webhookSecret: trimmedWebhookSecret } : {}),
				autoConfirmBookings: autoConfirm,
			});
			setApiToken("");
			setWebhookSecret("");
			isFormDirtyRef.current = false;
			setProbeResult(null);
			showToast("Настройки площадки онлайн-записи сохранены", "success");
			await loadSettings({ force: true });
		});
	};

	const handleProbe = () => {
		void runStep("probe", async () => {
			const res = await probeAggregatorHealthApi(selectedChannel);
			setProbeResult(res);
			showToast(
				res.humanMessageRu ||
					(res.ok ? "Площадка отвечает" : "Площадка не отвечает"),
				res.ok ? "success" : "warning",
			);
		});
	};

	const handleCheckSlots = () => {
		void runStep("slots", async () => {
			const res = await fetchAggregatorPublicSlotsApi(selectedChannel, {
				clinicExternalId: clinicExternalId.trim() || undefined,
				durationMinutes: 30,
			});
			const total =
				typeof res.totalAvailableSlots === "number"
					? res.totalAvailableSlots
					: 0;
			setSlotsCountSummary(`Опубликовано свободных окон: ${total}`);
			showToast(`Доступных окон для площадки: ${total}`, "success");
		});
	};

	const handleSyncBookingStatus = () => {
		const ref = bookingSyncRef.trim();
		if (!ref) {
			showToast("Укажите номер внешней брони для подтверждения статуса", "warning");
			return;
		}
		void runStep("sync", async () => {
			await syncAggregatorAppointmentStatusApi(selectedChannel, {
				externalBookingId: ref,
				status: "confirmed",
			});
			showToast("Статус брони передан площадке", "success");
		});
	};

	const handleRegisterSlotClick = () => {
		const extClickId = clickVerifyId.trim();
		const slotIso = clickVerifySlotIso.trim();
		if (!extClickId || !slotIso) {
			showToast(
				"Укажите реальный код перехода и дату со временем слота из заявки площадки.",
				"warning",
			);
			return;
		}
		void runStep("click", async () => {
			await trackAggregatorSlotClickedApi({
				channel: selectedChannel,
				clinicExternalId: clinicExternalId.trim() || undefined,
				slotStartsAt: slotIso,
				clickId: extClickId,
			});
			setClickVerifyId("");
			setClickVerifySlotIso("");
			showToast("Переход по слоту площадки записан", "success");
		});
	};

	const handleLoadRoi = () => {
		if (!canViewRoiPnl) return;
		void runStep("roi", async () => {
			const data = await fetchAggregatorRoiApi({ channel: selectedChannel });
			setRoiReport(data);
			showToast("Сводка эффективности каналов обновлена", "success");
		});
	};

	return (
		<details
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs space-y-4"
			data-testid="aggregators-integration-card"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-3">
				<span className="inline-flex items-center gap-2.5 text-sm font-semibold text-[var(--ink)]">
					<Globe className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Площадки и карты онлайн-записи (Яндекс, 2ГИС, СберЗдоровье, НаПоправку)</span>
				</span>
				<DenteBadge tone="neutral">
					Включено: {channels.filter((c) => c.isEnabled).length}
				</DenteBadge>
			</summary>

			<div className="pt-3 border-t border-[var(--line)] space-y-4">
				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
					<DenteSelect
						label="Площадка записи"
						value={selectedChannel}
						onChange={handleSelectChannel}
						options={[...CHANNEL_OPTIONS]}
						testId="select-aggregator-channel"
					/>
					<DenteInput
						label="Идентификатор клиники на площадке"
						value={clinicExternalId}
						onChange={(e) => {
							isFormDirtyRef.current = true;
							setClinicExternalId(e.target.value);
						}}
						placeholder="Например, clinic-1042"
						data-testid="input-aggregator-external-id"
					/>
					<DenteInput
						type="url"
						label="Адрес обратных уведомлений площадки (HTTPS)"
						value={webhookUrl}
						onChange={(e) => {
							isFormDirtyRef.current = true;
							setWebhookUrl(e.target.value);
						}}
						placeholder="https://partner.example.ru/events"
						data-testid="input-aggregator-webhook-url"
					/>
					<DenteInput
						type="password"
						label="Ключ доступа площадки"
						value={apiToken}
						onChange={(e) => {
							isFormDirtyRef.current = true;
							setApiToken(e.target.value);
						}}
						placeholder={
							apiTokenMasked
								? `Сохранён: ${apiTokenMasked}`
								: "Введите новый ключ, если нужен обмен"
						}
						hint={
							apiTokenMasked
								? "Оставьте поле пустым, чтобы сохранить текущий ключ."
								: "Хранится в зашифрованном виде на сервере клиники."
						}
						data-testid="input-aggregator-api-token"
					/>
					<DenteInput
						type="password"
						label="Секрет подписи уведомлений"
						value={webhookSecret}
						onChange={(e) => {
							isFormDirtyRef.current = true;
							setWebhookSecret(e.target.value);
						}}
						placeholder={
							webhookSecretMasked
								? `Сохранён: ${webhookSecretMasked}`
								: "Введите секрет из кабинета площадки"
						}
						hint={
							webhookSecretMasked
								? "Оставьте поле пустым, чтобы сохранить текущий секрет."
								: "Нужен для проверки подлинности входящих броней."
						}
						data-testid="input-aggregator-webhook-secret"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-4">
					<DenteCheckbox
						label="Канал активен"
						checked={isEnabled}
						onCheckedChange={(checked) => {
							isFormDirtyRef.current = true;
							setIsEnabled(checked);
						}}
					/>
					<DenteCheckbox
						label="Подтверждать записи автоматически"
						checked={autoConfirm}
						onCheckedChange={(checked) => {
							isFormDirtyRef.current = true;
							setAutoConfirm(checked);
						}}
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Save className="w-3.5 h-3.5" />}
						onClick={handleSave}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-aggregator-save"
					>
						Сохранить канал
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Wifi className="w-3.5 h-3.5" />}
						onClick={handleProbe}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-aggregator-probe"
					>
						Проверить связь
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<CalendarCheck className="w-3.5 h-3.5" />}
						onClick={handleCheckSlots}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-aggregator-slots"
					>
						Проверить свободные окна
					</DenteButton>
					{canViewRoiPnl && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<TrendingUp className="w-3.5 h-3.5" />}
							onClick={handleLoadRoi}
							disabled={busy !== null}
							clinicalAutonomy
							data-testid="btn-aggregator-roi"
						>
							Сводка окупаемости
						</DenteButton>
					)}
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end pt-2 border-t border-[var(--line-subtle)]">
					<div className="sm:col-span-2">
						<DenteInput
							label="Внешний номер брони для сверки статуса"
							value={bookingSyncRef}
							onChange={(e) => setBookingSyncRef(e.target.value)}
							placeholder="Например, ya-booking-8821"
							data-testid="input-aggregator-booking-ref"
						/>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						onClick={handleSyncBookingStatus}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-aggregator-sync-status"
					>
						Передать статус визита
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end pt-2 border-t border-[var(--line-subtle)]">
					<DenteInput
						label="Код перехода с площадки"
						value={clickVerifyId}
						onChange={(e) => setClickVerifyId(e.target.value)}
						placeholder="Например, ya-click-4910"
						data-testid="input-aggregator-click-id"
					/>
					<DenteInput
						label="Время выбранного окна"
						value={clickVerifySlotIso}
						onChange={(e) => setClickVerifySlotIso(e.target.value)}
						placeholder="2026-12-27T10:30:00+03:00"
						data-testid="input-aggregator-click-slot"
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<CalendarCheck className="w-3.5 h-3.5" />}
						onClick={handleRegisterSlotClick}
						disabled={busy !== null}
						clinicalAutonomy
						data-testid="btn-aggregator-track-click"
					>
						Записать переход
					</DenteButton>
				</div>

				{(probeResult || slotsCountSummary || roiReport) && (
					<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink)] space-y-1">
						{probeResult?.humanMessageRu && (
							<div>Связь: {probeResult.humanMessageRu}</div>
						)}
						{slotsCountSummary && <div>{slotsCountSummary}</div>}
						{roiReport?.channels && (
							<div>
								Каналов в отчёте окупаемости: {roiReport.channels.length}
							</div>
						)}
					</div>
				)}
			</div>
		</details>
	);
};
