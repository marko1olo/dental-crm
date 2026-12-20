/**
 * export.ts — Защищенные эндпоинты экспорта данных картотеки и лидов (152-ФЗ / 323-ФЗ ст. 13).
 *
 * БЕЗОПАСНОСТЬ:
 * 1. Экспорт полной базы пациентов маркетологам КАТЕГОРИЧЕСКИ ЗАПРЕЩЕН (403 Forbidden).
 * 2. Экспорт базы пациентов для уполномоченного персонала очищается от всех клинических полей
 *    (диагнозы, МКБ-10, формулы зубов, анамнез, статус локалис).
 * 3. Экспорт лидов доступен маркетингу и регистратуре, но любые клинические термины в примечаниях (notes)
 *    аппаратно маскируются по 152-ФЗ.
 */

import crypto from "node:crypto";
import { Readable } from "node:stream";
import { rublesToKopecks } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../core/routeFactories.js";
import {
	buildAscTimestampIdKeysetCondition,
	type TimestampIdCursor,
} from "../db/keysetPagination.js";
import { getPatientsFromDb } from "../db/patientsQuery.js";
import { handleExportPricelist } from "./pricelist/handlersExportAndReprice.js";
import { crmLeads } from "../db/schema.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "../security/permissionsModules/index.js";
import {
	sanitizeClinicalString,
	stripDiagnosisPayload,
} from "../security/medicalSecrecyWarden.js";
import {
	authorizeAndConsumeBulkExport,
	buildExportPdfWatermarkText,
	finalizeExportApprovalStats,
	renderWatermarkedPatientsPdfExport,
} from "../services/sec6/index.js";

const EXPORT_BATCH_SIZE = 500;

const exportFormatQuerySchema = z
	.object({
		format: z.string().optional(),
	})
	.strict();

function escapeCsvField(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(value) : "";
	}
	const raw = String(value);
	// Neutralize CSV/Excel formula injection (=, +, @, leading tab/CR, or non-numeric leading -)
	const safe =
		/^[\t\r]*[=+@]/.test(raw) || /^[\t\r]*-(?!\d+(?:[.,]\d+)?$)/.test(raw)
			? `'${raw}`
			: raw;
	if (safe.includes(",") || safe.includes('"') || safe.includes("\n") || safe.includes("\r")) {
		return `"${safe.replace(/"/g, '""')}"`;
	}
	return safe;
}

export async function registerExportRoutes(app: FastifyInstance) {
	/**
	 * GET /api/export/patients
	 * Экспорт картотеки пациентов (потоковый CSV батчами по 500 строк).
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/export/patients",
		querySchema: exportFormatQuerySchema,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		permission: {
			customCheck: async (principal, _request, reply) => {
				if (principal.role === "marketer" || principal.role === "marketing") {
					reply.code(403).send({
						error: "PermissionDenied",
						permission: "patients.export",
						role: principal.role,
						message:
							"Экспорт базы пациентов маркетологам категорически запрещен (152-ФЗ / 323-ФЗ ст. 13).",
					});
					return false;
				}
				if (
					principal.authMode === "admin_secret" ||
					principal.authMode === "clinic_token"
				) {
					return true;
				}
				const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
				if (roleHasPermissionWithOverrides(principal.role, "patients.read", overrides)) {
					return true;
				}
				reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.read",
					role: principal.role,
					message: permissionRefusalMessage(principal.role, "patients.read"),
				});
				return false;
			},
		},
		handler: async ({ principal, organizationId, query, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized", message: "Контекст клиники не определён." });
			}
			const orgId = organizationId;
			try {
				const format = (query?.format || "json").toLowerCase();
				const exportScope =
					format === "pdf"
						? "patients_pdf"
						: format === "xlsx"
							? "patients_xlsx"
							: "patients_csv";

				if (principal) {
					const armor = await authorizeAndConsumeBulkExport({
						organizationId: orgId,
						principal,
						exportScope,
						approvalHeaderValue: request.headers["x-dlp-export-approval"],
						ipAddress: request.ip ?? null,
						userAgent:
							typeof request.headers["user-agent"] === "string"
								? request.headers["user-agent"]
								: null,
						runReadTx,
						runWriteTx,
					});
					if (!armor.allowed) {
						return reply.code(armor.statusCode).send({
							error: armor.error,
							message: armor.message,
						});
					}

					if (format === "pdf") {
						// S17-P2-2: PDF-путь тоже батчится keyset-курсором по 500 строк.
						// В памяти только строки отклика для рендера, не вся картотека.
						const pdfRows: {
							id: string;
							fullName: string;
							phone: string | null;
							birthDate: string | null;
							status: string;
							balanceRub: number;
						}[] = [];
						let pdfCursor: { createdAt: string; id: string } | undefined;
						while (true) {
							const batch = await runReadTx((tx) =>
								getPatientsFromDb(
									orgId,
									{
										limit: EXPORT_BATCH_SIZE,
										cursor: pdfCursor,
									},
									tx,
								),
							);
							if (batch.length === 0) break;
							for (const p of stripDiagnosisPayload(batch, { strict: true })) {
								pdfRows.push({
									id: p.id,
									fullName: p.fullName,
									phone: p.phone,
									birthDate: p.birthDate,
									status: p.status,
									balanceRub: p.balanceRub ?? 0,
								});
							}
							if (batch.length < EXPORT_BATCH_SIZE) break;
							const lastPatient = batch[batch.length - 1];
							if (!lastPatient) break;
							pdfCursor = {
								createdAt: lastPatient.createdAt,
								id: lastPatient.id,
							};
						}
						const watermarkText = buildExportPdfWatermarkText({
							actorFullName: armor.actorFullName,
							timezone: armor.timezone,
							ipAddress: request.ip ?? null,
						});
						const rendered = await renderWatermarkedPatientsPdfExport({
							watermarkText,
							watermarkEnabled: armor.watermarkPdfExports,
							rows: pdfRows,
							skipHeadlessBrowser: true,
						});
						if (armor.approvalId) {
							await finalizeExportApprovalStats({
								organizationId: orgId,
								approvalId: armor.approvalId,
								rowsExported: pdfRows.length,
								exportSha256: rendered.sha256,
								actorUserId: principal.userId,
								runWriteTx,
							});
						}
						reply.header("Content-Type", "application/pdf");
						reply.header(
							"Content-Disposition",
							`attachment; filename="patients-export-${orgId}.pdf"`,
						);
						reply.header("X-Dlp-Export-Sha256", rendered.sha256);
						return reply.code(200).send(rendered.pdf);
					}

					const approvalId = armor.approvalId;
					const actorUserId = principal.userId;

					if (format === "csv") {
						reply.header("Content-Type", "text/csv; charset=utf-8");
						reply.header(
							"Content-Disposition",
							`attachment; filename="patients-export-${orgId}.csv"`,
						);

						const csvStream = Readable.from(
							(async function* () {
								const headerLine = "\uFEFFid,fullName,phone,birthDate,status,notes,balanceRub\n";
								const hash = crypto.createHash("sha256").update(headerLine);
								let rowsExported = 0;
								yield headerLine;
								let cursor: { createdAt: string; id: string } | undefined;
								let isFirstRow = true;

								while (true) {
									const batch = await runReadTx((tx) =>
										getPatientsFromDb(
											orgId,
											{
												limit: EXPORT_BATCH_SIZE,
												cursor,
											},
											tx,
										),
									);
									if (batch.length === 0) break;

									const sanitizedPatients = stripDiagnosisPayload(batch, {
										strict: true,
									});
									const lines: string[] = [];
									for (const p of sanitizedPatients) {
										const notesSanitized = p.notes
											? sanitizeClinicalString(p.notes, { strict: true })
											: "";
										const line = [
											escapeCsvField(p.id),
											escapeCsvField(p.fullName),
											escapeCsvField(p.phone),
											escapeCsvField(p.birthDate),
											escapeCsvField(p.status),
											escapeCsvField(notesSanitized),
											escapeCsvField(p.balanceRub ?? 0),
										].join(",");
										lines.push(isFirstRow ? line : `\n${line}`);
										isFirstRow = false;
										rowsExported += 1;
									}
									if (lines.length > 0) {
										const chunk = lines.join("");
										hash.update(chunk);
										yield chunk;
									}

									if (batch.length < EXPORT_BATCH_SIZE) break;
									const lastPatient = batch[batch.length - 1];
									if (!lastPatient) break;
									cursor = {
										createdAt: lastPatient.createdAt,
										id: lastPatient.id,
									};
								}

								if (approvalId) {
									await finalizeExportApprovalStats({
										organizationId: orgId,
										approvalId,
										rowsExported,
										exportSha256: hash.digest("hex"),
										actorUserId,
										runWriteTx,
									});
								}
							})(),
						);

						return reply.send(csvStream);
					}

					// S17-P2-2: JSON-путь батчится keyset-курсором по 500 строк — как CSV-путь
					// этого же маршрута. Полный SELECT картотеки в RAM на больших клиниках
					// давал кандидат на OOM (Zero-Buffer & Streaming Law, мандат 8t).
					// В памяти держим только «худые» строки отклика, не сырые ряды БД.
					const data: {
						id: string;
						fullName: string;
						phone: string | null;
						birthDate: string | null;
						status: string;
						notes: string | null;
						balanceRub: number;
						balanceKopecks: number;
					}[] = [];
					const jsonHash = crypto.createHash("sha256");
					let rowsExported = 0;
					let cursor: { createdAt: string; id: string } | undefined;

					while (true) {
						const batch = await runReadTx((tx) =>
							getPatientsFromDb(
								orgId,
								{
									limit: EXPORT_BATCH_SIZE,
									cursor,
								},
								tx,
							),
						);
						if (batch.length === 0) break;

						const sanitizedPatients = stripDiagnosisPayload(batch, { strict: true });
						for (const p of sanitizedPatients) {
							data.push({
								id: p.id,
								fullName: p.fullName,
								phone: p.phone,
								birthDate: p.birthDate,
								status: p.status,
								notes: p.notes ? sanitizeClinicalString(p.notes, { strict: true }) : null,
								balanceRub: p.balanceRub ?? 0,
								balanceKopecks: rublesToKopecks(p.balanceRub ?? 0),
							});
							rowsExported += 1;
						}
						jsonHash.update(JSON.stringify(sanitizedPatients));

						if (batch.length < EXPORT_BATCH_SIZE) break;
						const lastPatient = batch[batch.length - 1];
						if (!lastPatient) break;
						cursor = {
							createdAt: lastPatient.createdAt,
							id: lastPatient.id,
						};
					}

					if (approvalId) {
						await finalizeExportApprovalStats({
							organizationId: orgId,
							approvalId,
							rowsExported,
							exportSha256: jsonHash.digest("hex"),
							actorUserId,
							runWriteTx,
						});
					}

					return reply.code(200).send({
						success: true,
						data,
					});
				}

				return reply.code(401).send({
					error: "Unauthorized",
					message: "Контекст авторизации не определён.",
				});
			} catch (err) {
				request.log.error({ err }, "[Export] Error exporting patients");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось сформировать экспорт пациентов",
				});
			}
		},
	});

	/**
	 * GET /api/export/leads
	 * Экспорт CRM-лидов (потоковый CSV батчами по 500 строк).
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/export/leads",
		querySchema: exportFormatQuerySchema,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		permission: {
			customCheck: async (principal, _request, reply) => {
				if (
					principal.role === "marketer" ||
					principal.role === "marketing" ||
					principal.authMode === "admin_secret" ||
					principal.authMode === "clinic_token"
				) {
					return true;
				}
				const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
				if (
					roleHasPermissionWithOverrides(principal.role, "communications.read", overrides) ||
					roleHasPermissionWithOverrides(principal.role, "patients.read", overrides)
				) {
					return true;
				}
				reply.code(403).send({
					error: "PermissionDenied",
					permission: "communications.read",
					role: principal.role,
					message: permissionRefusalMessage(principal.role, "communications.read"),
				});
				return false;
			},
		},
		handler: async ({ organizationId, query, runReadTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized", message: "Контекст клиники не определён." });
			}
			const orgId = organizationId;
			try {
				const format = (query?.format || "json").toLowerCase();

				if (format === "csv") {
					reply.header("Content-Type", "text/csv; charset=utf-8");
					reply.header(
						"Content-Disposition",
						`attachment; filename="leads-export-${orgId}.csv"`,
					);

					const csvStream = Readable.from(
						(async function* () {
							yield "\uFEFFid,name,phone,source,status,notes,expectedRevenue\n";
							let cursor: TimestampIdCursor | undefined;
							let isFirstRow = true;

							while (true) {
								const cursorCondition = buildAscTimestampIdKeysetCondition(
									crmLeads.createdAt,
									crmLeads.id,
									cursor,
								);
								const batch = await runReadTx((tx) =>
									tx
										.select()
										.from(crmLeads)
										.where(
											cursorCondition
												? and(eq(crmLeads.organizationId, orgId), cursorCondition)
												: eq(crmLeads.organizationId, orgId),
										)
										.orderBy(asc(crmLeads.createdAt), asc(crmLeads.id))
										.limit(EXPORT_BATCH_SIZE),
								);
								if (batch.length === 0) break;

								const lines: string[] = [];
								for (const lead of batch) {
									const notesClean = lead.notes
										? sanitizeClinicalString(lead.notes, { strict: true })
										: "";
									const line = [
										escapeCsvField(lead.id),
										escapeCsvField(lead.name),
										escapeCsvField(lead.phone),
										escapeCsvField(lead.source),
										escapeCsvField(lead.status),
										escapeCsvField(notesClean),
										escapeCsvField(lead.expectedRevenue),
									].join(",");
									lines.push(isFirstRow ? line : `\n${line}`);
									isFirstRow = false;
								}
								if (lines.length > 0) {
									yield lines.join("");
								}

								if (batch.length < EXPORT_BATCH_SIZE) break;
								const lastLead = batch[batch.length - 1];
								if (!lastLead) break;
								cursor = {
									ts: lastLead.createdAt,
									id: lastLead.id,
								};
							}
						})(),
					);

					return reply.send(csvStream);
				}

				const leads = await runReadTx((tx) =>
					tx
						.select()
						.from(crmLeads)
						.where(eq(crmLeads.organizationId, orgId)),
				);

				return reply.code(200).send({
					success: true,
					data: leads.map((lead) => ({
						id: lead.id,
						name: lead.name,
						phone: lead.phone,
						source: lead.source,
						status: lead.status,
						notes: lead.notes ? sanitizeClinicalString(lead.notes, { strict: true }) : null,
						expectedRevenue: lead.expectedRevenue,
						createdAt: lead.createdAt,
					})),
				});
			} catch (err) {
				request.log.error({ err }, "[Export] Error exporting leads");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось сформировать экспорт лидов",
				});
			}
		},
	});

	/**
	 * GET /api/export/pricelist
	 * Канонический экспорт прейскуранта услуг клиники.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/export/pricelist",
		permission: { anyOf: ["clinical.read", "settings.read", "finance.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId, request, reply }) => {
			return handleExportPricelist(request, reply, organizationId);
		},
	});
}
