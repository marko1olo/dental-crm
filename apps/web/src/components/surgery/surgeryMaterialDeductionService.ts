/**
 * surgeryMaterialDeductionService.ts — Сервис списания материалов амбулаторной хирургии.
 * Изолирует сетевой сайд-эффект быстрого списания расходников по техкарте (BOM).
 * При сбое сети/сервера возвращает честный status: "failed" без фантомного списания,
 * не блокируя операцию врача у кресла (Мандаты 8e, 8v, 8bi).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const deductedItemResponseSchema = z
	.object({
		itemId: z.string().optional(),
		itemName: z.string().optional(),
		name: z.string().optional(),
		unit: z.string().optional(),
		quantity: z.number().finite().optional(),
		remainingStock: z.number().finite().optional(),
		isOverdraft: z.boolean().optional(),
	})
	.passthrough();

const surgicalQuickDeductResponseSchema = z
	.object({
		bundleType: z.string().optional(),
		success: z.boolean().optional(),
		isOverdraft: z.boolean().optional(),
		deductedItemsCount: z.number().int().nonnegative().optional(),
		messageRu: z.string().optional(),
		deductedItems: z.array(deductedItemResponseSchema).optional(),
		warnings: z.array(z.string()).optional(),
	})
	.passthrough();

export type SurgicalMaterialDeductionStatus = "synced" | "overdraft" | "failed";

export type SurgicalMaterialDeductionErrorCode =
	| "FETCH_UNAVAILABLE"
	| "NETWORK_ERROR"
	| "INVALID_RESPONSE_JSON"
	| "INVALID_RESPONSE_SCHEMA"
	| "HTTP_ERROR"
	| "DEDUCTION_DECLINED";

export interface SurgicalMaterialDeductionItem {
	readonly name: string;
	readonly unit: string;
	readonly quantity: number;
	readonly isOverdraft: boolean;
}

export interface SurgicalMaterialDeductionResult {
	readonly success: boolean;
	readonly status: SurgicalMaterialDeductionStatus;
	readonly isOverdraft: boolean;
	readonly deductedItems: readonly SurgicalMaterialDeductionItem[];
	readonly messageRu: string;
	readonly httpStatus?: number | undefined;
	readonly errorCode?: SurgicalMaterialDeductionErrorCode | undefined;
}

export interface QuickDeductSurgicalMaterialsParams {
	readonly materials: readonly {
		readonly name: string;
		readonly unit: string;
		readonly quantity: number;
		readonly isWarehouseCritical?: boolean | undefined;
	}[];
	readonly hasWarehouseDelay?: boolean | undefined;
	readonly operationTitle?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly category?: string | undefined;
	readonly protocolId?: string | undefined;
	readonly toothNumber?: number | undefined;
	readonly sutureMaterial?: string | undefined;
	readonly implantBrand?: string | undefined;
	readonly visitId?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

function buildDeductionNotes(
	params: QuickDeductSurgicalMaterialsParams,
	title: string,
): string {
	const details: string[] = [];
	if (params.protocolId?.trim()) {
		details.push(`протокол: ${params.protocolId.trim()}`);
	}
	if (params.implantBrand?.trim()) {
		details.push(`система: ${params.implantBrand.trim()}`);
	}
	if (params.sutureMaterial?.trim()) {
		details.push(`шовный материал: ${params.sutureMaterial.trim()}`);
	}
	const base = `Списание по техкарте «${title}» (${params.materials.length} поз.)`;
	return details.length > 0 ? `${base}; ${details.join(", ")}` : base;
}

function buildHttpErrorMessageRu(status: number, title: string): string {
	if (status === 401) {
		return `Списание материалов по операции «${title}» не прошло — сессия истекла. Войдите снова и повторите. Операцию можно продолжать.`;
	}
	if (status === 403) {
		return `Недостаточно прав для списания материалов по операции «${title}». Операцию можно продолжать.`;
	}
	return `Не удалось списать материалы по операции «${title}» — сервер не подтвердил запрос. Операцию можно продолжать; повторите позже.`;
}

export async function quickDeductSurgicalMaterials(
	params: QuickDeductSurgicalMaterialsParams,
): Promise<SurgicalMaterialDeductionResult> {
	const title = params.operationTitle || "Хирургия";
	const cat =
		params.category ||
		(title.toLowerCase().includes("имплант")
			? "implant"
			: title.toLowerCase().includes("синус")
				? "sinus_gbr"
				: title.toLowerCase().includes("удален")
					? "surgery_extraction"
					: title.toLowerCase().includes("резекц")
						? "surgery_apicoectomy"
						: "surgery");

	let bundleType:
		| "surgery"
		| "implant"
		| "sinus_gbr"
		| "surgery_extraction"
		| "surgery_apicoectomy"
		| "anesthesia_carpule" = "surgery";
	if (cat === "implant") bundleType = "implant";
	else if (cat === "sinus_gbr") bundleType = "sinus_gbr";
	else if (cat === "surgery_extraction" || cat === "extraction")
		bundleType = "surgery_extraction";
	else if (cat === "surgery_apicoectomy" || cat === "resection_periostotomy")
		bundleType = "surgery_apicoectomy";

	if (typeof fetch !== "function") {
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			errorCode: "FETCH_UNAVAILABLE",
			messageRu: `Не удалось списать материалы по операции «${title}» — сетевой запрос недоступен. Операцию можно продолжать; повторите позже.`,
		};
	}

	const trimmedVisitId = params.visitId?.trim() ?? "";
	const hasValidVisitId = UUID_RE.test(trimmedVisitId);
	const hasValidTooth =
		typeof params.toothNumber === "number" &&
		Number.isInteger(params.toothNumber) &&
		params.toothNumber >= 11 &&
		params.toothNumber <= 85;
	const idempotencyKey = params.idempotencyKey?.trim() || generateUuidV7();

	const requestBody: {
		bundleType: typeof bundleType;
		notes: string;
		toothNumberFdi?: number;
		visitId?: string;
	} = {
		bundleType,
		notes: buildDeductionNotes(params, title),
		...(hasValidTooth ? { toothNumberFdi: params.toothNumber } : {}),
		...(hasValidVisitId ? { visitId: trimmedVisitId } : {}),
	};

	let res: Response;
	try {
		res = await fetch("/api/surgery/materials/quick-deduct", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify(requestBody),
		});
	} catch (err) {
		clientLogger.warn(
			"[surgeryMaterialDeductionService] Сбой сети при списании расходников:",
			err,
		);
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			errorCode: "NETWORK_ERROR",
			messageRu: `Нет связи со складом — списание по операции «${title}» не выполнено. Операцию можно продолжать; повторите позже.`,
		};
	}

	if (!res.ok) {
		clientLogger.warn(
			"[surgeryMaterialDeductionService] Сервер отклонил списание расходников:",
			{ status: res.status, bundleType },
		);
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			httpStatus: res.status,
			errorCode: "HTTP_ERROR",
			messageRu: buildHttpErrorMessageRu(res.status, title),
		};
	}

	let rawJson: unknown;
	try {
		rawJson = await res.json();
	} catch (err) {
		clientLogger.warn(
			"[surgeryMaterialDeductionService] Некорректный JSON ответа списания расходников:",
			err,
		);
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			httpStatus: res.status,
			errorCode: "INVALID_RESPONSE_JSON",
			messageRu: `Ответ склада не прочитан — материалы операции «${title}» могли не списаться. Проверьте остатки и повторите при необходимости.`,
		};
	}

	const unwrapped = unwrapApiEnvelope(rawJson);
	const parsed = surgicalQuickDeductResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		clientLogger.warn(
			"[surgeryMaterialDeductionService] Ответ списания расходников не соответствует контракту:",
			parsed.error.issues,
		);
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			httpStatus: res.status,
			errorCode: "INVALID_RESPONSE_SCHEMA",
			messageRu: `Ответ склада пришёл в неожиданном формате — проверьте списание по операции «${title}».`,
		};
	}

	const payload = parsed.data;
	if (payload.success === false) {
		return {
			success: false,
			status: "failed",
			isOverdraft: false,
			deductedItems: [],
			httpStatus: res.status,
			errorCode: "DEDUCTION_DECLINED",
			messageRu:
				payload.messageRu?.trim() ||
				`Склад не подтвердил списание по операции «${title}». Операцию можно продолжать; проверьте остатки позже.`,
		};
	}

	const isOverdraft = Boolean(payload.isOverdraft);
	const serverItems = payload.deductedItems;

	if (Array.isArray(serverItems) && serverItems.length === 0) {
		return {
			success: true,
			status: isOverdraft ? "overdraft" : "synced",
			isOverdraft,
			deductedItems: [],
			messageRu: `Позиции техкарты для операции «${title}» на складе не найдены — проверьте настройки склада позже. Операцию можно продолжать.`,
		};
	}

	const deductedItems: SurgicalMaterialDeductionItem[] = Array.isArray(serverItems)
		? serverItems.map((item) => ({
				name: item.itemName?.trim() || item.name?.trim() || "Материал",
				unit: item.unit?.trim() || "шт.",
				quantity: typeof item.quantity === "number" ? item.quantity : 1,
				isOverdraft:
					typeof item.isOverdraft === "boolean" ? item.isOverdraft : isOverdraft,
			}))
		: params.materials.map((m) => ({
				name: m.name,
				unit: m.unit,
				quantity: m.quantity,
				isOverdraft,
			}));

	const messageRu = isOverdraft
		? `Списано ${deductedItems.length} поз. по операции «${title}» в минус — операцию можно продолжать.`
		: `Материалы операции «${title}» (${deductedItems.length} поз.) списаны.`;

	return {
		success: true,
		status: isOverdraft ? "overdraft" : "synced",
		isOverdraft,
		deductedItems,
		messageRu,
	};
}
