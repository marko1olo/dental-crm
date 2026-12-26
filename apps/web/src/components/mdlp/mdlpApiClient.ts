import {
	type ChestnyZnakScannedItem,
	createChestnyZnakScannedItem,
	generateUuidV7,
} from "@dental/shared";
import { z } from "zod";
import { isPlainRecord, parseJsonEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { logger } from "../../utils/logger.js";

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

export interface MdlpGatewayStatus {
	readonly status: "online" | "degraded" | "offline";
	readonly mode: string;
	readonly isConnected: boolean;
	readonly message: string;
	readonly registeredItemsCount: number;
	readonly disposedItemsCount: number;
	readonly pendingQueueCount: number;
	readonly lastCheckAt: string;
}

/** Проверка и регистрация кода DataMatrix в ИС МДЛП (/api/mdlp/scan) */
export async function submitMdlpBarcodeScan(
	rawBarcode: string,
	autoRegister = true,
	idempotencyKey = generateUuidV7(),
	signal?: AbortSignal,
): Promise<{
	success: boolean;
	item?: Record<string, unknown> | null;
	parsed?: unknown;
	status?: string;
	error?: string;
}> {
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
			return {
				success: false,
				error: errorMessage || `Не удалось проверить код маркировки (${res.status})`,
			};
		}
		const data = await parseJsonEnvelope(
			res,
			mdlpScanResponseSchema,
			"Некорректный ответ проверки маркировки",
		);
		return {
			success: true,
			item: data.item ?? null,
			parsed: data.parsed ?? null,
			status: data.status ?? "in_stock",
		};
	} catch (err: unknown) {
		logger.warn("[MDLP ApiClient] submitMdlpBarcodeScan failed:", err);
		return {
			success: false,
			error: err instanceof Error ? err.message : "Нет связи с сервером — повторите попытку",
		};
	}
}

/** Проверка состояния шлюза маркировки (/api/mdlp/status) */
export async function fetchMdlpStatus(signal?: AbortSignal): Promise<MdlpGatewayStatus> {
	const res = await fetch("/api/mdlp/status", {
		headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(`Не удалось проверить связь с системой маркировки (${res.status})`);
	}
	const data = await parseJsonEnvelope(
		res,
		mdlpStatusResponseSchema,
		"Некорректный ответ статуса маркировки",
	);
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

/** Загрузка маркированных позиций на балансе клиники (/api/mdlp/items) */
export async function fetchMdlpInStockItems(
	limit = 20,
	signal?: AbortSignal,
): Promise<ChestnyZnakScannedItem[]> {
	try {
		const res = await fetch(`/api/mdlp/items?status=in_stock&limit=${limit}`, {
			headers: { "Content-Type": "application/json", ...denteClinicalReadHeaders() },
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			throw new Error(`Не удалось загрузить остатки маркировки (${res.status})`);
		}
		const data = await parseJsonEnvelope(
			res,
			mdlpItemsListResponseSchema,
			"Некорректный список препаратов маркировки",
		);
		if (!data.items) return [];

		return data.items.map((row) => {
			const parsedCost = row.costRub != null ? Number(row.costRub) : Number.NaN;
			const cost = Number.isFinite(parsedCost) ? parsedCost : null;
			return createChestnyZnakScannedItem(row.rawBarcode || row.sgtin || "", {
				costRub: cost,
			});
		});
	} catch (err: unknown) {
		logger.warn("[MDLP ApiClient] fetchMdlpInStockItems failed:", err);
		throw err instanceof Error ? err : new Error("Не удалось загрузить препараты со склада");
	}
}

/** Пакетное выбытие препаратов (/api/mdlp/batch-disposal) */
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
