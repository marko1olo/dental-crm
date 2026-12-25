/**
 * n3PixRoutes.ts — Fastify routes for N3.Health PixService operations.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { patients } from "../../../db/schema.js";
import { appendEgiszAuditLog } from "../../../services/egisz/EgiszAuditService.js";
import {
	buildPixAddPatientSoapXml,
	buildPixFindPatientsSoapXml,
	N3HealthVipnetGateway,
	type PixFindPatientsCriteria,
	type PixPatientPayload,
} from "@dental/shared";
import { resolveN3HealthConfig } from "./n3Config.js";
import { pixFindPatientsBodySchema, pixPatientBodySchema } from "./n3Schemas.js";

const N3_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

export function registerN3PixRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/pix/add-patient",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ ok: false, error: "AuthRequired" });
			}

			const parsed = pixPatientBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректные данные пациента.", issues: parsed.error.issues });
			}
			const { config } = await runReadTx((tx) => resolveN3HealthConfig(organizationId, tx));
			if (!config) return reply.status(400).send({ ok: false, error: "N3NotConfigured", message: "Шлюз N3.Health ViPNet не настроен." });

			const payload: PixPatientPayload = parsed.data;
			if (parsed.data.dryRun) {
				const xml = buildPixAddPatientSoapXml(config, payload);
				return reply.status(200).send({ ok: true, dryRun: true, soapAction: "http://tempuri.org/IPixService/AddPatient", previewSnippet: xml.slice(0, 500) });
			}

			const [patient] = await runReadTx(async (tx) =>
				tx
					.select({ id: patients.id, isTrainingSandbox: patients.isTrainingSandbox })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							sql`${patients.id}::text = ${parsed.data.idPatientMis}`,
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
			const result = await gateway.pixAddPatient(payload);

			await runWriteTx(async (tx) =>
				appendEgiszAuditLog(tx, {
					organizationId,
					eventType: "N3_PIX_PATIENT_ADDED",
					entityType: "patient",
					entityId: patient.id,
					patientId: patient.id,
					actorUserId: principal?.userId ?? null,
					payload: {
						idPatientMis: parsed.data.idPatientMis,
						success: result.success,
						idPatientGlobal: result.idPatientGlobal,
						httpStatusCode: result.httpStatusCode,
					},
				}),
			);

			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, idPatientGlobal: result.idPatientGlobal, faultString: result.faultString });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/pix/find-patients",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ ok: false, error: "AuthRequired" });
			}

			const parsed = pixFindPatientsBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректные критерии поиска пациента." });
			const { config } = await runReadTx((tx) => resolveN3HealthConfig(organizationId, tx));
			if (!config) return reply.status(400).send({ ok: false, error: "N3NotConfigured", message: "Шлюз N3.Health ViPNet не настроен." });

			const criteria: PixFindPatientsCriteria = parsed.data;
			if (parsed.data.dryRun) {
				const xml = buildPixFindPatientsSoapXml(config, criteria);
				return reply.status(200).send({ ok: true, dryRun: true, soapAction: "http://tempuri.org/IPixService/FindPatients", previewSnippet: xml.slice(0, 500) });
			}

			let matchedPatient: { id: string; isTrainingSandbox: boolean } | null = null;
			if (parsed.data.idPatientMis) {
				const [patient] = await runReadTx(async (tx) =>
					tx
						.select({ id: patients.id, isTrainingSandbox: patients.isTrainingSandbox })
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, organizationId),
								sql`${patients.id}::text = ${parsed.data.idPatientMis}`,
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
						message: "Учебный пациент песочницы не подлежит поиску в ЕГИСЗ.",
					});
				}
				matchedPatient = patient;
			}

			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.pixFindPatients(criteria);

			await runWriteTx(async (tx) =>
				appendEgiszAuditLog(tx, {
					organizationId,
					eventType: "N3_PIX_PATIENT_SEARCHED",
					entityType: matchedPatient ? "patient" : "pix_search",
					entityId: matchedPatient?.id ?? organizationId,
					patientId: matchedPatient?.id ?? null,
					actorUserId: principal?.userId ?? null,
					payload: {
						hasIdPatientMis: Boolean(parsed.data.idPatientMis),
						hasSnils: Boolean(parsed.data.snils),
						hasOmsNumber: Boolean(parsed.data.omsNumber),
						success: result.success,
						httpStatusCode: result.httpStatusCode,
					},
				}),
			);

			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, faultString: result.faultString });
		},
	});
}
