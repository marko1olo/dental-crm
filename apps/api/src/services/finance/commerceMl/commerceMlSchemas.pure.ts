import {
	oneCChartOfAccountsSchema,
	oneCClinicProfileSchema,
} from "@dental/shared";
import { z } from "zod";
import { parseInboundCommerceMlSyncXml } from "./commerceMlXmlParser.pure.js";
import { oneCSyncPayloadSchema, type OneCSyncPayload } from "./types.js";

export const DATE_ISO_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const UUID_REGEX =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const booleanQuerySchema = z
	.union([z.boolean(), z.enum(["true", "false", "1", "0"])])
	.transform((v) => v === true || v === "true" || v === "1");

export const exportQuerySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		startDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		endDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		format: z.enum(["xml", "json"]).default("xml"),
		shiftId: z.string().optional(),
		includeRetailSales: booleanQuerySchema.default(true),
		includeMedicalActs: booleanQuerySchema.default(true),
		includeMaterials: booleanQuerySchema.default(true),
		includePayroll: booleanQuerySchema.default(true),
	})
	.strict();

export const exportPostBodySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		startDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		endDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		format: z.enum(["xml", "json"]).default("xml"),
		shiftId: z.string().optional(),
		includeRetailSales: z.boolean().default(true),
		includeMedicalActs: z.boolean().default(true),
		includeMaterials: z.boolean().default(true),
		includePayroll: z.boolean().default(true),
		chartOfAccountsOverrides: oneCChartOfAccountsSchema.partial().optional(),
		clinicProfileOverrides: oneCClinicProfileSchema.partial().optional(),
	})
	.strict();

export const checkDoublePostingBodySchema = z
	.object({
		sha256Hash: z
			.string()
			.min(1, "Необходимо передать sha256Hash пакета или документа"),
		organizationId: z.string().uuid().optional(),
	})
	.strict();

export const catalogQuerySchema = z
	.object({
		format: z.enum(["xml", "json"]).default("xml"),
		classifierName: z.string().optional(),
		catalogName: z.string().optional(),
		includeInactive: booleanQuerySchema.default(false),
		priceTypeTitle: z.string().optional(),
	})
	.strict();

export const offersQuerySchema = z
	.object({
		format: z.enum(["xml", "json"]).default("xml"),
		warehouseName: z.string().optional(),
		includeZeroStock: booleanQuerySchema.default(false),
		priceTypeTitle: z.string().optional(),
	})
	.strict();

export type ExportQueryInput = z.infer<typeof exportQuerySchema>;
export type ExportPostBodyInput = z.infer<typeof exportPostBodySchema>;
export type CheckDoublePostingBodyInput = z.infer<
	typeof checkDoublePostingBodySchema
>;
export type CatalogQueryInput = z.infer<typeof catalogQuerySchema>;
export type OffersQueryInput = z.infer<typeof offersQuerySchema>;

export type ParsedCommerceMlSyncBodyResult =
	| { ok: true; payload: OneCSyncPayload }
	| {
			ok: false;
			statusCode: 400 | 403;
			error: string;
			message: string;
			details?: unknown;
	  };

export function parseInboundCommerceMlSyncPayload(params: {
	body: unknown;
	contentType: string;
	organizationId: string;
	onJsonParseError?: (err: unknown) => void;
}): ParsedCommerceMlSyncBodyResult {
	const { body, contentType, organizationId, onJsonParseError } = params;
	const ctLower = contentType.toLowerCase();

	if (Buffer.isBuffer(body) || typeof body === "string") {
		const headText = (
			Buffer.isBuffer(body) ? body.subarray(0, 64).toString("utf8") : body.slice(0, 64)
		)
			.replace(/^\uFEFF/, "")
			.trimStart();
		const looksLikeJson = !ctLower.includes("xml") && headText.startsWith("{");

		if (looksLikeJson) {
			const rawText = Buffer.isBuffer(body)
				? body.toString("utf8").replace(/^\uFEFF/, "")
				: body.replace(/^\uFEFF/, "");
			let parsedJson: unknown;
			try {
				parsedJson = JSON.parse(rawText);
			} catch (err: unknown) {
				onJsonParseError?.(err);
				return {
					ok: false,
					statusCode: 400,
					error: "ValidationError",
					message: "Некорректный JSON в запросе синхронизации 1С.",
				};
			}
			const parsedOrgId =
				parsedJson && typeof parsedJson === "object"
					? Reflect.get(parsedJson, "organizationId")
					: undefined;
			if (parsedOrgId !== undefined && parsedOrgId !== organizationId) {
				return {
					ok: false,
					statusCode: 403,
					error: "TenantMismatch",
					message: "Указанная организация не совпадает с авторизованным арендатором.",
				};
			}
			const safeJson = oneCSyncPayloadSchema.safeParse({
				...(parsedJson && typeof parsedJson === "object" ? parsedJson : {}),
				organizationId,
			});
			if (!safeJson.success) {
				return {
					ok: false,
					statusCode: 400,
					error: "ValidationError",
					message:
						safeJson.error.issues[0]?.message ??
						"Некорректный JSON-пакет синхронизации 1С.",
					details: safeJson.error.issues,
				};
			}
			return { ok: true, payload: safeJson.data };
		}

		const xmlResult = parseInboundCommerceMlSyncXml(body, organizationId);
		if (!xmlResult.ok) {
			return {
				ok: false,
				statusCode: 400,
				error: "InvalidXmlPayload",
				message: xmlResult.message,
			};
		}
		return { ok: true, payload: xmlResult.payload };
	}

	if (typeof body === "object" && body !== null && !Array.isArray(body)) {
		const parsedRawObj = z.record(z.unknown()).safeParse(body);
		if (!parsedRawObj.success) {
			return {
				ok: false,
				statusCode: 400,
				error: "ValidationError",
				message: "Некорректные данные синхронизации 1С.",
			};
		}
		const rawObj = parsedRawObj.data;
		if (
			rawObj.organizationId !== undefined &&
			rawObj.organizationId !== organizationId
		) {
			return {
				ok: false,
				statusCode: 403,
				error: "TenantMismatch",
				message: "Указанная организация не совпадает с авторизованным арендатором.",
			};
		}
		const safeObj = oneCSyncPayloadSchema.safeParse({
			...rawObj,
			organizationId,
		});
		if (!safeObj.success) {
			return {
				ok: false,
				statusCode: 400,
				error: "ValidationError",
				message:
					safeObj.error.issues[0]?.message ??
					"Некорректные данные синхронизации 1С.",
				details: safeObj.error.issues,
			};
		}
		return { ok: true, payload: safeObj.data };
	}

	return {
		ok: false,
		statusCode: 400,
		error: "ValidationError",
		message: "Передайте JSON или XML CommerceML 2.09 для синхронизации с 1С.",
	};
}
