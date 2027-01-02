/**
 * BookingChannelsSettingsCard.tsx — Управление каналами онлайн-записи (Booking Hub).
 * Подключает 3 канонических маршрута из `aggregatorsApi.ts`:
 * GET /api/integrations/booking-channels,
 * PUT /api/integrations/booking-channels/:channelCode,
 * POST /api/integrations/booking-channels/:channelCode/resync-slots.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
	BOOKING_CHANNEL_CODES,
	basisPointsFromPercent,
	formatKopecksForInput,
	parseStrictRublesToKopecks,
	type BookingChannelCode,
	type BookingCommissionModel,
} from "@dental/shared";
import { CalendarCheck, Globe, RefreshCw, Save } from "lucide-react";
import {
	fetchBookingChannelsApi,
	resyncBookingChannelSlotsApi,
	upsertBookingChannelApi,
	type BookingChannelEntry,
} from "../../../services/aggregatorsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
} from "../../ui";

const CHANNEL_LABELS_RU: Readonly<Record<BookingChannelCode, string>> = {
	prodoctorov_medflex: "ПроДокторов и МедФлекс",
	sberhealth: "СберЗдоровье",
	napopravku: "НаПоправку",
	yandex_maps: "Яндекс Карты",
	"2gis": "2ГИС",
	dente_widget: "Виджет на сайте клиники",
};

const COMMISSION_MODEL_OPTIONS: readonly {
	readonly value: BookingCommissionModel;
	readonly label: string;
}[] = [
	{ value: "none", label: "Без комиссии" },
	{ value: "fixed_per_visit", label: "Фиксированная сумма за визит" },
	{ value: "percent_first_visit", label: "Процент от первого визита" },
];

function parseBookingChannelCode(val: string): BookingChannelCode | null {
	for (const code of BOOKING_CHANNEL_CODES) {
		if (code === val) return code;
	}
	return null;
}

function parseCommissionModel(val: string): BookingCommissionModel {
	if (val === "fixed_per_visit" || val === "percent_first_visit") {
		return val;
	}
	return "none";
}

export function formatBookingCommissionForInput(
	model: BookingCommissionModel,
	commissionValue: number,
): string {
	if (!Number.isFinite(commissionValue) || commissionValue <= 0) {
		return "0";
	}
	if (model === "percent_first_visit") {
		const bps = Math.round(commissionValue);
		const whole = Math.floor(bps / 100);
		const frac = bps % 100;
		if (frac === 0) return String(whole);
		return `${whole}.${String(frac).padStart(2, "0").replace(/0+$/, "")}`;
	}
	if (model === "fixed_per_visit") {
		return formatKopecksForInput(Math.round(commissionValue));
	}
	return "0";
}

export function parseBookingCommissionToServerUnits(
	model: BookingCommissionModel,
	rawInput: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string } {
	if (model === "none") {
		return { ok: true, value: 0 };
	}
	const trimmed = rawInput.trim();
	if (trimmed === "") {
		return { ok: true, value: 0 };
	}
	if (model === "percent_first_visit") {
		const parsedPercent = parseStrictFiniteNumber(trimmed);
		if (parsedPercent === null || parsedPercent < 0 || parsedPercent > 100) {
			return {
				ok: false,
				error: "Укажите процент комиссии от 0 до 100 (до двух знаков после запятой).",
			};
		}
		const scaled = parsedPercent * 100;
		if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
			return {
				ok: false,
				error: "Укажите процент комиссии не точнее сотых долей (например, 12,5).",
			};
		}
		return { ok: true, value: basisPointsFromPercent(parsedPercent) };
	}
	const parsedKopecks = parseStrictRublesToKopecks(trimmed);
	if (parsedKopecks === null || parsedKopecks < 0) {
		return {
			ok: false,
			error: "Введите сумму комиссии за визит в рублях (от 0, не точнее копеек).",
		};
	}
	return { ok: true, value: parsedKopecks };
}

export interface BookingChannelsSettingsCardProps {
	readonly primaryAction?: boolean | undefined;
}

export const BookingChannelsSettingsCard: React.FC<BookingChannelsSettingsCardProps> = ({
	primaryAction = false,
}) => {
	const activeClinicId = useAppStore(
		(s) =>
			s.activeClinicId ||
			s.dashboard?.clinicSettings?.profile?.organizationId ||
			"",
	);

	const [channels, setChannels] = useState<readonly BookingChannelEntry[]>([]);
	const [selectedChannel, setSelectedChannel] =
		useState<BookingChannelCode>("prodoctorov_medflex");
	const [externalClinicId, setExternalClinicId] = useState("");
	const [webhookSecret, setWebhookSecret] = useState("");
	const [commissionModel, setCommissionModel] =
		useState<BookingCommissionModel>("none");
	const [commissionValueInput, setCommissionValueInput] = useState("0");
	const [slotHorizonInput, setSlotHorizonInput] = useState("30");
	const [commissionInputError, setCommissionInputError] = useState<string | null>(null);
	const [horizonInputError, setHorizonInputError] = useState<string | null>(null);
	const [isEnabled, setIsEnabled] = useState(true);

	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [lastResyncSummary, setLastResyncSummary] = useState<string | null>(null);
	const selectedChannelRef = useRef<BookingChannelCode>(selectedChannel);
	selectedChannelRef.current = selectedChannel;
	const loadSeqRef = useRef(0);
	const loadAbortRef = useRef<AbortController | null>(null);
	const dirtyFieldsRef = useRef(false);

	const hydrateFormFromChannels = useCallback(
		(list: readonly BookingChannelEntry[], code: BookingChannelCode) => {
			const entry = list.find((item) => item.channelCode === code);
			const conn = entry?.connections[0];
			if (conn) {
				setExternalClinicId(conn.externalClinicId);
				setCommissionModel(conn.commissionModel);
				setCommissionValueInput(
					formatBookingCommissionForInput(conn.commissionModel, conn.commissionValue),
				);
				setSlotHorizonInput(String(conn.slotHorizonDays));
				setIsEnabled(conn.isEnabled);
			} else {
				setExternalClinicId("");
				setCommissionModel("none");
				setCommissionValueInput("0");
				setSlotHorizonInput("30");
				setIsEnabled(true);
			}
			setWebhookSecret("");
			setCommissionInputError(null);
			setHorizonInputError(null);
			dirtyFieldsRef.current = false;
		},
		[],
	);

	const loadChannels = useCallback(async (options?: { readonly forceHydrate?: boolean | undefined }) => {
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		const reqSeq = ++loadSeqRef.current;
		setIsLoading(true);
		setLoadError(null);
		try {
			const list = await fetchBookingChannelsApi({ signal: controller.signal });
			if (reqSeq !== loadSeqRef.current || controller.signal.aborted) return;
			setChannels(list);
			if (options?.forceHydrate || !dirtyFieldsRef.current) {
				hydrateFormFromChannels(list, selectedChannelRef.current);
			}
		} catch (err: unknown) {
			if (
				reqSeq !== loadSeqRef.current ||
				controller.signal.aborted ||
				(err instanceof Error && err.name === "AbortError")
			) {
				return;
			}
			clientLogger.warn("[BookingChannelsSettingsCard] Load booking channels failed", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить каналы онлайн-записи. Повторите попытку.",
			);
		} finally {
			if (reqSeq === loadSeqRef.current) {
				setIsLoading(false);
			}
		}
	}, [hydrateFormFromChannels]);

	useEffect(() => {
		void loadChannels();
		return () => {
			loadAbortRef.current?.abort();
			loadSeqRef.current += 1;
		};
	}, [loadChannels]);

	const handleSelectChannel = (next: string) => {
		const code = parseBookingChannelCode(next);
		if (!code) {
			clientLogger.warn("[BookingChannelsSettingsCard] Ignored unknown channel code", { code: next });
			return;
		}
		setSelectedChannel(code);
		selectedChannelRef.current = code;
		setLastResyncSummary(null);
		hydrateFormFromChannels(channels, code);
	};

	const runStep = async (key: string, task: () => Promise<void>) => {
		setBusyKey(key);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[BookingChannelsSettingsCard] Action ${key} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось обновить канал онлайн-записи. Повторите попытку.",
				"error",
			);
		} finally {
			setBusyKey(null);
		}
	};

	const handleSaveChannel = () => {
		if (!externalClinicId.trim()) {
			showToast("Укажите идентификатор клиники на выбранной площадке", "warning");
			return;
		}
		if (!activeClinicId) {
			showToast("Сначала выберите филиал клиники в шапке настроек", "warning");
			return;
		}
		const parsedHorizon = slotHorizonInput.trim() === ""
			? 30
			: parseStrictFiniteNumber(slotHorizonInput);
		if (parsedHorizon === null || !Number.isInteger(parsedHorizon) || parsedHorizon < 1 || parsedHorizon > 365) {
			setHorizonInputError("Укажите целое число дней от 1 до 365.");
			showToast("Проверьте горизонт слотов: от 1 до 365 дней", "warning");
			return;
		}
		const commissionResult = parseBookingCommissionToServerUnits(
			commissionModel,
			commissionValueInput,
		);
		if (!commissionResult.ok) {
			setCommissionInputError(commissionResult.error);
			showToast(commissionResult.error, "warning");
			return;
		}
		setHorizonInputError(null);
		setCommissionInputError(null);
		const horizonDays = parsedHorizon;
		const commissionVal = commissionResult.value;

		void runStep("save", async () => {
			await upsertBookingChannelApi(selectedChannel, {
				clinicId: activeClinicId,
				externalClinicId: externalClinicId.trim(),
				...(webhookSecret.trim().length >= 8
					? { webhookSecret: webhookSecret.trim() }
					: {}),
				commissionModel,
				commissionValue: commissionVal,
				slotHorizonDays: horizonDays,
				isEnabled,
			});
			setWebhookSecret("");
			showToast(
				`Канал «${CHANNEL_LABELS_RU[selectedChannel]}» сохранён`,
				"success",
			);
			await loadChannels({ forceHydrate: true });
		});
	};

	const handleResyncSlots = () => {
		const parsedHorizon = slotHorizonInput.trim() === ""
			? 30
			: parseStrictFiniteNumber(slotHorizonInput);
		if (parsedHorizon === null || !Number.isInteger(parsedHorizon) || parsedHorizon < 1 || parsedHorizon > 365) {
			setHorizonInputError("Укажите целое число дней от 1 до 365.");
			showToast("Проверьте горизонт слотов: от 1 до 365 дней", "warning");
			return;
		}
		setHorizonInputError(null);
		const horizonDays = Math.min(parsedHorizon, 90);
		void runStep("resync", async () => {
			const res = await resyncBookingChannelSlotsApi(selectedChannel, {
				...(activeClinicId ? { clinicId: activeClinicId } : {}),
				horizonDays,
			});
			const msg = parsedHorizon > 90
				? `Разовая выгрузка ограничена 90 дн. (в настройках ${parsedHorizon} дн.). Выгружено слотов за ${res.horizonDays} дн.: ${res.slotsExportedCount}`
				: `Выгружено слотов за ${res.horizonDays} дн.: ${res.slotsExportedCount}`;
			setLastResyncSummary(msg);
			showToast(msg, "success");
		});
	};

	const connectedCount = channels.reduce(
		(acc, ch) => acc + ch.connections.filter((c) => c.isEnabled).length,
		0,
	);

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs space-y-4"
			data-testid="booking-channels-settings-card"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center">
						<Globe className="w-4 h-4" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="text-sm font-bold text-[var(--ink)] m-0">
							Каналы онлайн-записи и выгрузка слотов
						</h3>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Приём заявок с площадок и обновление свободных окон по филиалам
						</p>
					</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteBadge tone={connectedCount > 0 ? "success" : "neutral"}>
						Активных каналов: {connectedCount}
					</DenteBadge>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => void loadChannels({ forceHydrate: true })}
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />}
					>
						Обновить
					</DenteButton>
				</div>
			</div>

			{loadError ? (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
					<span>{loadError}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadChannels({ forceHydrate: true })}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
				<DenteSelect
					label="Канал записи"
					value={selectedChannel}
					onChange={handleSelectChannel}
					options={BOOKING_CHANNEL_CODES.map((code) => ({
						value: code,
						label: CHANNEL_LABELS_RU[code],
					}))}
					testId="booking-channel-select"
				/>
				<DenteInput
					label="Идентификатор клиники на площадке"
					value={externalClinicId}
					onChange={(e) => {
						dirtyFieldsRef.current = true;
						setExternalClinicId(e.target.value);
					}}
					placeholder="Например, clinic-4821"
					data-testid="booking-channel-external-id-input"
				/>
				<DenteSelect
					label="Модель комиссии"
					value={commissionModel}
					onChange={(val) => {
						dirtyFieldsRef.current = true;
						const nextModel = parseCommissionModel(val);
						setCommissionModel(nextModel);
						if (nextModel === "none") {
							setCommissionValueInput("0");
						}
						setCommissionInputError(null);
					}}
					options={[...COMMISSION_MODEL_OPTIONS]}
				/>
				<div className="grid grid-cols-2 gap-2">
					<DenteInput
						type="text"
						inputMode="decimal"
						label={
							commissionModel === "percent_first_visit"
								? "Комиссия с первого визита, %"
								: commissionModel === "fixed_per_visit"
									? "Комиссия за визит, ₽"
									: "Значение комиссии"
						}
						value={commissionValueInput}
						error={commissionInputError ?? undefined}
						onChange={(e) => {
							dirtyFieldsRef.current = true;
							setCommissionValueInput(e.target.value);
							setCommissionInputError(null);
						}}
						placeholder={
							commissionModel === "percent_first_visit"
								? "Например, 12,5"
								: "0"
						}
					/>
					<DenteInput
						type="text"
						inputMode="numeric"
						label="Горизонт слотов, дн."
						value={slotHorizonInput}
						error={horizonInputError ?? undefined}
						hint="Разовая выгрузка слотов ограничена 90 днями; сохранять можно до 365."
						onChange={(e) => {
							dirtyFieldsRef.current = true;
							setSlotHorizonInput(e.target.value);
							setHorizonInputError(null);
						}}
						placeholder="30"
					/>
				</div>
				<div className="md:col-span-2">
					<DenteInput
						type="password"
						label="Секрет подписи вебхука (необязательно, от 8 символов)"
						value={webhookSecret}
						onChange={(e) => {
							dirtyFieldsRef.current = true;
							setWebhookSecret(e.target.value);
						}}
						placeholder="Оставьте пустым, чтобы не менять текущий секрет"
					/>
				</div>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<DenteCheckbox
					checked={isEnabled}
					onCheckedChange={(checked) => {
						dirtyFieldsRef.current = true;
						setIsEnabled(checked);
					}}
					label="Принимать записи по этому каналу"
				/>
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant={primaryAction ? "primary" : "secondary"}
						size="sm"
						loading={busyKey === "save"}
						onClick={handleSaveChannel}
						leftIcon={<Save className="w-3.5 h-3.5" />}
						data-testid="booking-channel-save-btn"
					>
						Сохранить канал
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={busyKey === "resync"}
						onClick={handleResyncSlots}
						leftIcon={<CalendarCheck className="w-3.5 h-3.5" />}
						data-testid="booking-channel-resync-btn"
					>
						Пересинхронизировать слоты
					</DenteButton>
				</div>
			</div>

			{lastResyncSummary ? (
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
					{lastResyncSummary}
				</div>
			) : null}
		</section>
	);
};
