import { and, eq, gt, ilike } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineWebhookRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { communicationTasks, organizations, patients } from "../../db/schema.js";
import { verifyWebhookSecret } from "../../security/webhookAuth.js";

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const flexbeLeadDataSchema = z
	.object({
		name: z.string().optional(),
		phone: z.union([z.string(), z.number()]).optional(),
		timestamp: z.union([z.string(), z.number()]).optional(),
		time: z.union([z.string(), z.number()]).optional(),
		id: z.union([z.string(), z.number()]).optional(),
		submission_id: z.union([z.string(), z.number()]).optional(),
		lead_id: z.union([z.string(), z.number()]).optional(),
		req_id: z.union([z.string(), z.number()]).optional(),
	})
	.passthrough();

const flexbePayloadSchema = z
	.object({
		event: z.string().optional(),
		site: z
			.object({
				id: z.coerce.string().optional(),
				name: z.string().optional(),
			})
			.passthrough()
			.optional(),
		data: flexbeLeadDataSchema.optional(),
		name: z.string().optional(),
		phone: z.union([z.string(), z.number()]).optional(),
		timestamp: z.union([z.string(), z.number()]).optional(),
		time: z.union([z.string(), z.number()]).optional(),
		id: z.union([z.string(), z.number()]).optional(),
		submission_id: z.union([z.string(), z.number()]).optional(),
		lead_id: z.union([z.string(), z.number()]).optional(),
		req_id: z.union([z.string(), z.number()]).optional(),
	})
	.passthrough();

export async function registerFlexbeRoutes(app: FastifyInstance) {
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/integrations/flexbe/webhook",
		handler: async ({ request: req, reply }) => {
			const querySchema = z
				.object({
					organizationId: z.string().uuid(),
				})
				.strict();

			const queryResult = querySchema.safeParse(req.query ?? {});
			if (!queryResult.success) {
				return reply.status(400).send({
					error:
						"Missing organizationId in query params. Use ?organizationId=...",
				});
			}
			const organizationId = queryResult.data.organizationId;

			const boundFlexbeOrgId = process.env.FLEXBE_WEBHOOK_ORGANIZATION_ID?.trim();
			if (boundFlexbeOrgId && boundFlexbeOrgId !== organizationId) {
				return reply.status(403).send({
					error: "CrossTenantRejected",
					message: "Вебхук Flexbe привязан к другой организации.",
				});
			}

			const orgSecretKey = `FLEXBE_WEBHOOK_SECRET_${organizationId.replace(/-/g, "_").toUpperCase()}`;
			const hasPerOrgSecret = Boolean(process.env[orgSecretKey]?.trim());
			if (
				!verifyWebhookSecret(req, reply, {
					channel: "flexbe",
					secretEnvNames: hasPerOrgSecret
						? [orgSecretKey]
						: ["FLEXBE_WEBHOOK_SECRET", "DENTE_WEBHOOK_SECRET"],
				})
			) {
				return reply;
			}

			const orgExists = await withTenantReadCtx(organizationId, async (tx) => {
				const [row] = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				return Boolean(row);
			});
			if (!orgExists) {
				return reply.status(404).send({
					error: "OrganizationNotFound",
					message: "Организация с указанным organizationId не найдена.",
				});
			}

			const payload = flexbePayloadSchema.safeParse(req.body);
			if (!payload.success) {
				return reply.status(400).send({ error: "Invalid payload format" });
			}

			const validatedBody = payload.data;
			const data = validatedBody.data ?? validatedBody;
			const name =
				typeof data.name === "string" && data.name.trim().length > 0
					? data.name.trim()
					: "Лид с лендинга";
			const phone =
				typeof data.phone === "string"
					? data.phone.trim()
					: data.phone != null
						? String(data.phone)
						: null;

			const rawTs = data.timestamp ?? data.time ?? validatedBody.timestamp;
			if (rawTs != null) {
				let numTs = Number.NaN;
				if (typeof rawTs === "number") {
					numTs = rawTs;
				} else {
					const trimmedTs = String(rawTs).trim();
					if (/^\d+$/.test(trimmedTs)) {
						numTs = Number.parseInt(trimmedTs, 10);
					}
				}
				if (!Number.isFinite(numTs) || numTs <= 0) {
					return reply
						.status(400)
						.send({ error: "InvalidTimestamp", message: "Некорректная метка времени вебхука Flexbe." });
				}
				const msgTsSec = numTs > 1e11 ? Math.floor(numTs / 1000) : numTs;
				const nowSec = Math.floor(Date.now() / 1000);
				if (Math.abs(nowSec - msgTsSec) > 300) {
					return reply
						.status(400)
						.send({ error: "Timestamp drift window exceeded (>300s)" });
				}
			}

			const subIdRaw =
				data.id ??
				data.submission_id ??
				data.lead_id ??
				data.req_id ??
				validatedBody.id;
			const subId =
				subIdRaw != null && String(subIdRaw).trim().length > 0
					? String(subIdRaw).trim()
					: null;

			return await withTenantWriteCtx(organizationId, async (tx) => {
				if (subId) {
					const existingTask = await tx
						.select({ id: communicationTasks.id })
						.from(communicationTasks)
						.where(
							and(
								eq(communicationTasks.organizationId, organizationId),
								ilike(communicationTasks.body, `%submission_id: ${escapeLikePattern(subId)}%`),
							),
						)
						.limit(1);

					if (existingTask.length > 0) {
						req.log.info(
							{ subId, organizationId },
							"Flexbe lead submission already ingested (replay skipped)",
						);
						return reply.status(200).send({ success: true, duplicate: true });
					}
				}

				const fiveMinAgo = new Date(Date.now() - 300 * 1000);
				if (phone) {
					const existingRecent = await tx
						.select({ id: communicationTasks.id })
						.from(communicationTasks)
						.where(
							and(
								eq(communicationTasks.organizationId, organizationId),
								eq(communicationTasks.title, "Лендинг Flexbe: Новая заявка"),
								ilike(communicationTasks.body, `%Телефон: ${escapeLikePattern(phone)}%`),
								gt(communicationTasks.createdAt, fiveMinAgo),
							),
						)
						.limit(1);

					if (existingRecent.length > 0) {
						req.log.info(
							{ phone, organizationId },
							"Flexbe recent lead submission already ingested (replay skipped)",
						);
						return reply.status(200).send({ success: true, duplicate: true });
					}
				}

				let patientId: string | null = null;

				if (phone) {
					const existing = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, organizationId),
								eq(patients.phone, phone),
							),
						)
						.limit(1);
					if (existing.length > 0) {
						patientId = existing[0]?.id ?? null;
					}
				}

				if (!patientId) {
					const inserted = await tx
						.insert(patients)
						.values({
							organizationId,
							fullName: name,
							phone: phone,
						})
						.returning({ id: patients.id });
					patientId = inserted[0]?.id ?? null;
				}
				if (!patientId) {
					return reply.status(500).send({
						error: "PatientCreationFailed",
						message: "Не удалось создать карточку пациента для заявки Flexbe.",
					});
				}

				const bodyText = `Имя: ${name}\nТелефон: ${phone || "не указан"}\nИсточник: Flexbe${subId ? `\n[submission_id: ${subId}]` : ""}`;

				await tx.insert(communicationTasks).values({
					organizationId,
					patientId,
					assignedRole: "admin",
					channel: "phone",
					intent: "general",
					status: "needs_call",
					title: "Лендинг Flexbe: Новая заявка",
					body: bodyText,
					dueAt: new Date(),
				});

				return reply.status(200).send({ success: true });
			});
		},
	});
}
