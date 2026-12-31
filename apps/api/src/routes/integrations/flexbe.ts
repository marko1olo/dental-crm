import { formatDateKeyInTimeZone, wallClockToUtcInTimeZone } from "@dental/shared";
import { and, eq, gt, ilike } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineWebhookRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinics, communicationTasks, organizations, patients } from "../../db/schema.js";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import {
	createWebhookRawBodyPreParsingHook,
	verifyWebhookSecret,
} from "../../security/webhookAuth.js";

const FLEXBE_DEFAULT_TIMEZONE = "Europe/Moscow";

const flexbeClientSchema = z
	.object({
		name: z.string().optional(),
		phone: z.union([z.string(), z.number()]).optional(),
		email: z.string().optional(),
	})
	.passthrough();

const flexbeLeadDataSchema = z
	.object({
		client: flexbeClientSchema.optional(),
		name: z.string().optional(),
		phone: z.union([z.string(), z.number()]).optional(),
		email: z.string().optional(),
		timestamp: z.union([z.string(), z.number()]).optional(),
		time: z.union([z.string(), z.number()]).optional(),
		id: z.union([z.string(), z.number()]).optional(),
		submission_id: z.union([z.string(), z.number()]).optional(),
		lead_id: z.union([z.string(), z.number()]).optional(),
		req_id: z.union([z.string(), z.number()]).optional(),
	})
	.passthrough();

/**
 * Parses Flexbe webhook timestamps without naive UTC shift:
 * - Unix epoch seconds or milliseconds (number or digits-only string)
 * - Wall-clock `"YYYY-MM-DD HH:MM:SS"` interpreted in clinicTimezone (default MSK / Europe/Moscow per Flexbe)
 * - ISO-8601 strings with explicit timezone offset (`Z` or `±HH:MM`)
 */
export function parseFlexbeTimestampMs(
	rawTs: string | number,
	timeZone: string,
): number | null {
	if (typeof rawTs === "number") {
		if (!Number.isFinite(rawTs) || rawTs <= 0) return null;
		return rawTs > 1e11 ? rawTs : rawTs * 1000;
	}
	const trimmed = rawTs.trim();
	if (!trimmed) return null;
	if (/^\d+$/.test(trimmed)) {
		const num = Number.parseInt(trimmed, 10);
		if (!Number.isFinite(num) || num <= 0) return null;
		return num > 1e11 ? num : num * 1000;
	}
	const wallMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
	if (wallMatch) {
		const [, yyyy = "", mm = "", dd = "", hh = "", mi = "", ss = ""] = wallMatch;
		const month = Number.parseInt(mm, 10);
		const day = Number.parseInt(dd, 10);
		const hour = Number.parseInt(hh, 10);
		const minute = Number.parseInt(mi, 10);
		const second = Number.parseInt(ss, 10);
		if (
			month < 1 ||
			month > 12 ||
			day < 1 ||
			day > 31 ||
			hour > 23 ||
			minute > 59 ||
			second > 59
		) {
			return null;
		}
		const dateIso = `${yyyy}-${mm}-${dd}`;
		const baseUtc = wallClockToUtcInTimeZone(dateIso, hour, minute, timeZone);
		if (!baseUtc) return null;
		const resolvedMs = baseUtc.getTime() + second * 1000;
		// Guard against silent calendar rollover (e.g. 2026-02-31 -> March)
		if (formatDateKeyInTimeZone(new Date(resolvedMs), timeZone) !== dateIso) {
			return null;
		}
		return resolvedMs;
	}
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
		const parsedMs = Date.parse(trimmed);
		return Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : null;
	}
	return null;
}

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
	await app.register(async (webhookScope) => {
		webhookScope.addHook("preParsing", createWebhookRawBodyPreParsingHook());
		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/integrations/flexbe/webhook",
			bodyLimit: 1024 * 1024,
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

			const tenantInfo = await withTenantReadCtx(organizationId, async (tx) => {
				const [row] = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				if (!row) return null;
				const [clinicRow] = await tx
					.select({ timezone: clinics.timezone })
					.from(clinics)
					.where(eq(clinics.organizationId, organizationId))
					.limit(1);
				return {
					timezone: clinicRow?.timezone?.trim() || FLEXBE_DEFAULT_TIMEZONE,
				};
			});
			if (!tenantInfo) {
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
			const client = validatedBody.data?.client;
			const rawName = client?.name ?? data.name ?? validatedBody.name;
			const name =
				typeof rawName === "string" && rawName.trim().length > 0
					? rawName.trim()
					: "Лид с лендинга";
			const rawPhone = client?.phone ?? data.phone ?? validatedBody.phone;
			const phone =
				typeof rawPhone === "string"
					? rawPhone.trim() || null
					: rawPhone != null
						? String(rawPhone).trim() || null
						: null;
			const rawEmail = client?.email ?? validatedBody.data?.email;
			const email =
				typeof rawEmail === "string" && rawEmail.trim().length > 0
					? rawEmail.trim()
					: null;

			const rawTs = data.timestamp ?? data.time ?? validatedBody.timestamp ?? validatedBody.time;
			if (rawTs != null) {
				const msgTsMs = parseFlexbeTimestampMs(rawTs, tenantInfo.timezone);
				if (msgTsMs === null) {
					return reply
						.status(400)
						.send({
							error: "InvalidTimestamp",
							message: "Некорректная метка времени вебхука Flexbe.",
						});
				}
				if (Math.abs(Date.now() - msgTsMs) > 300_000) {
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
							...(email ? { email } : {}),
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

				const bodyText = `Имя: ${name}\nТелефон: ${phone || "не указан"}${email ? `\nEmail: ${email}` : ""}\nИсточник: Flexbe${subId ? `\n[submission_id: ${subId}]` : ""}`;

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
	});
}
