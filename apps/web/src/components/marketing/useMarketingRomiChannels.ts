/**
 * useMarketingRomiChannels.ts — Hook for ROMI Channels State, Sync & Fastify API persistence.
 * Governed by Mandate 8b, 8be (zero blind casts), 8e, 8n (Solo Doctor).
 */

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { z } from "zod";
import { showToast } from "../GlobalToast.js";
import {
	type AdvertisingChannelInput,
	type AdvertisingChannelMetric,
	advertisingChannelInputSchema,
	buildAdvertisingChannelMetric,
	calculateMarketingRomiSummary,
	aggregateCrmMarketingMetrics,
	generateUuidV7,
	rublesToKopecks,
	formatKopecksToRub,
} from "@dental/shared";
import { formatAppointmentsCount } from "./MarketingRomiKpiStrip.js";
import { logger } from "../../utils/logger.js";
import { isPlainRecord, parseJsonEnvelope } from "../../lib/apiResponseHandler.js";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { useOptionalAppLogicContext, type AppLogicContextType } from "../../contexts/AppLogicContext.js";
import { DEFAULT_DENTE_CHANNELS } from "./marketingRomiPresets.js";
import type { RomiFieldKey } from "./MarketingRomiTableRow.js";

type CrmMetricsInput = Parameters<typeof aggregateCrmMarketingMetrics>[0];

const romiChannelsResponseSchema = z.object({
	channels: z.array(advertisingChannelInputSchema).optional(),
});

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

function extractCrmDataset(appLogic: AppLogicContextType | null | undefined): {
	readonly patients: CrmMetricsInput["patients"];
	readonly appointments: CrmMetricsInput["appointments"];
	readonly payments: CrmMetricsInput["payments"];
	readonly communicationEvents: NonNullable<CrmMetricsInput["communicationEvents"]>;
} {
	const rawPatients = appLogic?.dashboard?.patients ?? appLogic?.patients ?? [];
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

	const rawAppointments =
		appLogic?.dashboard?.appointments ??
		appLogic?.appointments ??
		appLogic?.sortedAppointments ??
		[];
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

	const rawPayments =
		appLogic?.dashboard?.payments ?? appLogic?.payments ?? appLogic?.activePayments ?? [];
	const payments: Array<CrmMetricsInput["payments"][number]> = [];
	if (Array.isArray(rawPayments)) {
		for (const item of rawPayments) {
			if (!isPlainRecord(item) || typeof item.id !== "string" || typeof item.patientId !== "string") {
				continue;
			}
			const rawKop = item.amountKopecks;
			const amountKopecks =
				typeof rawKop === "bigint" || (typeof rawKop === "number" && Number.isFinite(rawKop))
					? rawKop
					: undefined;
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

	const rawEvents = appLogic?.dashboard?.communicationEvents ?? [];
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

export function useMarketingRomiChannels() {
	const appLogic = useOptionalAppLogicContext();
	const [channels, setChannels] = useState<AdvertisingChannelInput[]>(() => {
		if (isDemoShowcaseMode()) return [...DEFAULT_DENTE_CHANNELS];
		const dataset = extractCrmDataset(appLogic);
		if (dataset.patients.length > 0) {
			return aggregateCrmMarketingMetrics(dataset);
		}
		return [];
	});
	const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
	const [syncMessage, setSyncMessage] = useState<string | null>(null);
	const persistKeyRef = useRef<string | null>(null);

	const persistChannels = useCallback((updated: AdvertisingChannelInput[], retryKey?: string) => {
		setChannels(updated);
		const idempotencyKey = retryKey ?? generateUuidV7();
		persistKeyRef.current = idempotencyKey;
		try {
			const headers = {
				"Content-Type": "application/json",
				...denteClinicalMutationHeaders({ "Idempotency-Key": idempotencyKey }),
			};
			fetch("/api/marketing/campaigns", {
				method: "POST",
				headers,
				body: JSON.stringify({ channels: updated, campaigns: updated }),
			})
				.then((res) => {
					if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
		(channelId: string, field: RomiFieldKey, rawValue: string) => {
			const num = Math.max(0, parseFloat(rawValue) || 0);
			const updated = channels.map((ch) => {
				if (ch.id !== channelId) return ch;
				if (field === "spent") return { ...ch, spentKopecks: rublesToKopecks(num) };
				if (field === "leads") return { ...ch, leadsCount: Math.round(num) };
				if (field === "patients") return { ...ch, primaryPatientsCount: Math.round(num) };
				if (field === "revenue") return { ...ch, revenueKopecks: rublesToKopecks(num) };
				if (field === "repeatVisits") return { ...ch, repeatVisitsCount: Math.round(num) };
				return ch;
			});
			persistChannels(updated);
		},
		[channels, persistChannels],
	);

	const getInputValue = useCallback(
		(channelId: string, field: RomiFieldKey, def: string) =>
			draftInputs[`${channelId}_${field}`] ?? def,
		[draftInputs],
	);

	const handleInputChange = useCallback(
		(channelId: string, field: RomiFieldKey, rawValue: string) => {
			setDraftInputs((prev) => ({ ...prev, [`${channelId}_${field}`]: rawValue }));
			if (rawValue.trim() !== "") handleUpdateField(channelId, field, rawValue);
		},
		[handleUpdateField],
	);

	const handleInputBlur = useCallback(
		(channelId: string, field: RomiFieldKey) => {
			const key = `${channelId}_${field}`;
			const rawValue = draftInputs[key];
			if (rawValue !== undefined) {
				handleUpdateField(channelId, field, rawValue);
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
		fetch("/api/marketing/romi", { headers: denteClinicalReadHeaders() })
			.then(async (res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return parseJsonEnvelope(res, romiChannelsResponseSchema, "Ошибка чтения каналов ROMI");
			})
			.then((parsed) => {
				if (Array.isArray(parsed.channels)) {
					setChannels(parsed.channels);
				}
			})
			.catch((err) => {
				logger.error("[useMarketingRomiChannels] Load error:", err);
				showToast("Не удалось загрузить данные ROMI", "error", 6000, {
					label: "Повторить",
					onAction: () => loadRomiFromServer(),
				});
			});
	}, []);

	const handleSyncWithCrm = useCallback(() => {
		const dataset = extractCrmDataset(appLogic);
		const customBudgetsKopecks: Record<string, number> = {};
		for (const ch of channels) {
			if (ch.spentKopecks > 0) customBudgetsKopecks[ch.channelKey] = ch.spentKopecks;
		}
		const aggregated = aggregateCrmMarketingMetrics({
			...dataset,
			customBudgetsKopecks,
		});
		persistChannels(aggregated);
		fetch("/api/marketing/romi", { headers: denteClinicalReadHeaders() })
			.then((res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
			})
			.catch((err) => {
				logger.error("[useMarketingRomiChannels] Sync error:", err);
				showToast("Не удалось синхронизировать метрики ROMI", "error", 6000, {
					label: "Повторить",
					onAction: handleSyncWithCrm,
				});
			});
		const totalPatients = aggregated.reduce((acc, c) => acc + (c.primaryPatientsCount || 0), 0);
		const totalRevKopecks = aggregated.reduce((acc, c) => acc + (c.revenueKopecks || 0), 0);
		setSyncMessage(
			`Синхронизировано с CRM: учтено ${dataset.patients.length} пациентов (${totalPatients} первичных), ${formatAppointmentsCount(dataset.appointments.length)}, ${dataset.payments.length} оплат (выручка ${formatKopecksToRub(totalRevKopecks)})`,
		);
	}, [appLogic, channels, persistChannels]);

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
			loadRomiFromServer();
		}
	}, [persistChannels, loadRomiFromServer]);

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
		getInputValue,
		handleInputChange,
		handleInputBlur,
		handleSyncWithCrm,
		handleSaveNewChannel,
		handleRemoveChannel,
		handleResetDefaults,
	};
}
