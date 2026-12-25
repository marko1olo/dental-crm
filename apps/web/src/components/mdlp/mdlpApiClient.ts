import { type ChestnyZnakScannedItem, createChestnyZnakScannedItem, generateUuidV7 } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import { isPlainRecord, parseJsonEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { useAppStore } from "../../store/appStore.js";
import { logger } from "../../utils/logger.js";
import { type MdlpOfflinePackage } from "./mdlpModal/types.js";

const mdlpScanResponseSchema = z.object({
	item: z.record(z.string(), z.unknown()).nullable().optional(),
	parsed: z.unknown().optional(),
	status: z.string().optional(),
});

const mdlpStatusResponseSchema = z.object({
	status: z.enum(["online", "degraded", "offline"]).optional(),
	mode: z.string().optional(),
	isConnected: z.boolean().optional(),
	message: z.string().optional(),
	registeredItemsCount: z.number().optional(),
	disposedItemsCount: z.number().optional(),
	pendingQueueCount: z.number().optional(),
	lastCheckAt: z.string().optional(),
});

const mdlpItemRowSchema = z.object({
	rawBarcode: z.string().nullable().optional(),
	sgtin: z.string().nullable().optional(),
	costRub: z.union([z.number(), z.string()]).nullable().optional(),
});

const mdlpItemsListResponseSchema = z.object({
	items: z.array(mdlpItemRowSchema).optional(),
});

const mdlpQueueRowSchema = z.object({
	id: z.string().optional(),
	queuedAt: z.string().optional(),
	costRub: z.union([z.number(), z.string()]).nullable().optional(),
	rawBarcode: z.string().nullable().optional(),
	patientId: z.string().nullable().optional(),
	visitId: z.string().nullable().optional(),
});

const mdlpQueueListResponseSchema = z.object({
	items: z.array(mdlpQueueRowSchema).optional(),
	queue: z.array(mdlpQueueRowSchema).optional(),
});

const mdlpQueueRemoveResponseSchema = z.object({
	success: z.boolean().optional(),
	removed: z.boolean().optional(),
});

const mdlpQueueClearResponseSchema = z.object({
	success: z.boolean().optional(),
	clearedCount: z.number().int().nonnegative().optional(),
});

const mdlpDisposalActResponseSchema = z.object({
	success: z.boolean().optional(),
	actData: z.record(z.string(), z.unknown()).optional(),
	html: z.string(),
});

/** Отправка отсканированного 2D DataMatrix в API (/api/mdlp/scan) */
export async function submitMdlpBarcodeScan(
	rawBarcode: string,
	autoRegister = true,
	idempotencyKey = generateUuidV7(),
	signal?: AbortSignal,
): Promise<{ success: boolean; item?: Record<string, unknown> | null; parsed?: unknown; status?: string; error?: string }> {
	try {
		const res = await fetch("/api/mdlp/scan", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
				...denteClinicalMutationHeaders(),
			},
			body: JSON.stringify({ rawBarcode, autoRegister }),
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			let errorMessage: string | undefined;
			try {
				const errBody: unknown = await res.json();
				if (isPlainRecord(errBody) && typeof errBody.message === "string") {
					errorMessage = errBody.message;
				}
			} catch (parseErr) {
				logger.warn("[mdlpApiClient] scan error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}
			return { success: false, error: errorMessage || `Ошибка сканирования маркировки (${res.status})` };
		}
		const data = await parseJsonEnvelope(res, mdlpScanResponseSchema, "Некорректный ответ сканирования МДЛП");
		return { success: true, item: data.item ?? null, parsed: data.parsed ?? null, status: data.status ?? "in_stock" };
	} catch (err: unknown) {
		logger.warn("[MDLP ApiClient] submitMdlpBarcodeScan failed:", err);
		return { success: false, error: err instanceof Error ? err.message : "Сетевой сбой при связи с сервером" };
	}
}

/** Реальный health-check статуса связи со шлюзом МДЛП Честный Знак ЦРПТ (Мандат 8e / [MDL-02]) */
export async function fetchMdlpStatus(signal?: AbortSignal): Promise<{
	status: "online" | "degraded" | "offline";
	mode: string;
	isConnected: boolean;
	message: string;
	registeredItemsCount: number;
	disposedItemsCount: number;
	pendingQueueCount: number;
	lastCheckAt: string;
	fetchFailed?: boolean;
}> {
	const res = await fetch("/api/mdlp/status", {
		headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
		...(signal ? { signal } : {}),
	});
	if (!res.ok) throw new Error(`Не удалось проверить связь с системой маркировки (${res.status})`);
	const data = await parseJsonEnvelope(res, mdlpStatusResponseSchema, "Некорректный ответ статуса МДЛП");
	return {
		status: data.status ?? "offline",
		mode: data.mode ?? "offline_autonomous",
		isConnected: Boolean(data.isConnected),
		message: data.message ?? "Автономный контур клиники",
		registeredItemsCount: Number(data.registeredItemsCount ?? 0),
		disposedItemsCount: Number(data.disposedItemsCount ?? 0),
		pendingQueueCount: Number(data.pendingQueueCount ?? 0),
		lastCheckAt: data.lastCheckAt ?? new Date().toISOString(),
	};
}

/** Запрос реальных препаратов на балансе организации из PostgreSQL для списания смены */
export async function fetchMdlpInStockItems(limit = 10, signal?: AbortSignal): Promise<ChestnyZnakScannedItem[]> {
	try {
		const res = await fetch(`/api/mdlp/items?status=in_stock&limit=${limit}`, {
			headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			throw new Error(`Ошибка загрузки остатков МДЛП (${res.status})`);
		}
		const data = await parseJsonEnvelope(res, mdlpItemsListResponseSchema, "Некорректный список препаратов МДЛП");
		if (!data.items) return [];

		return data.items.map((row) => {
			const cost = row.costRub != null && !Number.isNaN(Number(row.costRub)) ? Number(row.costRub) : null;
			return createChestnyZnakScannedItem(row.rawBarcode || row.sgtin || "", {
				costRub: cost,
			});
		});
	} catch (err: unknown) {
		logger.warn("[MDLP ApiClient] fetchMdlpInStockItems failed:", err);
		throw err instanceof Error ? err : new Error("Не удалось загрузить препараты МДЛП");
	}
}

/** Пакетное списание медикаментов МДЛП (/api/mdlp/batch-disposal) — SSOT */
export async function submitMdlpBatchDisposalRawApi(
	payload: Record<string, unknown>,
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<Response> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	return fetch("/api/mdlp/batch-disposal", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
			"X-Idempotency-Key": idempotencyKey,
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/** Синхронизация очереди списаний МДЛП с бэкендом Fastify и БД PostgreSQL */
export async function syncMdlpQueueToBackend(
	queue: readonly MdlpOfflinePackage[],
	signal?: AbortSignal,
): Promise<{ syncedCount: number; failedCount: number; updatedQueue: MdlpOfflinePackage[] }> {
	const queuedPackages = queue.filter((p) => p.status !== "synced");
	if (queuedPackages.length === 0) return { syncedCount: 0, failedCount: 0, updatedQueue: [...queue] };

	let syncedCount = 0;
	let failedCount = 0;
	const updated = queue.map((pkg) => (pkg.status === "synced" ? pkg : { ...pkg }));

	for (let i = 0; i < updated.length; i++) {
		const current = updated[i];
		if (!current || current.status === "synced") continue;
		try {
			const idempotencyKey = current.idempotencyKey ?? generateUuidV7();
			updated[i] = { ...current, idempotencyKey };
			const res = await submitMdlpBatchDisposalRawApi(
				{
					docNum: current.docNum,
					docDate: current.docDate,
					patientId: current.patientId ?? undefined,
					visitId: current.visitId ?? undefined,
					reason: current.reason || "Списание при оказании медпомощи",
					items: current.items.map((it) => ({
						rawBarcode: it.rawBarcode, sgtin: it.sgtin, gtin: it.gtin, serialNumber: it.serialNumber, costRub: it.costRub,
					})),
				},
				{ idempotencyKey, signal },
			);
			if (res.ok) {
				updated[i] = { ...current, idempotencyKey, status: "synced" };
				syncedCount++;
			} else {
				failedCount++;
			}
		} catch (err: unknown) {
			logger.debug("[MDLP ApiClient] sync item failed:", err);
			failedCount++;
		}
	}
	return { syncedCount, failedCount, updatedQueue: updated };
}

/** Получение активной очереди списания маркировки с сервера */
export async function fetchMdlpLiveQueue(signal?: AbortSignal): Promise<MdlpOfflinePackage[]> {
	try {
		const res = await fetch("/api/mdlp/queue", {
			headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			throw new Error(`Ошибка загрузки очереди МДЛП (${res.status})`);
		}
		const data = await parseJsonEnvelope(res, mdlpQueueListResponseSchema, "Некорректный ответ очереди МДЛП");
		const rawQueue = data.items ?? data.queue;
		if (!rawQueue) return [];

		const storeState = useAppStore.getState();
		const rawTz =
			storeState.clinicProfileDraft?.timezone ?? storeState.dashboard?.clinicSettings?.profile?.timezone;
		const clinicTz =
			typeof rawTz === "string" && isValidIanaTimeZone(rawTz.trim())
				? rawTz.trim()
				: DEFAULT_CLINIC_TIMEZONE;
		const todayStr = getClinicTodayYmd(clinicTz);
		const dateCompact = todayStr.replace(/-/g, "");

		return rawQueue.map((item, idx) => {
			const parsedCost = item.costRub != null ? Number(item.costRub) : Number.NaN;
			const safeCostRub = Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0;
			return {
				id: item.id || `live-mdlp-q-${idx}`,
				createdAt: item.queuedAt || new Date().toISOString(),
				docNum: `АКТ-ВЫБЫТИЕ-${dateCompact}-${String(idx + 1).padStart(3, "0")}`,
				docDate: todayStr,
				mode: "care_dispense" as const,
				itemsCount: 1,
				totalCostRub: safeCostRub,
				items: item.rawBarcode ? [createChestnyZnakScannedItem(item.rawBarcode, { costRub: safeCostRub })] : [],
				status: "queued" as const,
				reason: "Очередь списания карпул (кабинет)",
				patientId: item.patientId ?? undefined,
				visitId: item.visitId ?? undefined,
			};
		});
	} catch (err: unknown) {
		logger.warn("[MDLP ApiClient] fetchMdlpLiveQueue failed:", err);
		throw err instanceof Error ? err : new Error("Не удалось загрузить очередь МДЛП");
	}
}

/** Удаление одной позиции из серверной очереди списания МДЛП (/api/mdlp/queue/remove) */
export async function removeMdlpQueueItemApi(
	itemId: string,
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{ readonly removed: boolean }> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch("/api/mdlp/queue/remove", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
			"X-Idempotency-Key": idempotencyKey,
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify({ itemId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw new Error(`Не удалось убрать позицию из очереди маркировки (${res.status})`);
	}
	const data = await parseJsonEnvelope(
		res,
		mdlpQueueRemoveResponseSchema,
		"Некорректный ответ удаления позиции из очереди МДЛП",
	);
	return { removed: Boolean(data.removed ?? data.success ?? true) };
}

/** Полная очистка серверной очереди списания МДЛП (/api/mdlp/queue/clear) */
export async function clearMdlpQueueApi(options?: {
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly clearedCount: number }> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch("/api/mdlp/queue/clear", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
			"X-Idempotency-Key": idempotencyKey,
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw new Error(`Не удалось очистить очередь маркировки (${res.status})`);
	}
	const data = await parseJsonEnvelope(
		res,
		mdlpQueueClearResponseSchema,
		"Некорректный ответ очистки очереди МДЛП",
	);
	return { clearedCount: data.clearedCount ?? 0 };
}

/** Серверная генерация печатного акта списания медикаментов МДЛП (/api/mdlp/disposal-act) */
export async function generateMdlpDisposalActApi(
	payload: {
		readonly actNumber?: string | undefined;
		readonly actDate?: string | undefined;
		readonly organizationName?: string | undefined;
		readonly organizationInn?: string | undefined;
		readonly organizationAddress?: string | undefined;
		readonly departmentName?: string | undefined;
		readonly cabinetName?: string | undefined;
		readonly seniorNurseName?: string | undefined;
		readonly chiefDoctorName?: string | undefined;
		readonly dentistName?: string | undefined;
		readonly approverRole?: "senior_nurse" | "doctor" | "administrator" | "authorized_staff" | undefined;
		readonly approverName?: string | undefined;
		readonly approvedByFullName?: string | undefined;
		readonly approvedByPositionRu?: string | undefined;
		readonly paperJournalAcknowledged?: boolean | undefined;
		readonly notes?: string | undefined;
		readonly useQueue?: boolean | undefined;
		readonly items?: readonly {
			readonly id?: string | undefined;
			readonly rawBarcode?: string | null | undefined;
			readonly sgtin?: string | null | undefined;
			readonly costRub?: number | null | undefined;
		}[] | undefined;
	},
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{ readonly html: string; readonly actData: Record<string, unknown> | null }> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch("/api/mdlp/disposal-act", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
			"X-Idempotency-Key": idempotencyKey,
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw new Error(`Не удалось сформировать акт списания на сервере (${res.status})`);
	}
	const data = await parseJsonEnvelope(
		res,
		mdlpDisposalActResponseSchema,
		"Некорректный ответ генерации акта списания МДЛП",
	);
	return { html: data.html, actData: data.actData ?? null };
}
