import { and, eq, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { patients } from "../../../db/schema.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import { patientSearchQuerySchema } from "../types.js";

interface RawInboxEventRow extends Record<string, unknown> {
	id: string;
	patientId: string | null;
	callerPhone: string | null;
	message: string;
	channel: string;
	direction: string;
	status: string | null;
	createdAt: string | Date;
	patientName: string;
	patientPhone: string | null;
}

const INBOX_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export function registerInboxOverviewHandlers(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/patients/search",
		permission: { anyOf: ["communications.read", "patients.read"] },
		authOptions: INBOX_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const queryParsed = patientSearchQuerySchema.safeParse(request.query ?? {});
			if (!queryParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры поиска пациентов.",
				});
			}
			const q = queryParsed.data.q;
			if (!q || q.length < 2) return reply.send([]);
			const escapedQ = escapeLikePattern(q);

			const likePattern = `%${escapedQ}%`;

			const result = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					phone: patients.phone,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						or(
							sql`${patients.fullName} ILIKE ${likePattern} ESCAPE '\\'`,
							sql`${patients.phone} ILIKE ${likePattern} ESCAPE '\\'`,
						),
					),
				)
				.limit(20);

			return reply.send(result);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/inbox",
		permission: "communications.read",
		authOptions: INBOX_READ_AUTH,
		handler: async ({ principal, organizationId: orgId, tx, reply }) => {
			const normalizedRole = principal.role.toLowerCase();
			if (normalizedRole === "marketer" || normalizedRole === "marketing") {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "communications.inbox.read",
					role: principal.role,
					message:
						"Доступ к личным сообщениям пациентов для маркетологов ограничен 152-ФЗ и 323-ФЗ ст. 13.",
				});
			}

			const latestEvents = await tx.execute<RawInboxEventRow>(sql`
				WITH recent_threads AS (
					SELECT
						t.id,
						t.patient_id,
						t.caller_phone,
						t.message,
						t.channel,
						t.direction,
						t.status,
						t.created_at
					FROM (
						SELECT DISTINCT ON (COALESCE(e.patient_id::text, e.caller_phone, e.id::text))
							e.id,
							e.patient_id,
							e.caller_phone,
							e.message,
							e.channel,
							e.direction,
							e.status,
							e.created_at
						FROM communication_events e
						WHERE e.organization_id = ${orgId}
						ORDER BY COALESCE(e.patient_id::text, e.caller_phone, e.id::text), e.created_at DESC, e.id DESC
					) t
					ORDER BY t.created_at DESC, t.id DESC
					LIMIT 250
				)
				SELECT
					rt.id,
					rt.patient_id AS "patientId",
					rt.caller_phone AS "callerPhone",
					rt.message,
					rt.channel,
					rt.direction,
					rt.status,
					rt.created_at AS "createdAt",
					COALESCE(p.full_name, l.patient_name, l.name, rt.caller_phone, 'Новый контакт') AS "patientName",
					COALESCE(p.phone, l.phone, rt.caller_phone) AS "patientPhone"
				FROM recent_threads rt
				LEFT JOIN patients p ON rt.patient_id = p.id AND p.organization_id = ${orgId}
				LEFT JOIN LATERAL (
					SELECT l_inner.patient_name, l_inner.name, l_inner.phone
					FROM crm_leads l_inner
					WHERE l_inner.organization_id = ${orgId}
					  AND rt.caller_phone IS NOT NULL
					  AND l_inner.phone = rt.caller_phone
					ORDER BY l_inner.created_at DESC
					LIMIT 1
				) l ON TRUE
				ORDER BY rt.created_at DESC
				LIMIT 250
			`);

			const rawRows = latestEvents.rows;
			const summaries = rawRows.map((row) => {
				// В communication_events пока нет персистентной колонки read_at —
				// поэтому входящие события не помечаются автоматически как прочитанные,
				// а неизвестный статус не подменяется ложным "delivered".
				const isUnread = row.direction === "inbound";
				return {
					id: row.id,
					patientId: row.patientId ?? null,
					callerPhone: row.callerPhone ?? null,
					message: row.message,
					channel: row.channel,
					direction: row.direction,
					status: row.status ?? "unknown",
					createdAt: row.createdAt,
					readAt: isUnread ? null : row.createdAt,
					patientName: row.patientName,
					patientPhone: row.patientPhone,
					unreadCount: isUnread ? 1 : 0,
				};
			});
			summaries.sort(
				(a, b) =>
					new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
			);

			return reply.send(summaries);
		},
	});
}
