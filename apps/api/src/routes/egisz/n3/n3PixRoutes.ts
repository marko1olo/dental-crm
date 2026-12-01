/**
 * n3PixRoutes.ts — Fastify routes for N3.Health PixService operations.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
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
	allowAdminSecretBypass: true,
} as const;

export function registerN3PixRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/pix/add-patient",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, runReadTx, request, reply }) => {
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

			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.pixAddPatient(payload);
			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, idPatientGlobal: result.idPatientGlobal, faultString: result.faultString });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/n3health/pix/find-patients",
		permission: "egisz.submit",
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ organizationId, runReadTx, request, reply }) => {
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

			const gateway = new N3HealthVipnetGateway(config);
			const result = await gateway.pixFindPatients(criteria);
			return reply.status(result.success ? 200 : 502).send({ ok: result.success, httpStatusCode: result.httpStatusCode, faultString: result.faultString });
		},
	});
}
