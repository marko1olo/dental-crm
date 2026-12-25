/**
 * n3EmkRoutes.ts — Fastify routes for N3.Health EMKService operations.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { FastifyInstance } from "fastify";
import { and, eq, or, sql } from "drizzle-orm";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { egiszOutbox, patients, visits } from "../../../db/schema.js";
import { appendEgiszAuditLog } from "../../../services/egisz/EgiszAuditService.js";
import { isTrainingSandboxRecordInTx } from "../../../services/finance/trainingSandboxIsolation.js";
import {
	buildEmkAddDocumentSoapXml,
	buildEmkCloseCaseSoapXml,
	buildEmkSendDocumentSoapXml,
	N3HealthVipnetGateway,
	type EmkAddDocumentPayload,
	type EmkCloseCasePayload,
	type EmkSendDocumentPayload,
} from "@dental/shared";
import { resolveN3HealthConfig } from "./n3Config.js";
import { buildEgiszDedupeKeyMatchSql, emkAddDocumentBodySchema, emkCloseCaseBodySchema, emkSendDocumentBodySchema } from "./n3Schemas.js";

const N3_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

export function registerN3EmkRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/emk/add-document",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ ok: false, error: "AuthRequired" });
			}

			const parsed = emkAddDocumentBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректные параметры документа.", issues: parsed.error.issues });
			}

			const { config } = await runReadTx((tx) => resolveN3HealthConfig(organizationId, tx));
			if (!config) {
				return reply.status(400).send({ ok: false, error: "N3NotConfigured", message: "Шлюз N3.Health ViPNet не настроен." });
			}

			const payload: EmkAddDocumentPayload = parsed.data;
			if (parsed.data.dryRun) {
				const xml = buildEmkAddDocumentSoapXml(config, payload);
				return reply.status(200).send({ ok: true, dryRun: true, soapAction: "http://tempuri.org/IEMKService/AddDocument", endpointUrl: config.emkServiceUrl, generatedSoapEnvelopeLength: xml.length, previewSnippet: xml.slice(0, 500) });
			}

			// IDOR / Tenant Guard: проверка принадлежности пациента текущей клинике при боевой регистрации
			const [patient] = await runReadTx(async (tx) =>
				tx
					.select({ id: patients.id, isTrainingSandbox: patients.isTrainingSandbox })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							sql`${patients.id}::text = ${parsed.data.patient.idPatientMis}`,
						),
					)
					.limit(1),
			);

			if (!patient) {
				return reply.status(404).send({
					ok: false,
					success: false,
					error: "PatientNotFound",
					message: "Пациент не найден или не принадлежит текущей организации.",
				});
			}
			if (patient.isTrainingSandbox) {
				return reply.status(403).send({
					ok: false,
					success: false,
					error: "TrainingSandboxBlocked",
					message: "Учебный пациент песочницы не подлежит регистрации в ЕГИСЗ.",
				});
			}

			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.emkAddDocument(payload);

			await runWriteTx(async (tx) =>
				appendEgiszAuditLog(tx, {
					organizationId,
					eventType: "N3_EMK_DOCUMENT_ADDED",
					entityType: "egisz_document",
					entityId: parsed.data.idDocumentMis,
					patientId: patient.id,
					actorUserId: principal?.userId ?? null,
					payload: {
						idDocumentMis: parsed.data.idDocumentMis,
						idCaseMis: parsed.data.idCaseMis,
						documentType: parsed.data.documentType,
						success: result.success,
						idDocumentGlobal: result.idDocumentGlobal,
						httpStatusCode: result.httpStatusCode,
					},
				}),
			);

			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, idDocumentGlobal: result.idDocumentGlobal, faultString: result.faultString, errorCode: result.errorCode });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/emk/send-document",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ ok: false, error: "AuthRequired" });
			}

			const parsed = emkSendDocumentBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректные параметры SendDocument." });

			const { config } = await runReadTx((tx) => resolveN3HealthConfig(organizationId, tx));
			if (!config) return reply.status(400).send({ ok: false, error: "N3NotConfigured", message: "Шлюз N3.Health ViPNet не настроен." });

			const payload: EmkSendDocumentPayload = { idDocumentMis: parsed.data.idDocumentMis, idCaseMis: parsed.data.idCaseMis, targetSystem: parsed.data.targetSystem };
			if (parsed.data.dryRun) {
				const xml = buildEmkSendDocumentSoapXml(config, payload);
				return reply.status(200).send({ ok: true, dryRun: true, soapAction: "http://tempuri.org/IEMKService/SendDocument", previewSnippet: xml.slice(0, 500) });
			}

			// IDOR / Outbox Guard: проверка владения документом через egiszOutbox при боевой отправке
			const docPreflight = await runReadTx(async (tx) => {
				const [existingDoc] = await tx
					.select({
						id: egiszOutbox.id,
						patientId: egiszOutbox.patientId,
						visitId: egiszOutbox.visitId,
					})
					.from(egiszOutbox)
					.where(
						and(
							eq(egiszOutbox.organizationId, organizationId),
							or(
								sql`${egiszOutbox.documentId}::text = ${parsed.data.idDocumentMis}`,
								sql`${egiszOutbox.id}::text = ${parsed.data.idDocumentMis}`,
								buildEgiszDedupeKeyMatchSql(parsed.data.idDocumentMis),
								eq(egiszOutbox.remdDocumentId, parsed.data.idDocumentMis),
							),
						),
					)
					.limit(1);
				if (!existingDoc) return { kind: "not_found" as const };
				const isSandbox = await isTrainingSandboxRecordInTx(tx, organizationId, {
					patientId: existingDoc.patientId,
					visitId: existingDoc.visitId,
				});
				if (isSandbox) return { kind: "sandbox" as const };
				return { kind: "ok" as const, doc: existingDoc };
			});

			if (docPreflight.kind === "not_found") {
				return reply.status(404).send({
					ok: false,
					success: false,
					error: "Document not found or access denied",
					message: "Документ не найден или не принадлежит текущей организации.",
				});
			}
			if (docPreflight.kind === "sandbox") {
				return reply.status(403).send({
					ok: false,
					success: false,
					error: "TrainingSandboxBlocked",
					message: "Учебный документ песочницы не подлежит отправке в ЕГИСЗ.",
				});
			}
			const existingDoc = docPreflight.doc;
			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.emkSendDocument(payload);

			// Единая Дверь: фиксация исходящей отправки документа в криптографическом аудит-логе
			await runWriteTx(async (tx) =>
				appendEgiszAuditLog(tx, {
					organizationId,
					eventType: "N3_EMK_DOCUMENT_SENT",
					entityType: "egisz_outbox",
					entityId: existingDoc.id,
					patientId: existingDoc.patientId,
					actorUserId: principal?.userId ?? null,
					payload: {
						idDocumentMis: parsed.data.idDocumentMis,
						idCaseMis: parsed.data.idCaseMis,
						targetSystem: parsed.data.targetSystem,
						success: result.success,
						idDocumentGlobal: result.idDocumentGlobal,
						httpStatusCode: result.httpStatusCode,
					},
				}),
			);

			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, idDocumentGlobal: result.idDocumentGlobal, faultString: result.faultString });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/emk/close-case",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ ok: false, error: "AuthRequired" });
			}

			const parsed = emkCloseCaseBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректные параметры закрытия случая." });
			const { config } = await runReadTx((tx) => resolveN3HealthConfig(organizationId, tx));
			if (!config) return reply.status(400).send({ ok: false, error: "N3NotConfigured", message: "Шлюз N3.Health ViPNet не настроен." });

			const payload: EmkCloseCasePayload = { idCaseMis: parsed.data.idCaseMis, closeDate: parsed.data.closeDate, resultCode: parsed.data.resultCode, outcomeCode: parsed.data.outcomeCode };
			if (parsed.data.dryRun) {
				const xml = buildEmkCloseCaseSoapXml(config, payload);
				return reply.status(200).send({ ok: true, dryRun: true, soapAction: "http://tempuri.org/IEMKService/CloseCase", previewSnippet: xml.slice(0, 500) });
			}

			// IDOR / Tenant Guard: проверка принадлежности idCaseMis (визита или случая из outbox) текущей организации
			const ownedCase = await runReadTx(async (tx) => {
				const [visitRow] = await tx
					.select({ id: visits.id, patientId: visits.patientId, isTrainingSandbox: visits.isTrainingSandbox })
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, organizationId),
							sql`${visits.id}::text = ${parsed.data.idCaseMis}`,
						),
					)
					.limit(1);
				if (visitRow) {
					const sandbox =
						visitRow.isTrainingSandbox ||
						(await isTrainingSandboxRecordInTx(tx, organizationId, {
							patientId: visitRow.patientId,
						}));
					return { entityId: visitRow.id, patientId: visitRow.patientId, isSandbox: sandbox };
				}

				const [outboxRow] = await tx
					.select({ id: egiszOutbox.id, patientId: egiszOutbox.patientId, visitId: egiszOutbox.visitId })
					.from(egiszOutbox)
					.where(
						and(
							eq(egiszOutbox.organizationId, organizationId),
							or(
								sql`${egiszOutbox.visitId}::text = ${parsed.data.idCaseMis}`,
								sql`${egiszOutbox.id}::text = ${parsed.data.idCaseMis}`,
							),
						),
					)
					.limit(1);
				if (outboxRow) {
					const sandbox = await isTrainingSandboxRecordInTx(tx, organizationId, {
						patientId: outboxRow.patientId,
						visitId: outboxRow.visitId,
					});
					return { entityId: outboxRow.id, patientId: outboxRow.patientId, isSandbox: sandbox };
				}
				return null;
			});

			if (!ownedCase) {
				return reply.status(404).send({
					ok: false,
					success: false,
					error: "CaseNotFound",
					message: "Случай лечения не найден или не принадлежит текущей организации.",
				});
			}
			if (ownedCase.isSandbox) {
				return reply.status(403).send({
					ok: false,
					success: false,
					error: "TrainingSandboxBlocked",
					message: "Учебный случай песочницы не подлежит закрытию в ЕГИСЗ.",
				});
			}

			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.emkCloseCase(payload);

			await runWriteTx(async (tx) =>
				appendEgiszAuditLog(tx, {
					organizationId,
					eventType: "N3_EMK_CASE_CLOSED",
					entityType: "visit",
					entityId: ownedCase.entityId,
					patientId: ownedCase.patientId,
					actorUserId: principal?.userId ?? null,
					payload: {
						idCaseMis: parsed.data.idCaseMis,
						closeDate: parsed.data.closeDate,
						success: result.success,
						httpStatusCode: result.httpStatusCode,
					},
				}),
			);

			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, faultString: result.faultString });
		},
	});
}
