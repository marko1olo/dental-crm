/**
 * supplyEdoApi.ts — Единый типизированный HTTP-клиент ЭДО/УПД и контроля маржи имплантатов (W51/H-25 SSOT).
 *
 * Покрывает 8 канонических маршрутов:
 * - GET  /api/supply/edo/:provider/inbound
 * - POST /api/supply/edo/:provider/probe
 * - POST /api/supply/edo/:provider/send
 * - POST /api/supply/edo/upd/parse
 * - POST /api/supply/edo/upd/validate
 * - POST /api/supply/edo/upd/generate
 * - POST /api/supply/edo/upd/commit
 * - POST /api/supply/implants/scan-margin
 */

import type {
	CommitEdoUpdBodyInput,
	ImplantScanMarginInput,
	ParsedEdoUpdResult,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readClinicalJsonStrict,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

export type EdoProviderCodeClient = "diadoc" | "sbis";

export interface Upd503PartyInput {
	readonly kind: "legal" | "ip" | "individual";
	readonly name: string;
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly regionCode?: string | undefined;
	readonly address?: string | undefined;
}

export interface Upd503GenerateLineInput {
	readonly lineNumber?: number | undefined;
	readonly name: string;
	readonly sku?: string | undefined;
	readonly unitCode?: string | undefined;
	readonly unitName?: string | undefined;
	readonly quantity: number;
	readonly unitPriceExclVatKopecks: number;
	readonly netExclVatKopecks: number;
	readonly vatRateLabel: "без НДС" | "0%" | "5%" | "7%" | "10%" | "20%" | "22%";
	readonly vatAmountKopecks: number;
	readonly totalWithVatKopecks: number;
	readonly kizCodes?: readonly string[] | undefined;
	readonly batchNumber?: string | undefined;
	readonly expiryDateIso?: string | undefined;
}

export interface GenerateEdoUpdInput {
	readonly fileId?: string | undefined;
	readonly documentFunction?: "СЧФДОП" | "ДОП" | "СЧФ" | undefined;
	readonly documentNumber: string;
	readonly documentDateIso: string;
	readonly clinicTimeZone?: string | undefined;
	readonly seller: Upd503PartyInput;
	readonly buyer: Upd503PartyInput;
	readonly signatoryName: string;
	readonly signatoryPosition?: string | undefined;
	readonly currencyCode?: string | undefined;
	readonly basisDocumentName?: string | undefined;
	readonly basisDocumentNumber?: string | undefined;
	readonly basisDocumentDateIso?: string | undefined;
	readonly lines: readonly Upd503GenerateLineInput[];
}

export interface ParseEdoUpdInput {
	readonly xmlContent?: string | undefined;
	readonly xmlBase64?: string | undefined;
	readonly supplierId?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly useLlmFallback?: boolean | undefined;
}

export interface SendEdoUpdInput {
	readonly counterpartyBoxId: string;
	readonly updXml: string;
	readonly fileName?: string | undefined;
	readonly comment?: string | undefined;
}

export const edoInboundUpdSummarySchema = z
	.object({
		formatVersion: z.string(),
		fileId: z.string().nullable(),
		documentNumber: z.string(),
		documentDateRu: z.string(),
		sellerName: z.string(),
		sellerInn: z.string().nullable(),
		buyerName: z.string(),
		buyerInn: z.string().nullable(),
		totalExclVatKopecksString: z.string(),
		totalVatKopecksString: z.string(),
		totalWithVatKopecksString: z.string(),
		xmlSha256: z.string(),
		linesCount: z.number().int().nonnegative(),
	})
	.passthrough();

export const edoInboundDocumentItemSchema = z
	.object({
		providerCode: z.enum(["diadoc", "sbis"]),
		externalDocumentId: z.string(),
		title: z.string(),
		parsedUpd: edoInboundUpdSummarySchema,
	})
	.passthrough();

export const edoInboundResponseSchema = z
	.object({
		providerCode: z.enum(["diadoc", "sbis"]),
		count: z.number().int().nonnegative(),
		items: z.array(edoInboundDocumentItemSchema),
	})
	.passthrough();

export type EdoInboundResponse = z.infer<typeof edoInboundResponseSchema>;

export const edoProbeResponseSchema = z
	.object({
		providerCode: z.enum(["diadoc", "sbis"]),
		ok: z.boolean(),
		latencyMs: z.number().nonnegative(),
		humanMessageRu: z.string(),
		errorCode: z.string().nullable().optional(),
	})
	.passthrough();

export type EdoProbeResponse = z.infer<typeof edoProbeResponseSchema>;

export const edoSendResponseSchema = z
	.object({
		providerCode: z.enum(["diadoc", "sbis"]),
		messageId: z.string(),
		documentId: z.string(),
		sha256: z.string(),
		status: z.enum(["sent", "queued"]),
	})
	.passthrough();

export type EdoSendResponse = z.infer<typeof edoSendResponseSchema>;

export const edoGeneratedUpdResponseSchema = z
	.object({
		formatVersion: z.string(),
		fileId: z.string(),
		sha256: z.string(),
		totalExclVatKopecksString: z.string(),
		totalExclVatRubString: z.string(),
		totalVatKopecksString: z.string(),
		totalVatRubString: z.string(),
		totalWithVatKopecksString: z.string(),
		totalWithVatRubString: z.string(),
		xml: z.string(),
	})
	.passthrough();

export type EdoGeneratedUpdResponse = z.infer<typeof edoGeneratedUpdResponseSchema>;

export const edoValidatedUpdLineSchema = z
	.object({
		lineNumber: z.number().int().positive(),
		name: z.string(),
		sku: z.string().nullable(),
		unitCode: z.string().nullable(),
		unitName: z.string().nullable(),
		quantity: z.number(),
		unitPriceExclVatKopecksString: z.string(),
		netExclVatKopecksString: z.string(),
		vatRateLabel: z.string(),
		vatAmountKopecksString: z.string(),
		totalWithVatKopecksString: z.string(),
		kizCodes: z.array(z.string()),
	})
	.passthrough();

export const edoValidatedUpdResponseSchema = z
	.object({
		valid: z.boolean(),
		formatVersion: z.string(),
		fileId: z.string().nullable(),
		knd: z.string().nullable(),
		documentFunction: z.string().nullable(),
		documentNumber: z.string(),
		documentDateRu: z.string(),
		sellerName: z.string(),
		sellerInn: z.string().nullable(),
		buyerName: z.string(),
		buyerInn: z.string().nullable(),
		totalExclVatKopecksString: z.string(),
		totalExclVatRubString: z.string(),
		totalVatKopecksString: z.string(),
		totalWithVatKopecksString: z.string(),
		totalWithVatRubString: z.string(),
		xmlSha256: z.string(),
		lines: z.array(edoValidatedUpdLineSchema),
	})
	.passthrough();

export type EdoValidatedUpdResponse = z.infer<typeof edoValidatedUpdResponseSchema>;

const parsedEdoUpdLineSchema = z
	.object({
		lineNumber: z.number().int().positive(),
		supplierSku: z.string(),
		supplierItemName: z.string(),
		unitCode: z.string().nullable(),
		unitName: z.string().nullable(),
		docQuantity: z.number(),
		unitPriceExclVatKopecks: z.number().int(),
		vatRatePercent: z.number(),
		vatAmountKopecks: z.number().int(),
		lineTotalWithVatKopecks: z.number().int(),
		batchNumber: z.string().nullable(),
		expiryDate: z.string().nullable(),
		gtin: z.string().nullable(),
		kizCodes: z.array(z.string()),
		match: z
			.object({
				strategy: z.enum(["exact_sku", "pg_trgm", "llm_zero_pii", "unmatched"]),
				confidence: z.number(),
				inventoryItemId: z.string().nullable(),
				inventoryItemName: z.string().nullable(),
				packMultiplier: z.number(),
				computedBaseUnits: z.number(),
				unitBaseCostKopecks: z.number(),
				candidates: z.array(
					z.object({
						inventoryItemId: z.string(),
						inventoryItemName: z.string(),
						sku: z.string().nullable(),
						score: z.number(),
					}),
				),
			})
			.passthrough(),
	})
	.passthrough();

const parsedEdoUpdResultSchema = z
	.object({
		formatVersion: z.string(),
		fileId: z.string().nullable(),
		updNumber: z.string(),
		updDate: z.string(),
		edoXmlSha256: z.string(),
		supplier: z
			.object({
				matchedSupplierId: z.string().nullable(),
				matchedSupplierName: z.string().nullable(),
				name: z.string(),
				inn: z.string().nullable(),
				kpp: z.string().nullable(),
			})
			.passthrough(),
		totalWithVatKopecks: z.number().int(),
		totalVatKopecks: z.number().int(),
		lines: z.array(parsedEdoUpdLineSchema),
		unmatchedCount: z.number().int().nonnegative(),
	})
	.passthrough();

export const commitEdoUpdResultSchema = z
	.object({
		purchaseOrderId: z.string(),
		supplierId: z.string(),
		receivedLinesCount: z.number().int().nonnegative(),
		totalBaseUnitsAdded: z.number().int().nonnegative(),
		clearedOverdraftVisitsCount: z.number().int().nonnegative(),
		impactedVisitIds: z.array(z.string()),
	})
	.passthrough();

export type CommitEdoUpdResult = z.infer<typeof commitEdoUpdResultSchema>;

export const implantScanMarginResultSchema = z
	.object({
		inventoryItemId: z.string(),
		inventoryItemName: z.string(),
		gtin: z.string().nullable(),
		serialNumber: z.string().nullable(),
		batchNumber: z.string().nullable(),
		implantUnitCostKopecks: z.number().int().nonnegative(),
		isOverdraft: z.boolean(),
		unitEconomics: z
			.object({
				grossBilledKopecks: z.number().int(),
				discountKopecks: z.number().int(),
				netPaidKopecks: z.number().int(),
				materialsBomKopecks: z.number().int(),
				implantsLotKopecks: z.number().int(),
				labCostKopecks: z.number().int(),
				acquiringFeeKopecks: z.number().int(),
				estimatedTaxKopecks: z.number().int(),
				payrollCostKopecks: z.number().int(),
				netContributionKopecks: z.number().int(),
				marginBps: z.number().int(),
			})
			.passthrough()
			.nullable(),
	})
	.passthrough();

export type ImplantScanMarginResult = z.infer<typeof implantScanMarginResultSchema>;

async function parseUnwrappedSupplyResponse<T>(
	res: Response,
	schema: z.ZodType<T>,
	entityGenitiveRu: string,
	notFoundMessage: string,
): Promise<T> {
	const raw = await readClinicalJsonStrict(
		res,
		buildStandardReadErrorMessage(res.status, entityGenitiveRu, notFoundMessage),
		"supplyEdoApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = schema.safeParse(unwrapped);
	if (parsed.success) {
		return parsed.data;
	}
	const fallbackParsed = schema.safeParse(raw);
	if (fallbackParsed.success) {
		return fallbackParsed.data;
	}
	throw new HttpResponseError(
		`Не удалось прочитать ${entityGenitiveRu}: неожиданный формат ответа сервера.`,
		res.status,
	);
}

export async function fetchEdoInboundDocumentsApi(
	provider: EdoProviderCodeClient,
	params?: { readonly limit?: number | undefined },
	options?: ReadApiRequestOptions,
): Promise<EdoInboundResponse> {
	const searchParams = new URLSearchParams();
	if (params?.limit !== undefined) {
		searchParams.set("limit", String(params.limit));
	}
	const suffix = buildOptionalQuerySuffix(searchParams);
	const res = await fetch(
		`/api/supply/edo/${encodeURIComponent(provider)}/inbound${suffix}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseUnwrappedSupplyResponse(
		res,
		edoInboundResponseSchema,
		"входящих документов обмена",
		"Настройки оператора обмена документами не найдены.",
	);
}

export async function probeEdoProviderApi(
	provider: EdoProviderCodeClient,
	options?: ClinicalRequestOptions,
): Promise<EdoProbeResponse> {
	const res = await fetch(
		`/api/supply/edo/${encodeURIComponent(provider)}/probe`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey, {
				omitJsonContentType: true,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseUnwrappedSupplyResponse(
		res,
		edoProbeResponseSchema,
		"проверки связи с оператором обмена",
		"Оператор обмена документами не настроен.",
	);
}

export async function sendEdoUpdApi(
	provider: EdoProviderCodeClient,
	payload: SendEdoUpdInput,
	options?: ClinicalRequestOptions,
): Promise<EdoSendResponse> {
	const res = await fetch(
		`/api/supply/edo/${encodeURIComponent(provider)}/send`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseUnwrappedSupplyResponse(
		res,
		edoSendResponseSchema,
		"отправки электронной накладной",
		"Оператор обмена или ящик контрагента не найден.",
	);
}

export async function parseEdoUpdApi(
	payload: ParseEdoUpdInput,
	options?: ClinicalRequestOptions,
): Promise<ParsedEdoUpdResult> {
	if (!payload.xmlContent?.trim() && !payload.xmlBase64?.trim()) {
		throw new HttpResponseError("Добавьте XML-документ накладной для разбора.", 400);
	}
	const res = await fetch("/api/supply/edo/upd/parse", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedSupplyResponse(
		res,
		parsedEdoUpdResultSchema,
		"разбора XML накладной УПД",
		"Документ УПД не удалось разобрать.",
	);
}

export async function validateEdoUpdApi(
	xml: string,
	options?: ClinicalRequestOptions,
): Promise<EdoValidatedUpdResponse> {
	if (!xml.trim()) {
		throw new HttpResponseError("Добавьте XML-документ УПД для проверки.", 400);
	}
	const res = await fetch("/api/supply/edo/upd/validate", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ xml }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedSupplyResponse(
		res,
		edoValidatedUpdResponseSchema,
		"проверки формата УПД",
		"Формат документа УПД не прошёл проверку.",
	);
}

export async function generateEdoUpdApi(
	payload: GenerateEdoUpdInput,
	options?: ClinicalRequestOptions,
): Promise<EdoGeneratedUpdResponse> {
	const res = await fetch("/api/supply/edo/upd/generate", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedSupplyResponse(
		res,
		edoGeneratedUpdResponseSchema,
		"формирования файла УПД",
		"Не удалось сформировать файл УПД.",
	);
}

export async function commitEdoUpdApi(
	payload: CommitEdoUpdBodyInput,
	options?: ClinicalRequestOptions,
): Promise<CommitEdoUpdResult> {
	const res = await fetch("/api/supply/edo/upd/commit", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedSupplyResponse(
		res,
		commitEdoUpdResultSchema,
		"проведения УПД на склад",
		"Позиция склада или заказ поставщику не найден.",
	);
}

export async function scanImplantMarginApi(
	payload: ImplantScanMarginInput,
	options?: ClinicalRequestOptions,
): Promise<ImplantScanMarginResult> {
	const res = await fetch("/api/supply/implants/scan-margin", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedSupplyResponse(
		res,
		implantScanMarginResultSchema,
		"сканирования маркировки имплантата",
		"Визит или имплантат на складе не найден.",
	);
}
