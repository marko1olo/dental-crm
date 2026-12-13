/**
 * edoGatewayRoutes.ts — EDO Kontur.Diadoc & SBIS UPD 5.03 HTTP Routes (W51 / H-25).
 *
 * Exposes:
 * - POST /api/supply/edo/upd/generate        (generate formalized UPD 5.03 XML with BigInt kopecks)
 * - POST /api/supply/edo/upd/validate        (strict XXE-hardened UPD 5.03 validation & parsing)
 * - POST /api/supply/edo/:provider/send      (dispatch UPD 5.03 to Diadoc/SBIS strictly outside PG TX)
 * - GET  /api/supply/edo/:provider/inbound   (fetch & XXE-validate inbound UPDs outside PG TX)
 * - POST /api/supply/edo/:provider/probe     (health probe Diadoc/SBIS outside PG TX)
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { formatKopecksDecimalString } from "../../lib/moneyBigint.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	EdoDocumentError,
	type EdoHttpTransportOptions,
	edoProviderCodeSchema,
	generateUpd503Xml,
	loadClinicEdoAdapterInTx,
	validateAndParseInboundUpd503,
} from "../../services/edo/edoDocumentsAdapter.js";

const EDO_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const providerParamSchema = z
	.object({
		provider: edoProviderCodeSchema,
	})
	.strict();

const updPartySchema = z
	.object({
		kind: z.enum(["legal", "ip", "individual"]),
		name: z.string().trim().min(1).max(250),
		inn: z.string().trim().min(10).max(12).optional(),
		kpp: z.string().trim().length(9).optional(),
		regionCode: z.string().trim().max(4).optional(),
		address: z.string().trim().max(300).optional(),
	})
	.strict();

const updLineSchema = z
	.object({
		lineNumber: z.number().int().positive().optional(),
		name: z.string().trim().min(1).max(300),
		sku: z.string().trim().max(64).optional(),
		unitCode: z.string().trim().max(16).optional(),
		unitName: z.string().trim().max(32).optional(),
		quantity: z.number().positive(),
		unitPriceExclVatKopecks: z.number().int().nonnegative(),
		netExclVatKopecks: z.number().int().nonnegative(),
		vatRateLabel: z.enum(["без НДС", "0%", "5%", "7%", "10%", "20%", "22%"]),
		vatAmountKopecks: z.number().int().nonnegative(),
		totalWithVatKopecks: z.number().int().nonnegative(),
		kizCodes: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
		batchNumber: z.string().trim().max(64).optional(),
		expiryDateIso: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
	})
	.strict();

const generateUpdBodySchema = z
	.object({
		fileId: z.string().trim().max(128).optional(),
		documentFunction: z.enum(["СЧФДОП", "ДОП", "СЧФ"]).default("СЧФДОП"),
		documentNumber: z.string().trim().min(1).max(64),
		documentDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		clinicTimeZone: z.string().trim().max(64).optional(),
		seller: updPartySchema,
		buyer: updPartySchema,
		signatoryName: z.string().trim().min(1).max(128),
		signatoryPosition: z.string().trim().max(128).optional(),
		currencyCode: z.string().trim().length(3).optional(),
		basisDocumentName: z.string().trim().max(128).optional(),
		basisDocumentNumber: z.string().trim().max(64).optional(),
		basisDocumentDateIso: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		lines: z.array(updLineSchema).min(1).max(500),
	})
	.strict();

const validateUpdBodySchema = z
	.object({
		xml: z.string().min(1).max(12 * 1024 * 1024),
	})
	.strict();

const sendUpdBodySchema = z
	.object({
		counterpartyBoxId: z.string().trim().min(1).max(160),
		updXml: z.string().min(1).max(12 * 1024 * 1024),
		fileName: z.string().trim().max(128).optional(),
		comment: z.string().trim().max(500).optional(),
	})
	.strict();

const inboundQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).default(20),
	})
	.strict();

export interface EdoGatewayRouteDeps {
	readonly runReadTx?: <T>(
		organizationId: string,
		fn: (tx: TenantDb) => Promise<T>,
	) => Promise<T>;
	readonly transport?: EdoHttpTransportOptions | undefined;
}

export async function registerEdoGatewayRoutes(
	app: FastifyInstance,
	deps: EdoGatewayRouteDeps = {},
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/supply/edo/upd/generate",
		permission: "inventory.write",
		authOptions: EDO_AUTH_OPTIONS,
		bodySchema: generateUpdBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			try {
				const generated = generateUpd503Xml({
					...(body.fileId ? { fileId: body.fileId } : {}),
					documentFunction: body.documentFunction,
					documentNumber: body.documentNumber,
					documentDateIso: body.documentDateIso,
					...(body.clinicTimeZone
						? { clinicTimeZone: body.clinicTimeZone }
						: {}),
					seller: body.seller,
					buyer: body.buyer,
					signatoryName: body.signatoryName,
					...(body.signatoryPosition
						? { signatoryPosition: body.signatoryPosition }
						: {}),
					...(body.currencyCode ? { currencyCode: body.currencyCode } : {}),
					...(body.basisDocumentName
						? { basisDocumentName: body.basisDocumentName }
						: {}),
					...(body.basisDocumentNumber
						? { basisDocumentNumber: body.basisDocumentNumber }
						: {}),
					...(body.basisDocumentDateIso
						? { basisDocumentDateIso: body.basisDocumentDateIso }
						: {}),
					lines: body.lines.map((line) => ({
						...(line.lineNumber !== undefined
							? { lineNumber: line.lineNumber }
							: {}),
						name: line.name,
						...(line.sku ? { sku: line.sku } : {}),
						...(line.unitCode ? { unitCode: line.unitCode } : {}),
						...(line.unitName ? { unitName: line.unitName } : {}),
						quantity: line.quantity,
						unitPriceExclVatKopecks: BigInt(line.unitPriceExclVatKopecks),
						netExclVatKopecks: BigInt(line.netExclVatKopecks),
						vatRateLabel: line.vatRateLabel,
						vatAmountKopecks: BigInt(line.vatAmountKopecks),
						totalWithVatKopecks: BigInt(line.totalWithVatKopecks),
						...(line.kizCodes ? { kizCodes: line.kizCodes } : {}),
						...(line.batchNumber ? { batchNumber: line.batchNumber } : {}),
						...(line.expiryDateIso
							? { expiryDateIso: line.expiryDateIso }
							: {}),
					})),
				});

				return reply.status(200).send({
					formatVersion: generated.formatVersion,
					fileId: generated.fileId,
					sha256: generated.sha256,
					totalExclVatKopecksString:
						generated.totalExclVatKopecks.toString(10),
					totalExclVatRubString: formatKopecksDecimalString(
						generated.totalExclVatKopecks,
					),
					totalVatKopecksString: generated.totalVatKopecks.toString(10),
					totalVatRubString: formatKopecksDecimalString(
						generated.totalVatKopecks,
					),
					totalWithVatKopecksString:
						generated.totalWithVatKopecks.toString(10),
					totalWithVatRubString: formatKopecksDecimalString(
						generated.totalWithVatKopecks,
					),
					xml: generated.xml,
				});
			} catch (err: unknown) {
				if (err instanceof EdoDocumentError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, err },
					"Failed to generate UPD 5.03 XML",
				);
				return reply.status(400).send({
					error: "UPD_GENERATE_ERROR",
					message:
						err instanceof Error ? err.message : "Ошибка генерации УПД 5.03.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/supply/edo/upd/validate",
		permission: "inventory.read",
		authOptions: EDO_AUTH_OPTIONS,
		bodySchema: validateUpdBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			try {
				const parsed = validateAndParseInboundUpd503(body.xml);
				return reply.status(200).send({
					valid: true,
					formatVersion: parsed.formatVersion,
					fileId: parsed.fileId,
					knd: parsed.knd,
					documentFunction: parsed.documentFunction,
					documentNumber: parsed.documentNumber,
					documentDateRu: parsed.documentDateRu,
					sellerName: parsed.sellerName,
					sellerInn: parsed.sellerInn,
					buyerName: parsed.buyerName,
					buyerInn: parsed.buyerInn,
					totalExclVatKopecksString: parsed.totalExclVatKopecks.toString(10),
					totalExclVatRubString: formatKopecksDecimalString(
						parsed.totalExclVatKopecks,
					),
					totalVatKopecksString: parsed.totalVatKopecks.toString(10),
					totalWithVatKopecksString: parsed.totalWithVatKopecks.toString(10),
					totalWithVatRubString: formatKopecksDecimalString(
						parsed.totalWithVatKopecks,
					),
					xmlSha256: parsed.xmlSha256,
					lines: parsed.lines.map((line) => ({
						lineNumber: line.lineNumber,
						name: line.name,
						sku: line.sku,
						unitCode: line.unitCode,
						unitName: line.unitName,
						quantity: line.quantity,
						unitPriceExclVatKopecksString:
							line.unitPriceExclVatKopecks.toString(10),
						netExclVatKopecksString: line.netExclVatKopecks.toString(10),
						vatRateLabel: line.vatRateLabel,
						vatAmountKopecksString: line.vatAmountKopecks.toString(10),
						totalWithVatKopecksString: line.totalWithVatKopecks.toString(10),
						kizCodes: line.kizCodes,
					})),
				});
			} catch (err: unknown) {
				if (err instanceof EdoDocumentError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, err },
					"Failed to validate inbound UPD 5.03 XML",
				);
				return reply.status(400).send({
					error: "INVALID_UPD_XML",
					message:
						err instanceof Error
							? err.message
							: "Ошибка проверки XML-документа УПД 5.03.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/supply/edo/:provider/send",
		permission: "inventory.write",
		authOptions: EDO_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		bodySchema: sendUpdBodySchema,
		handler: async ({
			organizationId,
			params,
			body,
			runReadTx,
			request,
			reply,
		}) => {
			const idempotencyKey = extractIdempotencyKey(request) ?? undefined;
			const readRunner = deps.runReadTx
				? <T>(fn: (tx: TenantDb) => Promise<T>) =>
						deps.runReadTx ? deps.runReadTx(organizationId, fn) : runReadTx(fn)
				: runReadTx;

			try {
				const adapter = await readRunner((tx) =>
					loadClinicEdoAdapterInTx(
						tx,
						organizationId,
						params.provider,
						deps.transport,
					),
				);
				const sent = await adapter.sendUpd503({
					organizationId,
					counterpartyBoxId: body.counterpartyBoxId,
					updXml: body.updXml,
					...(body.fileName ? { fileName: body.fileName } : {}),
					...(body.comment ? { comment: body.comment } : {}),
					...(idempotencyKey ? { idempotencyKey } : {}),
				});
				return reply.status(201).send(sent);
			} catch (err: unknown) {
				if (err instanceof EdoDocumentError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Failed to dispatch UPD 5.03 via EDO",
				);
				return reply.status(502).send({
					error: "EDO_GATEWAY_ERROR",
					message:
						err instanceof Error
							? err.message
							: "Ошибка отправки УПД через ЭДО.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/supply/edo/:provider/inbound",
		permission: "inventory.read",
		authOptions: EDO_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		querySchema: inboundQuerySchema,
		handler: async ({
			organizationId,
			params,
			query,
			runReadTx,
			request,
			reply,
		}) => {
			const readRunner = deps.runReadTx
				? <T>(fn: (tx: TenantDb) => Promise<T>) =>
						deps.runReadTx ? deps.runReadTx(organizationId, fn) : runReadTx(fn)
				: runReadTx;

			try {
				const adapter = await readRunner((tx) =>
					loadClinicEdoAdapterInTx(
						tx,
						organizationId,
						params.provider,
						deps.transport,
					),
				);
				const items = await adapter.fetchInboundUpd503({
					organizationId,
					limit: query.limit,
				});
				return reply.status(200).send({
					providerCode: params.provider,
					count: items.length,
					items: items.map((item) => ({
						providerCode: item.providerCode,
						externalDocumentId: item.externalDocumentId,
						title: item.title,
						parsedUpd: {
							formatVersion: item.parsedUpd.formatVersion,
							fileId: item.parsedUpd.fileId,
							documentNumber: item.parsedUpd.documentNumber,
							documentDateRu: item.parsedUpd.documentDateRu,
							sellerName: item.parsedUpd.sellerName,
							sellerInn: item.parsedUpd.sellerInn,
							buyerName: item.parsedUpd.buyerName,
							buyerInn: item.parsedUpd.buyerInn,
							totalExclVatKopecksString:
								item.parsedUpd.totalExclVatKopecks.toString(10),
							totalVatKopecksString:
								item.parsedUpd.totalVatKopecks.toString(10),
							totalWithVatKopecksString:
								item.parsedUpd.totalWithVatKopecks.toString(10),
							xmlSha256: item.parsedUpd.xmlSha256,
							linesCount: item.parsedUpd.lines.length,
						},
					})),
				});
			} catch (err: unknown) {
				if (err instanceof EdoDocumentError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Failed to fetch inbound EDO documents",
				);
				return reply.status(502).send({
					error: "EDO_GATEWAY_ERROR",
					message:
						err instanceof Error
							? err.message
							: "Ошибка получения входящих документов ЭДО.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/supply/edo/:provider/probe",
		permission: "settings.write",
		authOptions: EDO_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		handler: async ({ organizationId, params, runReadTx, request, reply }) => {
			const readRunner = deps.runReadTx
				? <T>(fn: (tx: TenantDb) => Promise<T>) =>
						deps.runReadTx ? deps.runReadTx(organizationId, fn) : runReadTx(fn)
				: runReadTx;

			try {
				const adapter = await readRunner((tx) =>
					loadClinicEdoAdapterInTx(
						tx,
						organizationId,
						params.provider,
						deps.transport,
					),
				);
				const probe = await adapter.healthProbe(organizationId);
				return reply.status(200).send(probe);
			} catch (err: unknown) {
				if (err instanceof EdoDocumentError) {
					return reply.status(err.statusCode).send({
						providerCode: params.provider,
						ok: false,
						latencyMs: 0,
						humanMessageRu: err.message,
						errorCode: err.code,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"EDO healthProbe error",
				);
				return reply.status(502).send({
					providerCode: params.provider,
					ok: false,
					latencyMs: 0,
					humanMessageRu: "Ошибка проверки подключения ЭДО.",
					errorCode: "EDO_GATEWAY_ERROR",
				});
			}
		},
	});
}
