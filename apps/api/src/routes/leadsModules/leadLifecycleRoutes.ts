import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	DEMO_SHOWCASE_ORG_ID,
	normalizePhone,
	parseKopecks,
	patchLeadStageSchema,
} from "@dental/shared";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	crmLeads,
	crmLeadStageHistory,
	patients,
	users,
} from "../../db/schema.js";
import { isDevelopmentDemoShowcaseAllowed as isDemoShowcaseMode } from "../../security/bypass.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { scheduleLeadDecisionsTriageEnrichment } from "../../services/leads/leadDecisionsTriageEnricher.js";
import {
	DEMO_SHOWCASE_SEED_LEADS,
	leadSchema,
	patchLeadStatusSchema,
	serializeLeadRow,
} from "./types.js";
import { registerLeadCrudRoutes } from "./leadCrudRoutes.js";
import {
	applyDlpPhoneMaskingToListItems,
	resolveListPhoneMasking,
} from "../../services/sec6/index.js";

const LEAD_READ_PERMISSION = {
	anyOf: ["patients.read", "schedule.read", "communications.read"],
} as const;
const LEAD_WRITE_PERMISSION = {
	anyOf: ["patients.write", "schedule.write"],
} as const;
const LEAD_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
};
const LEAD_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
};
const LEAD_DEDUP_WINDOW_MS = 10 * 60 * 1000;

export async function registerLeadLifecycleRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		path: "/api/leads",
		permission: LEAD_READ_PERMISSION,
		authOptions: LEAD_READ_AUTH,
		handler: async ({ principal, organizationId, tx }) => {
			let leads = await tx
				.select()
				.from(crmLeads)
				.where(eq(crmLeads.organizationId, organizationId))
				.orderBy(desc(crmLeads.createdAt));

			if (
				leads.length === 0 &&
				organizationId === DEMO_SHOWCASE_ORG_ID &&
				isDemoShowcaseMode()
			) {
				const freshStageDate = new Date(Date.now() - 3 * 60_000);
				leads = DEMO_SHOWCASE_SEED_LEADS.map((seed, index) => ({
					id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
					organizationId,
					name: seed.name,
					patientName: null,
					patientId: null,
					appointmentId: null,
					phone: seed.phone,
					source: seed.source,
					status: seed.status,
					expectedRevenue: seed.expectedRevenue ?? null,
					expectedRevenueKopecks: seed.expectedRevenue
						? BigInt(parseKopecks(seed.expectedRevenue))
						: null,
					notes: seed.notes ?? null,
					dropReason: null,
					assignedDoctorId: null,
					priority: "normal" as const,
					clinicalTags: [...seed.clinicalTags],
					audioRecordUrl: null,
					transcriptionSnippet: null,
					metadata: null,
					lastContactedAt: null,
					stageEnteredAt: freshStageDate,
					createdAt: freshStageDate,
					updatedAt: freshStageDate,
				}));
			}

			// Phone deduplication check against existing patients database (Mandates 8l, 8n)
			const phoneList = leads
				.map((l) => (l.phone ? normalizePhone(l.phone) ?? l.phone.trim() : null))
				.filter((p): p is string => Boolean(p));

			const patientMap = new Map<string, { id: string; fullName: string }>();
			if (phoneList.length > 0) {
				const uniquePhones = Array.from(new Set(phoneList));
				const matchedPatients = await tx
					.select({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
					})
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							inArray(patients.phone, uniquePhones),
						),
					);

				for (const p of matchedPatients) {
					if (p.phone) {
						patientMap.set(p.phone, { id: p.id, fullName: p.fullName });
						const norm = normalizePhone(p.phone);
						if (norm) patientMap.set(norm, { id: p.id, fullName: p.fullName });
					}
				}
			}

			const freshDemoStageIso =
				organizationId === DEMO_SHOWCASE_ORG_ID && isDemoShowcaseMode()
					? new Date(Date.now() - 3 * 60_000)
					: null;

			const serializedLeads = leads.map((lead) => {
				const clean = lead.phone
					? normalizePhone(lead.phone) ?? lead.phone.trim()
					: null;
				const existingPatient = clean ? patientMap.get(clean) ?? null : null;
				return serializeLeadRow({
					...lead,
					...(freshDemoStageIso ? { stageEnteredAt: freshDemoStageIso } : {}),
					existingPatient,
				});
			});

			const maskPhones = await resolveListPhoneMasking(organizationId, principal, tx);
			return applyDlpPhoneMaskingToListItems(serializedLeads, maskPhones);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/leads",
		permission: LEAD_WRITE_PERMISSION,
		authOptions: LEAD_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = leadSchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Проверьте поля лида: нужно непустое имя.",
				});
			}
			const data = parsed.data;
			const changedByUserId =
				principal.userId && z.string().uuid().safeParse(principal.userId).success
					? principal.userId
					: null;
			const now = new Date();

			const cleanPhone = data.phone
				? normalizePhone(data.phone) ?? data.phone.trim()
				: null;

			if (data.patientId) {
				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, organizationId)))
					.limit(1);
				if (!patient) {
					return reply.code(404).send({ error: "PatientNotFound", message: "Пациент не найден в текущей клинике." });
				}
			}
			if (data.assignedDoctorId) {
				const [doctor] = await tx
					.select({ id: users.id })
					.from(users)
					.where(and(eq(users.id, data.assignedDoctorId), eq(users.organizationId, organizationId)))
					.limit(1);
				if (!doctor) {
					return reply.code(404).send({ error: "DoctorNotFound", message: "Врач не найден в текущей клинике." });
				}
			}

			const dedupKey = cleanPhone || data.patientId || null;
			if (dedupKey) {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', 'lead_dedup', ${organizationId}::text, ${dedupKey}::text)))`,
				);

				const dedupWindowStart = new Date(now.getTime() - LEAD_DEDUP_WINDOW_MS);
				const dedupConditions = [
					eq(crmLeads.organizationId, organizationId),
					gte(crmLeads.createdAt, dedupWindowStart),
					ne(crmLeads.status, "trash"),
					ne(crmLeads.status, "converted"),
				];
				if (cleanPhone) {
					dedupConditions.push(eq(crmLeads.phone, cleanPhone));
				} else if (data.patientId) {
					dedupConditions.push(eq(crmLeads.patientId, data.patientId));
				}
				const normalizedSource = typeof data.source === "string" ? data.source.trim() : "";
				if (normalizedSource.length > 0) {
					dedupConditions.push(sql`nullif(btrim(${crmLeads.source}), '') = ${normalizedSource}`);
				} else {
					dedupConditions.push(sql`nullif(btrim(${crmLeads.source}), '') is null`);
				}

				const [existingLead] = await tx
					.select({ id: crmLeads.id })
					.from(crmLeads)
					.where(and(...dedupConditions))
					.orderBy(desc(crmLeads.createdAt))
					.limit(1);

				if (existingLead) {
					return reply.code(409).send({
						error: "LeadDuplicateError",
						message: "Обращение с такими контактами и источником уже создано за последние 10 минут. Повторная отправка не создаёт дубль.",
						existingLeadId: existingLead.id,
					});
				}
			}

			const insertValues: typeof crmLeads.$inferInsert = {
				organizationId,
				name: data.name,
				patientName: data.patientName,
				patientId: data.patientId,
				phone: cleanPhone,
				source: data.source,
				expectedRevenue: data.expectedRevenue,
				expectedRevenueKopecks: data.expectedRevenue
					? BigInt(parseKopecks(data.expectedRevenue))
					: null,
				notes: data.notes,
				dropReason: data.dropReason ?? data.reason ?? null,
				assignedDoctorId: data.assignedDoctorId,
				priority: data.priority || "normal",
				clinicalTags: data.clinicalTags ?? [],
				audioRecordUrl: data.audioRecordUrl,
				transcriptionSnippet: data.transcriptionSnippet,
				metadata: data.metadata ?? null,
				stageEnteredAt: now,
				status: "new",
			};
			const [created] = await tx
				.insert(crmLeads)
				.values(insertValues)
				.returning();

			if (created) {
				await tx.insert(crmLeadStageHistory).values({
					organizationId,
					leadId: created.id,
					fromStage: null,
					toStage: created.status || "new",
					changedByUserId,
					durationSeconds: 0,
					createdAt: now,
				});
			}

			let matchedPatient: { id: string; fullName: string } | null = null;
			if (cleanPhone) {
				const [matched] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.phone, cleanPhone),
						),
					)
					.limit(1);
				if (matched) matchedPatient = matched;
			}

			const leadWithPatient = serializeLeadRow({
				...created,
				existingPatient: matchedPatient,
			});

			const triageMessageText = (data.transcriptionSnippet || data.notes || "").trim();
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "LEAD_CREATED",
					payload: leadWithPatient,
				});
				if (created?.id && triageMessageText) {
					scheduleLeadDecisionsTriageEnrichment({
						organizationId,
						leadId: created.id,
						messageText: triageMessageText,
						source: data.source ?? "manual_lead",
						logger: req.log,
					});
				}
			});
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			return leadWithPatient;
		},
	});

	async function executeLeadStageTransition(params: {
		tx: TenantDb;
		userId: string | null;
		reply: FastifyReply;
		organizationId: string;
		id: string;
		idempotencyKey: string | null | undefined;
		toStage: (typeof crmLeads.$inferInsert)["status"] & string;
		dropReason?: string | null | undefined;
		notes?: string | null | undefined;
		priority?: (typeof crmLeads.$inferInsert)["priority"] | undefined;
		clinicalTags?: string[] | undefined;
		assignedDoctorId?: string | null | undefined;
	}) {
		const {
			tx,
			userId,
			reply,
			organizationId,
			id,
			idempotencyKey,
			toStage,
			dropReason,
			notes,
			priority,
			clinicalTags,
			assignedDoctorId,
		} = params;

		const changedByUserId = userId && isValidUuid(userId) ? userId : null;
		const now = new Date();

		const [lead] = await tx
			.select()
			.from(crmLeads)
			.where(
				and(eq(crmLeads.id, id), eq(crmLeads.organizationId, organizationId)),
			)
			.orderBy(asc(crmLeads.id))
			.for("update")
			.limit(1);

		if (!lead) {
			return reply
				.code(404)
				.send({ error: "LeadNotFound", message: "Обращение не найдено." });
		}

		if (assignedDoctorId) {
			const [doctor] = await tx
				.select({ id: users.id })
				.from(users)
				.where(and(eq(users.id, assignedDoctorId), eq(users.organizationId, organizationId)))
				.limit(1);
			if (!doctor) {
				return reply
					.code(404)
					.send({ error: "DoctorNotFound", message: "Врач не найден в текущей клинике." });
			}
		}

		const fromStage = lead.status;
		const stageStart = lead.stageEnteredAt || lead.createdAt;
		const durationSeconds = Math.max(
			0,
			Math.floor((now.getTime() - stageStart.getTime()) / 1000),
		);

		await tx.insert(crmLeadStageHistory).values({
			organizationId,
			leadId: lead.id,
			fromStage,
			toStage,
			changedByUserId,
			durationSeconds,
			createdAt: now,
		});

		const updateFields: Partial<typeof crmLeads.$inferInsert> = {
			status: toStage,
			stageEnteredAt: now,
		};
		if (notes !== undefined) updateFields.notes = notes;
		if (toStage === "trash" && dropReason) {
			updateFields.dropReason = dropReason;
		}
		if (priority !== undefined) updateFields.priority = priority;
		if (clinicalTags !== undefined) updateFields.clinicalTags = clinicalTags;
		if (assignedDoctorId !== undefined) {
			updateFields.assignedDoctorId = assignedDoctorId;
		}

		const [updated] = await tx
			.update(crmLeads)
			.set(updateFields)
			.where(
				and(eq(crmLeads.id, id), eq(crmLeads.organizationId, organizationId)),
			)
			.returning();

		if (!updated) {
			return reply
				.code(404)
				.send({ error: "LeadNotFound", message: "Обращение не найдено." });
		}
		const serializedUpdated = serializeLeadRow(updated);

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "LEAD_UPDATED",
				payload: serializedUpdated,
			});
		});

		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		return serializedUpdated;
	}

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/leads/:id/stage",
		permission: LEAD_WRITE_PERMISSION,
		authOptions: LEAD_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const paramsParsed = z.object({ id: z.string().uuid() }).strict().safeParse(req.params ?? {});
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор лида.",
				});
			}
			const { id } = paramsParsed.data;
			const parsed = patchLeadStageSchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsed.error.issues[0]?.message || "Проверьте данные смены этапа.",
				});
			}
			const { toStage, notes, priority, clinicalTags, assignedDoctorId, reason, dropReason } =
				parsed.data;

			return await executeLeadStageTransition({
				tx,
				userId: principal.userId ?? null,
				reply,
				organizationId,
				id,
				idempotencyKey,
				toStage,
				dropReason: dropReason ?? reason ?? null,
				notes,
				priority,
				clinicalTags,
				assignedDoctorId,
			});
		},
	});

	defineTenantQuery(app, {
		path: "/api/leads/:id/stage-history",
		permission: LEAD_READ_PERMISSION,
		authOptions: LEAD_READ_AUTH,
		handler: async ({ organizationId, tx, request: req, reply }) => {
			const paramsParsed = z.object({ id: z.string().uuid() }).strict().safeParse(req.params ?? {});
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор лида.",
				});
			}
			const { id } = paramsParsed.data;
			return await tx
				.select()
				.from(crmLeadStageHistory)
				.where(
					and(
						eq(crmLeadStageHistory.organizationId, organizationId),
						eq(crmLeadStageHistory.leadId, id),
					),
				)
				.orderBy(desc(crmLeadStageHistory.createdAt));
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/leads/:id/status",
		permission: LEAD_WRITE_PERMISSION,
		authOptions: LEAD_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const paramsParsed = z.object({ id: z.string().uuid() }).strict().safeParse(req.params ?? {});
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор лида.",
				});
			}
			const { id } = paramsParsed.data;
			const statusParsed = patchLeadStatusSchema.safeParse(req.body);
			if (!statusParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Проверьте статус лида.",
				});
			}
			const { status, dropReason, reason } = statusParsed.data;
			return await executeLeadStageTransition({
				tx,
				userId: principal.userId ?? null,
				reply,
				organizationId,
				id,
				idempotencyKey,
				toStage: status,
				dropReason: dropReason ?? reason ?? null,
			});
		},
	});

	registerLeadCrudRoutes(app);
}
