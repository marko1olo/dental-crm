/**
 * enterpriseData1cRoutes.ts — 1C:Accounting 3.0 EnterpriseData 1.15+ XML Export & Validator Routes (W51 / H-25).
 *
 * Exposes:
 * - GET  /api/v1/integrations/1c/enterprise-data/export   (XML or JSON accounting package)
 * - POST /api/v1/integrations/1c/enterprise-data/export   (XML or JSON accounting package)
 * - POST /api/v1/integrations/1c/enterprise-data/validate (XXE-safe + Дт===Кт validator)
 */

import { formatDateKeyInTimeZone } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { formatKopecksDecimalString } from "../../lib/moneyBigint.js";
import { safeLogError } from "../../observability/index.js";
import { publicApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import {
	EnterpriseData1cError,
	enterpriseDataExportRequestSchema,
	exportEnterpriseData1cInTx,
	parseAndValidateEnterpriseDataXml,
} from "../../services/finance/enterpriseData1cExporter.js";

const ENTERPRISE_DATA_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const exportQuerySchema = z
	.object({
		startDateIso: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		endDateIso: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		format: z.enum(["json", "xml"]).default("json"),
		anonymizePatients: z.coerce.boolean().default(true),
		includeCashOrders: z.coerce.boolean().default(true),
		includeAcquiring: z.coerce.boolean().default(true),
		includeRetailSales: z.coerce.boolean().default(true),
		includePayroll: z.coerce.boolean().default(true),
		includeReceipts: z.coerce.boolean().default(true),
	})
	.strict();

const exportBodySchema = enterpriseDataExportRequestSchema.extend({
	format: z.enum(["json", "xml"]).default("json"),
});

const validateXmlBodySchema = z
	.object({
		xml: z.string().min(1).max(16 * 1024 * 1024),
	})
	.strict();

export interface EnterpriseData1cRouteDeps {
	readonly runReadTx?: <T>(
		organizationId: string,
		fn: (tx: TenantDb) => Promise<T>,
	) => Promise<T>;
}

export async function registerEnterpriseData1cRoutes(
	app: FastifyInstance,
	deps: EnterpriseData1cRouteDeps = {},
): Promise<void> {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/enterprise-data/export",
		permission: "analytics.pnl",
		authOptions: ENTERPRISE_DATA_AUTH_OPTIONS,
		querySchema: exportQuerySchema,
		handler: async ({ organizationId, query, runReadTx, request, reply }) => {
			const readRunner = deps.runReadTx
				? <T>(fn: (tx: TenantDb) => Promise<T>) =>
						deps.runReadTx ? deps.runReadTx(organizationId, fn) : runReadTx(fn)
				: runReadTx;

			try {
				const result = await readRunner(async (tx) => {
					const tz = await clinicTimeZone(organizationId, tx);
					const todayIso = formatDateKeyInTimeZone(new Date(), tz);
					const startDateIso = query.startDateIso ?? todayIso;
					const endDateIso = query.endDateIso ?? startDateIso;
					return exportEnterpriseData1cInTx(tx, organizationId, {
						startDateIso,
						endDateIso,
						anonymizePatients: query.anonymizePatients,
						includeCashOrders: query.includeCashOrders,
						includeAcquiring: query.includeAcquiring,
						includeRetailSales: query.includeRetailSales,
						includePayroll: query.includePayroll,
						includeReceipts: query.includeReceipts,
					});
				});

				if (query.format === "xml") {
					return reply
						.status(200)
						.header("Content-Type", "application/xml; charset=utf-8")
						.header(
							"Content-Disposition",
							`attachment; filename="enterprise-data-1.15-${result.sha256.slice(0, 8)}.xml"`,
						)
						.send(result.xml);
				}

				return reply.status(200).send({
					formatVersion: result.formatVersion,
					sha256: result.sha256,
					summary: {
						documentsCount: result.summary.documentsCount,
						counterpartiesCount: result.summary.counterpartiesCount,
						postingsCount: result.summary.postingsCount,
						debitTotalKopecksString:
							result.summary.debitTotalKopecks.toString(10),
						debitTotalRubString: formatKopecksDecimalString(
							result.summary.debitTotalKopecks,
						),
						creditTotalKopecksString:
							result.summary.creditTotalKopecks.toString(10),
						creditTotalRubString: formatKopecksDecimalString(
							result.summary.creditTotalKopecks,
						),
						balanceDeltaKopecksString:
							result.summary.balanceDeltaKopecks.toString(10),
						countsByType: result.summary.countsByType,
					},
					xml: result.xml,
				});
			} catch (err: unknown) {
				if (err instanceof EnterpriseData1cError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.error(
					{ organizationId, err: safeLogError(err) },
					"Failed to export EnterpriseData 1.15 XML",
				);
				return reply.status(500).send({
					error: "ENTERPRISE_DATA_EXPORT_ERROR",
					message: publicApiErrorMessage(err, 500),
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/enterprise-data/export",
		permission: "analytics.pnl",
		authOptions: ENTERPRISE_DATA_AUTH_OPTIONS,
		bodySchema: exportBodySchema,
		handler: async ({ organizationId, body, runReadTx, request, reply }) => {
			const readRunner = deps.runReadTx
				? <T>(fn: (tx: TenantDb) => Promise<T>) =>
						deps.runReadTx ? deps.runReadTx(organizationId, fn) : runReadTx(fn)
				: runReadTx;

			try {
				const result = await readRunner((tx) =>
					exportEnterpriseData1cInTx(tx, organizationId, {
						startDateIso: body.startDateIso,
						endDateIso: body.endDateIso,
						anonymizePatients: body.anonymizePatients,
						includeCashOrders: body.includeCashOrders,
						includeAcquiring: body.includeAcquiring,
						includeRetailSales: body.includeRetailSales,
						includePayroll: body.includePayroll,
						includeReceipts: body.includeReceipts,
					}),
				);

				if (body.format === "xml") {
					return reply
						.status(200)
						.header("Content-Type", "application/xml; charset=utf-8")
						.send(result.xml);
				}

				return reply.status(200).send({
					formatVersion: result.formatVersion,
					sha256: result.sha256,
					summary: {
						documentsCount: result.summary.documentsCount,
						counterpartiesCount: result.summary.counterpartiesCount,
						postingsCount: result.summary.postingsCount,
						debitTotalKopecksString:
							result.summary.debitTotalKopecks.toString(10),
						debitTotalRubString: formatKopecksDecimalString(
							result.summary.debitTotalKopecks,
						),
						creditTotalKopecksString:
							result.summary.creditTotalKopecks.toString(10),
						creditTotalRubString: formatKopecksDecimalString(
							result.summary.creditTotalKopecks,
						),
						balanceDeltaKopecksString:
							result.summary.balanceDeltaKopecks.toString(10),
						countsByType: result.summary.countsByType,
					},
					xml: result.xml,
				});
			} catch (err: unknown) {
				if (err instanceof EnterpriseData1cError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.error(
					{ organizationId, err: safeLogError(err) },
					"Failed to export EnterpriseData 1.15 XML (POST)",
				);
				return reply.status(500).send({
					error: "ENTERPRISE_DATA_EXPORT_ERROR",
					message: publicApiErrorMessage(err, 500),
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/enterprise-data/validate",
		permission: "analytics.pnl",
		authOptions: ENTERPRISE_DATA_AUTH_OPTIONS,
		bodySchema: validateXmlBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			try {
				const parsed = parseAndValidateEnterpriseDataXml(body.xml);
				return reply.status(200).send({
					valid: parsed.valid,
					formatUri: parsed.formatUri,
					messageNo: parsed.messageNo,
					documentsCount: parsed.documentsCount,
					postingsCount: parsed.postingsCount,
					debitTotalKopecksString: parsed.debitTotalKopecks.toString(10),
					debitTotalRubString: formatKopecksDecimalString(
						parsed.debitTotalKopecks,
					),
					creditTotalKopecksString: parsed.creditTotalKopecks.toString(10),
					creditTotalRubString: formatKopecksDecimalString(
						parsed.creditTotalKopecks,
					),
					balanceDeltaKopecksString: parsed.balanceDeltaKopecks.toString(10),
				});
			} catch (err: unknown) {
				if (err instanceof EnterpriseData1cError) {
					if (err.code === "INVALID_XML_SYNTAX") {
						request.log.warn(
							{ organizationId, code: err.code, err: safeLogError(err) },
							"EnterpriseData XML syntax error",
						);
						return reply.status(err.statusCode).send({
							error: err.code,
							message: "Некорректный формат XML-файла.",
						});
					}
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, err: safeLogError(err) },
					"EnterpriseData XML validation error",
				);
				return reply.status(400).send({
					error: "INVALID_XML_SYNTAX",
					message: "Некорректный формат XML-файла.",
				});
			}
		},
	});
}
