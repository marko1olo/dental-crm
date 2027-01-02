/**
 * manageDocumentsConsentsTool.ts — Domain multiplexer for document templates,
 * generated patient documents (contracts, acts, informed consents, tax certificates, memos),
 * issuing, and warranty passports. Complements `print_document` without duplicating print dispatch.
 */

import { createHash, randomUUID } from "node:crypto";
import type { DocumentKind } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { z } from "zod";
import {
	createGeneratedDocumentInDb,
	getDocumentById,
	voidGeneratedDocumentInDb,
} from "../../../db/documentQuery.js";
import { settleRefundedPaymentsForPatient } from "../../../documents/refundSettlement.js";
import { clinicalDocKinds } from "../../../routes/documents/query.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	documentTemplateCategories,
	documentTemplates,
	generatedDocuments,
	patients,
	warrantyCertificates,
} from "../../../db/schema.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import {
	buildConflictOutcome,
	buildForbiddenOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	effectiveUserRole,
	formatMoney,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const HARD_LOCK_ACTIONS = new Set([
	"issue_document",
	"void_document",
	"upsert_template",
	"create_warranty_passport",
]);

const READ_ACTIONS = new Set([
	"list_templates",
	"get_template",
	"list_patient_documents",
	"get_document",
	"list_warranties",
]);

const DOCUMENT_KIND_SCHEMA = z.enum([
	"paid_medical_services_contract",
	"completed_works_act",
	"tax_deduction_certificate",
	"tax_deduction_application",
	"informed_consent",
	"procedure_specific_consent_packet",
	"treatment_plan",
	"treatment_plan_acceptance",
	"personal_data_processing_consent",
	"minor_legal_representative_consent",
	"post_visit_recommendations",
	"parent_memo",
	"payment_invoice",
	"payment_receipt",
	"warranty_service_memo",
	"xray_cbct_referral",
	"lab_work_order",
	"visit_attendance_certificate",
	"payment_refund_correction_request",
	"dental_medical_card_043u",
]);

export const manageDocumentsConsentsSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("list_templates"),
		query: z.string().trim().max(120).optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("get_template"),
		templateId: z.string().uuid(),
	}).strict(),
	z.object({
		action: z.literal("list_patient_documents"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("get_document"),
		documentId: z.string().uuid(),
	}).strict(),
	z.object({
		action: z.literal("create_document"),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		kind: DOCUMENT_KIND_SCHEMA,
		title: z.string().trim().min(2).max(200).optional(),
		totalAmountKopecks: z.number().int().nonnegative().optional(),
		taxYear: z.number().int().min(2015).max(2099).optional(),
		taxPayerInn: z.string().trim().max(16).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("issue_document"),
		documentId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("void_document"),
		documentId: z.string().uuid(),
		reason: z.string().trim().min(2).max(400),
		correctionDocumentId: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_warranties"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(30).default(20),
	}).strict(),
	z.object({
		action: z.literal("create_warranty_passport"),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		warrantyMonths: z.number().int().min(1).max(120).default(12),
		serviceLifeMonths: z.number().int().min(1).max(240).default(60),
		items: z.array(z.object({
			title: z.string().trim().min(1).max(200),
			toothCode: z.string().trim().max(12).optional(),
			material: z.string().trim().max(120).optional(),
			shadeVita: z.string().trim().max(24).optional(),
		}).strict()).min(1).max(30),
		notes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("upsert_template"),
		templateId: z.string().uuid().optional(),
		name: z.string().trim().min(2).max(200),
		systemAlias: z.string().trim().min(2).max(80).optional(),
		type: z.enum(["common", "special"]).default("common"),
		contentHtml: z.string().min(1).max(60_000),
		categoryId: z.number().int().min(1).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageDocumentsConsentsInput = z.infer<typeof manageDocumentsConsentsSchema>;

export async function handleManageDocumentsConsents(
	args: ManageDocumentsConsentsInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);
	const permDenied = await checkToolPermissionWithOverrides(
		context,
		isRead ? "clinical.read" : "clinical.write",
	);
	if (permDenied) return permDenied;

	switch (args.action) {
		case "list_templates": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [
						or(
							eq(documentTemplates.organizationId, orgId),
							isNull(documentTemplates.organizationId),
						),
					];
					if (args.query) {
						conds.push(ilike(documentTemplates.name, `%${args.query}%`));
					}
					const rows = await tx
						.select({
							id: documentTemplates.id,
							name: documentTemplates.name,
							systemAlias: documentTemplates.systemAlias,
							type: documentTemplates.type,
						})
						.from(documentTemplates)
						.where(and(...conds))
						.orderBy(documentTemplates.name)
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						templates: rows,
						message: `Найдено шаблонов документов: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "get_template": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const [tpl] = await tx
						.select()
						.from(documentTemplates)
						.where(
							and(
								eq(documentTemplates.id, args.templateId),
								or(
									eq(documentTemplates.organizationId, orgId),
									isNull(documentTemplates.organizationId),
								),
							),
						)
						.limit(1);
					if (!tpl) return buildNotFoundOutcome("Шаблон документа не найден.");
					return {
						success: true,
						template: {
							id: tpl.id,
							name: tpl.name,
							systemAlias: tpl.systemAlias,
							type: tpl.type,
							contentHtmlPreview: tpl.contentHtml.slice(0, 1500),
						},
						message: `Загружен шаблон «${tpl.name}».`,
					};
				},
				{ readOnly: true },
			);
		}

		case "list_patient_documents": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для просмотра документов.");
			return withToolTenantDb(
				context,
				async (tx) => {
					const rows = await tx
						.select({
							id: generatedDocuments.id,
							kind: generatedDocuments.kind,
							status: generatedDocuments.status,
							title: generatedDocuments.title,
							totalAmountKopecks: generatedDocuments.totalAmountKopecks,
							taxYear: generatedDocuments.taxYear,
							issuedAt: generatedDocuments.issuedAt,
							createdAt: generatedDocuments.createdAt,
						})
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, orgId),
								eq(generatedDocuments.patientId, patientId),
							),
						)
						.orderBy(desc(generatedDocuments.createdAt))
						.limit(args.limit);
					return {
						success: true,
						patientId,
						count: rows.length,
						documents: rows.map((d) => ({
							id: d.id,
							kind: d.kind,
							status: d.status,
							title: d.title,
							totalAmountKopecks: d.totalAmountKopecks !== null ? d.totalAmountKopecks.toString() : null,
							totalAmountFormatted: d.totalAmountKopecks !== null ? formatMoney(d.totalAmountKopecks).formatted : null,
							taxYear: d.taxYear,
							issuedAt: d.issuedAt ? d.issuedAt.toISOString() : null,
							createdAt: d.createdAt.toISOString(),
							downloadUrl: `/api/documents/${d.id}/pdf`,
						})),
						message: `Найдено документов пациента: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "get_document": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const [doc] = await tx
						.select({
							id: generatedDocuments.id,
							patientId: generatedDocuments.patientId,
							visitId: generatedDocuments.visitId,
							kind: generatedDocuments.kind,
							status: generatedDocuments.status,
							title: generatedDocuments.title,
							totalAmountKopecks: generatedDocuments.totalAmountKopecks,
							taxYear: generatedDocuments.taxYear,
							issuedAt: generatedDocuments.issuedAt,
							createdAt: generatedDocuments.createdAt,
						})
						.from(generatedDocuments)
						.where(and(eq(generatedDocuments.id, args.documentId), eq(generatedDocuments.organizationId, orgId)))
						.limit(1);
					if (!doc) return buildNotFoundOutcome("Документ не найден в текущей клинике.");
					return {
						success: true,
						patientId: doc.patientId,
						document: {
							...doc,
							totalAmountKopecks: doc.totalAmountKopecks !== null ? doc.totalAmountKopecks.toString() : null,
							downloadUrl: `/api/documents/${doc.id}/pdf`,
						},
						message: `Документ «${doc.title}» (${doc.status}).`,
					};
				},
				{ readOnly: true },
			);
		}

		case "create_document": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для формирования документа.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание документа «${args.title ?? args.kind}»`,
			);
			if (guard) return guard;
			const kindValue = args.kind as DocumentKind;
			const created = await createGeneratedDocumentInDb(orgId, {
				patientId,
				visitId: args.visitId ?? null,
				kind: kindValue,
				...(args.title !== undefined ? { title: args.title } : {}),
				totalAmountKopecks: args.totalAmountKopecks ?? null,
				taxYear: args.taxYear ?? null,
				taxPayerInn: args.taxPayerInn ?? null,
				actorUserId: context.userId ?? null,
			});
			return {
				success: true,
				patientId,
				documentId: created.id,
				status: created.status,
				title: created.title,
				downloadUrl: `/api/documents/${created.id}/pdf`,
				message: `Документ «${created.title}» сформирован (черновик).`,
			};
		}

		case "issue_document": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"выпуск и фиксация документа для выдачи пациенту",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [updated] = await tx
					.update(generatedDocuments)
					.set({
						status: "issued",
						issuedAt: new Date(),
						issuedByUserId: context.userId ?? null,
					})
					.where(
						and(
							eq(generatedDocuments.id, args.documentId),
							eq(generatedDocuments.organizationId, orgId),
						),
					)
					.returning({
						id: generatedDocuments.id,
						patientId: generatedDocuments.patientId,
						title: generatedDocuments.title,
						status: generatedDocuments.status,
						issuedAt: generatedDocuments.issuedAt,
					});
				if (!updated) return buildNotFoundOutcome("Документ не найден в текущей клинике.");
				return {
					success: true,
					patientId: updated.patientId,
					documentId: updated.id,
					status: updated.status,
					issuedAt: updated.issuedAt?.toISOString() ?? null,
					downloadUrl: `/api/documents/${updated.id}/pdf`,
					message: `Документ «${updated.title}» выпущен и готов к выдаче.`,
				};
			});
		}

		case "list_warranties": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [eq(warrantyCertificates.organizationId, orgId)];
					if (args.patientId) conds.push(eq(warrantyCertificates.patientId, args.patientId));
					const rows = await tx
						.select()
						.from(warrantyCertificates)
						.where(and(...conds))
						.orderBy(desc(warrantyCertificates.issuedAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						warranties: rows.map((w) => ({
							id: w.id,
							patientId: w.patientId,
							certificateNumber: w.certificateNumber,
							status: w.status,
							warrantyMonths: w.warrantyMonths,
							serviceLifeMonths: w.serviceLifeMonths,
							expiresAt: w.expiresAt.toISOString(),
						})),
						message: `Найдено гарантийных талонов: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "create_warranty_passport": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для выдачи гарантийного талона.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"оформление гарантийного талона пациента",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const tz = resolveClinicTimeZone(
					context.clinicTimezone ??
						context.uiContext?.clinicTimezone ??
						(await clinicTimeZone(orgId, tx)),
				);
				const now = new Date();
				const expiresAt = addCalendarMonthsInClinicTz(now, args.warrantyMonths, tz);
				const certNumber = `WR-${now.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
				const sha = createHash("sha256")
					.update(JSON.stringify({ orgId, patientId, certNumber, items: args.items }))
					.digest("hex");
				const [created] = await tx
					.insert(warrantyCertificates)
					.values({
						organizationId: orgId,
						patientId,
						visitId: args.visitId ?? null,
						certificateNumber: certNumber,
						status: "active",
						baseWarrantyMonths: args.warrantyMonths,
						warrantyMonths: args.warrantyMonths,
						serviceLifeMonths: args.serviceLifeMonths,
						itemsJson: args.items,
						expiresAt,
						integritySha256: sha,
						notes: args.notes ?? null,
					})
					.returning();
				return {
					success: true,
					patientId,
					warranty: created,
					message: `Гарантийный талон №${certNumber} оформлен на ${args.warrantyMonths} мес.`,
				};
			});
		}

		case "void_document": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`аннулирование документа ${args.documentId} (${args.reason})`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const existing = await getDocumentById(orgId, args.documentId, tx);
				if (!existing) {
					return buildNotFoundOutcome("Документ не найден в текущей клинике.");
				}
				const staffRole = effectiveUserRole(context) ?? null;
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: null,
					canSignMedicalRecords: false,
				});
				if (clinicalDocKinds.has(existing.kind) && !evalAccess.hasClinicalAccess) {
					return buildForbiddenOutcome(
						"Аннулирование медицинских документов доступно только врачу или главному врачу.",
					);
				}
				if (existing.status === "voided") {
					return buildConflictOutcome("Документ уже аннулирован.");
				}
				if (existing.status !== "issued") {
					return buildConflictOutcome(
						"Аннулировать можно только выданный документ. Черновик достаточно изменить или удалить.",
					);
				}
				if (args.correctionDocumentId === args.documentId) {
					return buildConflictOutcome("Документ не может ссылаться на себя как на исправление.");
				}
				const normalizedReason = args.reason.trim();
				const reasonText =
					normalizedReason.length >= 12
						? normalizedReason
						: `Аннулирование: ${normalizedReason}`;
				const voidedAt = new Date().toISOString();
				const voidedDoc = await voidGeneratedDocumentInDb(orgId, args.documentId, {
					voidedByUserId: context.userId ?? context.doctorId ?? null,
					voidedAt,
					voidAttestation: {
						reasonCode: args.correctionDocumentId ? "medical_release_correction" : "issued_in_error",
						reasonText,
						voidedAt,
						staffFullName: "Сотрудник клиники",
						staffRole: staffRole ?? "doctor",
						correctionDocumentId: args.correctionDocumentId ?? null,
						replacementRequired: Boolean(args.correctionDocumentId),
						patientOrPayerNotified: false,
						archivePreserved: true,
						statusReviewed: true,
					},
					tx,
				});
				if (!voidedDoc) {
					return buildConflictOutcome("Статус документа нельзя изменить.");
				}
				if (voidedDoc.kind === "payment_refund_correction_request") {
					await settleRefundedPaymentsForPatient(orgId, voidedDoc.patientId, tx);
				}
				return {
					success: true,
					documentId: voidedDoc.id,
					status: voidedDoc.status,
					kind: voidedDoc.kind,
					reason: args.reason,
					message: `Документ «${voidedDoc.title}» аннулирован.`,
				};
			});
		}

		case "upsert_template": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`сохранение шаблона документа «${args.name}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				if (args.templateId) {
					const [updated] = await tx
						.update(documentTemplates)
						.set({
							name: args.name,
							...(args.systemAlias ? { systemAlias: args.systemAlias } : {}),
							type: args.type,
							contentHtml: args.contentHtml,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(documentTemplates.id, args.templateId),
								eq(documentTemplates.organizationId, orgId),
							),
						)
						.returning({
							id: documentTemplates.id,
							name: documentTemplates.name,
							systemAlias: documentTemplates.systemAlias,
							type: documentTemplates.type,
						});
					if (!updated) {
						return buildNotFoundOutcome("Пользовательский шаблон документа не найден в текущей клинике.");
					}
					return {
						success: true,
						operation: "updated",
						template: updated,
						message: `Шаблон документа «${updated.name}» обновлён.`,
					};
				}

				let resolvedCategoryId = args.categoryId;
				if (!resolvedCategoryId) {
					const [cat] = await tx
						.select({ id: documentTemplateCategories.id })
						.from(documentTemplateCategories)
						.limit(1);
					resolvedCategoryId = cat?.id ?? 1;
				}
				const alias =
					args.systemAlias ??
					`custom_${randomUUID().slice(0, 8)}`;
				const [created] = await tx
					.insert(documentTemplates)
					.values({
						organizationId: orgId,
						categoryId: resolvedCategoryId,
						name: args.name,
						systemAlias: alias,
						type: args.type,
						contentHtml: args.contentHtml,
					})
					.returning({
						id: documentTemplates.id,
						name: documentTemplates.name,
						systemAlias: documentTemplates.systemAlias,
						type: documentTemplates.type,
					});
				return {
					success: true,
					operation: "created",
					template: created,
					message: `Шаблон документа «${args.name}» создан.`,
				};
			});
		}
	}
}

export const manageDocumentsConsentsTool: DentalToolEntry<typeof manageDocumentsConsentsSchema> = {
	name: "manage_documents_and_consents",
	description:
		"Документы и согласия: шаблоны бланков, список выданных документов пациента, создание и выпуск договоров, актов, согласий, налоговых справок и гарантийных талонов.",
	titleRu: "Управление документами, согласиями и гарантиями",
	schema: manageDocumentsConsentsSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_documents_and_consents",
		"Работа с шаблонами, выданными документами пациента, согласиями, налоговыми справками и гарантийными талонами.",
		manageDocumentsConsentsSchema,
	),
	handler: handleManageDocumentsConsents,
};
