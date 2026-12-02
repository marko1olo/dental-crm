/**
 * n3HealthRoutes.ts — N3.Health ViPNet EGISZ Fastify Routes.
 * Mandate 8b compliant (<= 120 lines). Decomposed into ./n3/
 */

import type { FastifyInstance } from "fastify";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import * as schema from "../../db/schema.js";
import { n3HealthVipnetConfigSchema } from "@dental/shared";
import { maskSecretToken, n3ConfigUpdateBodySchema, resolveN3HealthConfig } from "./n3/n3Config.js";
import { registerN3EmkRoutes } from "./n3/n3EmkRoutes.js";
import { registerN3PixRoutes } from "./n3/n3PixRoutes.js";
import { registerN3EventLogAndNsiRoutes } from "./n3/n3EventLogAndNsiRoutes.js";

export { n3ConfigUpdateBodySchema, resolveN3HealthConfig } from "./n3/n3Config.js";

const N3_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export const n3ConfigHeadersSchema = z
	.object({
		"idempotency-key": z.string().uuid().optional(),
		organizationid: z.string().uuid().optional(),
	})
	.passthrough();

function toPlainRecord(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export async function registerN3HealthRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/egisz/n3health/status",
		permission: { anyOf: ["egisz.submit", "settings.read"] },
		authOptions: N3_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) => {
			const { config, source } = await resolveN3HealthConfig(organizationId, tx);
			if (!config) {
				return reply.status(200).send({
					ok: true, configured: false, source, isVipnetChannelActive: false, clinicOid: null,
					idLpu: null, authGuidMasked: null, eventLogTokenMasked: null,
					emkServiceUrl: "http://b2b.n3health.ru/emk/EMKService.svc", pixServiceUrl: "http://b2b.n3health.ru/emk/PixService.svc",
					nsiFhirUrl: "http://b2b.n3health.ru/nsi/fhir/term/", eventLogApiUrl: "https://api.n3health.ru/eventlog/",
					message: "Интеграция N3.Health ViPNet не настроена. Укажите GUID и idLPU в настройках или .env.",
				});
			}

			return reply.status(200).send({
				ok: true, configured: true, source, isVipnetChannelActive: config.isVipnetChannelActive,
				clinicOid: config.clinicOid, idLpu: config.idLpu, authGuidMasked: maskSecretToken(config.authGuid),
				eventLogTokenMasked: maskSecretToken(config.eventLogToken), emkServiceUrl: config.emkServiceUrl,
				pixServiceUrl: config.pixServiceUrl, nsiFhirUrl: config.nsiFhirUrl, eventLogApiUrl: config.eventLogApiUrl, timeoutMs: config.timeoutMs,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/egisz/n3health/config",
		permission: "settings.write",
		authOptions: N3_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, request, reply }) => {
			const headerValidation = n3ConfigHeadersSchema.safeParse(request.headers);
			if (!headerValidation.success) {
				reply.status(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректный формат заголовков (idempotency-key / organizationid).",
					issues: headerValidation.error.issues,
				});
				return;
			}

			const parsed = n3ConfigUpdateBodySchema.safeParse(request.body);
			if (!parsed.success) {
				reply.status(400).send({ ok: false, error: "ValidationError", message: "Некорректный формат параметров конфигурации N3.Health.", issues: parsed.error.issues });
				return;
			}

			const orgRows = await tx
				.select({ flags: schema.organizations.workspaceFeatureFlags })
				.from(schema.organizations)
				.where(eq(schema.organizations.id, organizationId))
				.orderBy(asc(schema.organizations.id))
				.limit(1)
				.for("update");
			const existingFlags = toPlainRecord(orgRows[0]?.flags);
			const existingN3 = toPlainRecord(existingFlags.n3HealthVipnetConfig);
			const mergedN3Config = { ...existingN3, ...parsed.data };
			const validation = n3HealthVipnetConfigSchema.safeParse(mergedN3Config);
			if (!validation.success) {
				reply.status(400).send({ ok: false, error: "InvalidConfig", message: "Неполная конфигурация: требуются authGuid, idLpu, clinicOid и eventLogToken.", issues: validation.error.issues });
				return;
			}

			const updatedFlags = { ...existingFlags, n3HealthVipnetConfig: validation.data };
			await tx
				.update(schema.organizations)
				.set({ workspaceFeatureFlags: updatedFlags, updatedAt: new Date() })
				.where(eq(schema.organizations.id, organizationId));

			reply.status(200);
			return { ok: true, configured: true, message: "Параметры интеграции N3.Health ViPNet успешно сохранены.", clinicOid: validation.data.clinicOid, idLpu: validation.data.idLpu };
		},
	});

	registerN3EmkRoutes(app);
	registerN3PixRoutes(app);
	registerN3EventLogAndNsiRoutes(app);
}
