/**
 * useMarketingRomiChannels.ts — Hook for ROMI Channels State, Sync & Fastify API persistence.
 * Governed by Mandate 8b, 8be (zero blind casts), 8e, 8n (Solo Doctor).
 */

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { showToast } from "../GlobalToast.js";
import {
	type AdvertisingChannelInput,
	type AdvertisingChannelMetric,
	buildAdvertisingChannelMetric,
	calculateMarketingRomiSummary,
	aggregateCrmMarketingMetrics,
	generateUuidV7,
	type WorldCurrencyCode,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney.js";
import { formatAppointmentsCount } from "./MarketingRomiKpiStrip.js";
import { logger } from "../../utils/logger.js";
import {
	parseStrictFiniteNumber,
} from "../../utils/strictNumberParsing.js";
import { isPlainRecord } from "../../lib/apiResponseHandler.js";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import {
	fetchMarketingRomiChannelsApi,
	fetchMarketingRomiChannelsPersistedApi,
	resetMarketingRomiChannelsPersistedApi,
	saveMarketingRomiCampaignsApi,
	saveMarketingRomiChannelsPersistedApi,
} from "../../services/marketingApi.js";
import { useAppStore } from "../../store/appStore.js";
import { DEFAULT_DENTE_CHANNELS } from "./marketingRomiPresets.js";
import type { RomiFieldKey } from "./MarketingRomiTableRow.js";

type CrmMetricsInput = Parameters<typeof aggregateCrmMarketingMetrics>[0];

function readStringField(obj: Record<string, unknown>, key: string): string | undefined {
	const val = obj[key];
	return typeof val === "string" ? val : undefined;
}

function readNullableStringField(obj: Record<string, unknown>, key: string): string | null | undefined {
	const val = obj[key];
	if (val === null) return null;
	return typeof val === "string" ? val : undefined;
}

function readNumberField(obj: Record<string, unknown>, key: string): number | undefined {
	const val = obj[key];
	return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function readKopecksField(obj: Record<string, unknown>, key: string): number | bigint | undefined {
	const val = obj[key];
	return typeof val === "bigint" || (typeof val === "number" && Number.isFinite(val))
		? val
		: undefined;
}

function extractCrmDataset(dashboard: ReturnType<typeof useAppStore.getState>["dashboard"]): {
	readonly patients: CrmMetricsInput["patients"];
	readonly appointments: CrmMetricsInput["appointments"];
	readonly payments: CrmMetricsInput["payments"];
	readonly communicationEvents: NonNullable<CrmMetricsInput["communicationEvents"]>;
} {
	const rawPatients = dashboard?.patients ?? [];
	const patients: Array<CrmMetricsInput["patients"][number]> = [];
	if (Array.isArray(rawPatients)) {
		for (const item of rawPatients) {
			if (!isPlainRecord(item) || typeof item.id !== "string") continue;
			const adminProfile = isPlainRecord(item.administrativeProfile)
				? item.administrativeProfile
				: null;
			patients.push({
				id: item.id,
				source: readNullableStringField(item, "source"),
				notes: readNullableStringField(item, "notes"),
				administrativeProfile: adminProfile
					? {
							...adminProfile,
							advertisingSource: readNullableStringField(adminProfile, "advertisingSource"),
							marketingSource: readNullableStringField(adminProfile, "marketingSource"),
							leadSource: readNullableStringField(adminProfile, "leadSource"),
							utmSource: readNullableStringField(adminProfile, "utmSource"),
						}
					: null,
			});
		}
	}

	const rawAppointments = dashboard?.appointments ?? [];
	const appointments: Array<CrmMetricsInput["appointments"][number]> = [];
	if (Array.isArray(rawAppointments)) {
		for (const item of rawAppointments) {
			if (!isPlainRecord(item) || typeof item.id !== "string" || typeof item.patientId !== "string") {
				continue;
			}
			appointments.push({
				id: item.id,
				patientId: item.patientId,
				status: typeof item.status === "string" ? item.status : "",
				costRub: readNumberField(item, "costRub"),
			});
		}
	}

	const rawPayments = dashboard?.payments ?? [];
	const payments: Array<CrmMetricsInput["payments"][number]> = [];
	if (Array.isArray(rawPayments)) {
		for (const item of rawPayments) {
			if (!isPlainRecord(item) || typeof item.id !== "string" || typeof item.patientId !== "string") {
				continue;
			}
			const amountKopecks =
				readKopecksField(item, "amountKopecks") ??
				readKopecksField(item, "totalKopecks");
			payments.push({
				id: item.id,
				patientId: item.patientId,
				amount: readNumberField(item, "amount"),
				amountRub: readNumberField(item, "amountRub"),
				amountKopecks,
				status: readStringField(item, "status"),
			});
		}
	}

	const rawEvents = dashboard?.communicationEvents ?? [];
	const communicationEvents: Array<NonNullable<CrmMetricsInput["communicationEvents"]>[number]> = [];
	if (Array.isArray(rawEvents)) {
		for (const item of rawEvents) {
			if (!isPlainRecord(item) || typeof item.id !== "string") continue;
			communicationEvents.push({
				id: item.id,
				patientId: readStringField(item, "patientId"),
				type: readStringField(item, "type"),
				channel: readStringField(item, "channel"),
				source: readStringField(item, "source"),
			});
		}
	}

	return { patients, appointments, payments, communicationEvents };
}

export interface UseMarketingRomiChannelsOptions {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function useMarketingRomiChannels(options?: UseMarketingRomiChannelsOptions) {
	const resolvedCurrency: WorldCurrencyCode = options?.currencyCode ?? "RUB";
	const resolvedLocale = options?.locale;
	const inputMeta = getCurrencyInputMeta(resolvedCurrency);
	const dashboard = useAppStore((s) => s.dashboard);
	const [channels, setChannels] = useState<AdvertisingChannelInput[]>(() => {
		if (isDemoShowcaseMode()) return [...DEFAULT_DENTE_CHANNELS];
		const effectiveDashboard = dashboard ?? useAppStore.getState().dashboard;
		const dataset = extractCrmDataset(effectiveDashboard);
		if (dataset.patients.length > 0) {
			return aggregateCrmMarketingMetrics(dataset);
		}
		return [];
	});
	const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
	const [syncMessage, setSyncMessage] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const persistKeyRef = useRef<string | null>(null);

	const persistChannels = useCallback((updated: AdvertisingChannelInput[], retryKey?: string) => {
		setChannels(updated);
		const idempotencyKey = retryKey ?? generateUuidV7();
		persistKeyRef.current = idempotencyKey;
		try {
			saveMarketingRomiChannelsPersistedApi(updated, { idempotencyKey })
				.then(() => {
					if (persistKeyRef.current === idempotencyKey) persistKeyRef.current = null;
				})
				.catch((err) => {
					logger.error("[useMarketingRomiChannels] Save channels error:", err);
					showToast("Не удалось сохранить рекламные каналы", "error", 6000, {
						label: "Повторить",
						onAction: () => persistChannels(updated, idempotencyKey),
					});
				});
		} catch (err) {
			logger.error("[useMarketingRomiChannels] Send error:", err);
			showToast("Сбой сохранения рекламных каналов", "error", 6000, {
				label: "Повторить",
				onAction: () => persistChannels(updated, idempotencyKey),
			});
		}
	}, []);

	const calculatedMetrics: AdvertisingChannelMetric[] = useMemo(
		() => channels.map(buildAdvertisingChannelMetric),
		[channels],
	);
	const summary = useMemo(
		() => calculateMarketingRomiSummary(calculatedMetrics),
		[calculatedMetrics],
	);

	const handleUpdateField = useCallback(
		(channelId: string, field: RomiFieldKey, rawValue: string, notifyOnInvalid: boolean): boolean => {
			let nextKopecks: number | null = null;
			let nextCount: number | null = null;

			if (field === "spent" || field === "revenue") {
				const parsed = parseNonNegativeMajorDraft(rawValue, resolvedCurrency);
				if (parsed.kind === "invalid") {
					if (notifyOnInvalid) {
						showToast(`Введите сумму цифрами, например ${inputMeta.example}.`, "warning");
					}
					return false;
				}
				nextKopecks = parsed.kind === "valid" ? Number(parsed.minorUnits) : 0;
			} else if (rawValue.trim() === "") {
				nextCount = 0;
			} else {
				const parsed = parseStrictFiniteNumber(rawValue);
				if (parsed === null || parsed < 0 || !Number.isInteger(parsed)) {
					if (notifyOnInvalid) {
						showToast("Укажите целое неотрицательное число.", "warning");
					}
					return false;
				}
				nextCount = parsed;
			}

			const updated = channels.map((ch) => {
				if (ch.id !== channelId) return ch;
				if (field === "spent" && nextKopecks !== null) return { ...ch, spentKopecks: nextKopecks };
				if (field === "revenue" && nextKopecks !== null) return { ...ch, revenueKopecks: nextKopecks };
				if (field === "leads" && nextCount !== null) return { ...ch, leadsCount: nextCount };
				if (field === "patients" && nextCount !== null) return { ...ch, primaryPatientsCount: nextCount };
				if (field === "repeatVisits" && nextCount !== null) return { ...ch, repeatVisitsCount: nextCount };
				return ch;
			});
			persistChannels(updated);
			return true;
		},
		[channels, inputMeta.example, persistChannels, resolvedCurrency],
	);

	const getInputValue = useCallback(
		(channelId: string, field: RomiFieldKey, def: string) =>
			draftInputs[`${channelId}_${field}`] ?? def,
		[draftInputs],
	);

	const handleInputChange = useCallback(
		(channelId: string, field: RomiFieldKey, rawValue: string) => {
			setDraftInputs((prev) => ({ ...prev, [`${channelId}_${field}`]: rawValue }));
			if (rawValue.trim() !== "") handleUpdateField(channelId, field, rawValue, false);
		},
		[handleUpdateField],
	);

	const handleInputBlur = useCallback(
		(channelId: string, field: RomiFieldKey) => {
			const key = `${channelId}_${field}`;
			const rawValue = draftInputs[key];
			if (rawValue !== undefined) {
				handleUpdateField(channelId, field, rawValue, true);
				setDraftInputs((prev) => {
					const next = { ...prev };
					delete next[key];
					return next;
				});
			}
		},
		[draftInputs, handleUpdateField],
	);

	const loadRomiFromServer = useCallback(() => {
		setLoadError(null);
		fetchMarketingRomiChannelsPersistedApi()
			.then((loadedChannels) => {
				if (Array.isArray(loadedChannels)) {
					setChannels(loadedChannels);
				}
				setLoadError(null);
			})
			.catch((err) => {
				const msg =
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить данные окупаемости";
				setLoadError(msg);
				logger.error("[useMarketingRomiChannels] Load error:", err);
				showToast("Не удалось загрузить данные окупаемости", "error", 6000, {
					label: "Повторить",
					onAction: () => loadRomiFromServer(),
				});
			});
	}, []);

	const handleSyncWithCrm = useCallback(() => {
		const dataset = extractCrmDataset(dashboard);
		const customBudgetsKopecks: Record<string, number> = {};
		for (const ch of channels) {
			if (ch.spentKopecks > 0) customBudgetsKopecks[ch.channelKey] = ch.spentKopecks;
		}
		const aggregated = aggregateCrmMarketingMetrics({
			...dataset,
			customBudgetsKopecks,
		});
		setChannels(aggregated);
		const idempotencyKey = generateUuidV7();
		saveMarketingRomiCampaignsApi(aggregated, { idempotencyKey })
			.then(() => fetchMarketingRomiChannelsApi())
			.catch((err) => {
				logger.error("[useMarketingRomiChannels] Sync error:", err);
				showToast("Не удалось синхронизировать показатели окупаемости", "error", 6000, {
					label: "Повторить",
					onAction: handleSyncWithCrm,
				});
			});
		const totalPatients = aggregated.reduce((acc, c) => acc + (c.primaryPatientsCount || 0), 0);
		const totalRevKopecks = aggregated.reduce((acc, c) => acc + (c.revenueKopecks || 0), 0);
		const totalPatientsLabel = formatPlural("ru-RU", dataset.patients.length, {
			one: "{count} пациент",
			few: "{count} пациента",
			many: "{count} пациентов",
			other: "{count} пациентов",
		});
		const primaryLabel = formatPlural("ru-RU", totalPatients, {
			one: "{count} первичный",
			few: "{count} первичных",
			many: "{count} первичных",
			other: "{count} первичных",
		});
		const paymentsLabel = formatPlural("ru-RU", dataset.payments.length, {
			one: "{count} оплата",
			few: "{count} оплаты",
			many: "{count} оплат",
			other: "{count} оплат",
		});
		setSyncMessage(
			`Синхронизировано с базой клиники: учтено ${totalPatientsLabel} (${primaryLabel}), ${formatAppointmentsCount(dataset.appointments.length)}, ${paymentsLabel} (выручка ${formatMinorDisplayMoney(totalRevKopecks, {
				currencyCode: resolvedCurrency,
				...(resolvedLocale !== undefined ? { locale: resolvedLocale } : {}),
				...(resolvedCurrency === "RUB" ? { trimWholeFraction: true } : {}),
			})})`,
		);
	}, [dashboard, channels, resolvedCurrency, resolvedLocale]);

	const handleSaveNewChannel = useCallback(
		(newEntry: AdvertisingChannelInput) => persistChannels([...channels, newEntry]),
		[channels, persistChannels],
	);
	const handleRemoveChannel = useCallback(
		(id: string) => persistChannels(channels.filter((c) => c.id !== id)),
		[channels, persistChannels],
	);
	const handleResetDefaults = useCallback(() => {
		setSyncMessage(null);
		if (isDemoShowcaseMode()) {
			persistChannels([...DEFAULT_DENTE_CHANNELS]);
		} else {
			resetMarketingRomiChannelsPersistedApi({ confirmReset: true })
				.then((resetChannels) => {
					setChannels(resetChannels);
					setLoadError(null);
					showToast("Рекламные каналы сброшены", "info");
				})
				.catch((err) => {
					logger.error("[useMarketingRomiChannels] Reset defaults error:", err);
					showToast("Не удалось сбросить рекламные каналы", "error", 6000, {
						label: "Повторить",
						onAction: handleResetDefaults,
					});
				});
		}
	}, [persistChannels]);

	useEffect(() => {
		if (!isDemoShowcaseMode()) {
			loadRomiFromServer();
		}
	}, [loadRomiFromServer]);

	return {
		channels,
		summary,
		calculatedMetrics,
		syncMessage,
		loadError,
		reloadFromServer: loadRomiFromServer,
		getInputValue,
		handleInputChange,
		handleInputBlur,
		handleSyncWithCrm,
		handleSaveNewChannel,
		handleRemoveChannel,
		handleResetDefaults,
	};
}
