import { isValidDateParts, isValidTimeParts, isValidTimezoneOffset } from "@dental/shared";
import { and, desc, eq, gte, lte, type SQL, sql } from "drizzle-orm";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { communicationCampaigns } from "../../db/communicationsSchema.js";
import {
	communicationOutbox,
	communicationTemplates,
	patientCommunicationConsents,
	patients,
} from "../../db/schema.js";
import { parseAudienceCriteria } from "../../services/communications/campaigns.js";
import { resolveCommunicationSettings } from "../../services/communications/dispatcher.js";
import { type OutboxQuery, parseVariables } from "./types.js";

function parseStrictOutboxFilterDate(raw: string, fieldName: "from" | "to"): Date {
	const trimmed = raw.trim();
	const match =
		/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(
			trimmed,
		);
	if (
		!match ||
		!isValidDateParts(Number(match[1]), Number(match[2]), Number(match[3])) ||
		(match[4] !== undefined && !isValidTimeParts(match[4], match[5], match[6])) ||
		(match[7] !== undefined && !isValidTimezoneOffset(match[7]))
	) {
		throw new RangeError(`Некорректная календарная дата фильтра ${fieldName}.`);
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) {
		throw new RangeError(`Некорректная календарная дата фильтра ${fieldName}.`);
	}
	return parsed;
}

export async function fetchTemplateList(organizationId: string) {
	const rows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select()
			.from(communicationTemplates)
			.where(eq(communicationTemplates.organizationId, organizationId)),
	);

	return rows.map((row) => ({
		id: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId,
		title: row.title,
		channel: row.channel,
		intent: row.intent,
		audienceRole: row.audienceRole,
		body: row.body,
		variables: parseVariables(row.variablesJson),
		isActive: row.isActive,
	}));
}

export async function fetchTemplateById(
	organizationId: string,
	templateId: string,
) {
	return withTenantReadCtx(organizationId, async (tx) => {
		const [existing] = await tx
			.select()
			.from(communicationTemplates)
			.where(
				and(
					eq(communicationTemplates.id, templateId),
					eq(communicationTemplates.organizationId, organizationId),
				),
			)
			.limit(1);

		return existing ?? null;
	});
}

export async function fetchActiveReminderTemplate(organizationId: string) {
	return withTenantReadCtx(organizationId, async (tx) => {
		const [reminderTemplate] = await tx
			.select({ id: communicationTemplates.id })
			.from(communicationTemplates)
			.where(
				and(
					eq(communicationTemplates.organizationId, organizationId),
					eq(communicationTemplates.intent, "appointment_confirmation"),
					eq(communicationTemplates.isActive, true),
				),
			)
			.limit(1);

		return reminderTemplate ?? null;
	});
}

export async function fetchSettings(organizationId: string) {
	return resolveCommunicationSettings(organizationId);
}

export async function fetchPatientConsents(
	organizationId: string,
	patientId: string,
) {
	return withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select()
			.from(patientCommunicationConsents)
			.where(
				and(
					eq(patientCommunicationConsents.organizationId, organizationId),
					eq(patientCommunicationConsents.patientId, patientId),
				),
			),
	);
}

export async function findPatientById(
	organizationId: string,
	patientId: string,
) {
	return withTenantReadCtx(organizationId, async (tx) => {
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)),
			)
			.limit(1);

		return patient ?? null;
	});
}

export async function fetchOutboxJournal(
	organizationId: string,
	query: OutboxQuery,
) {
	const filters: SQL[] = [eq(communicationOutbox.organizationId, organizationId)];
	if (query.status) {
		filters.push(eq(communicationOutbox.status, query.status));
	}
	if (query.channel) {
		filters.push(eq(communicationOutbox.channel, query.channel));
	}
	if (query.patientId) {
		filters.push(eq(communicationOutbox.patientId, query.patientId));
	}
	if (query.campaignId) {
		filters.push(eq(communicationOutbox.campaignId, query.campaignId));
	}
	if (query.from) {
		filters.push(
			gte(communicationOutbox.createdAt, parseStrictOutboxFilterDate(query.from, "from")),
		);
	}
	if (query.to) {
		filters.push(
			lte(communicationOutbox.createdAt, parseStrictOutboxFilterDate(query.to, "to")),
		);
	}
	const cursorCond = buildDescTimestampIdKeysetCondition(
		communicationOutbox.createdAt,
		communicationOutbox.id,
		decodeTimestampIdCursor(query.cursor),
	);
	if (cursorCond) {
		filters.push(cursorCond);
	}

	const where = and(...filters);

	const [rowsWithProbe, summary] = await withTenantReadCtx(organizationId, async (tx) => {
		// Sequential queries on the shared PG transaction client.
		const probeRows = await tx
			.select()
			.from(communicationOutbox)
			.where(where)
			.orderBy(desc(communicationOutbox.createdAt), desc(communicationOutbox.id))
			.limit(query.limit + 1);
		const summaryRows = await tx
			.select({
				status: communicationOutbox.status,
				total: sql<number>`count(*)::int`,
			})
			.from(communicationOutbox)
			.where(eq(communicationOutbox.organizationId, organizationId))
			.groupBy(communicationOutbox.status);
		return [probeRows, summaryRows] as const;
	});

	const hasMore = rowsWithProbe.length > query.limit;
	const rows = hasMore ? rowsWithProbe.slice(0, query.limit) : rowsWithProbe;
	const lastRow = rows[rows.length - 1];
	const nextCursor =
		hasMore && lastRow
			? encodeTimestampIdCursor(lastRow.createdAt, lastRow.id)
			: null;

	return {
		items: rows,
		summary: Object.fromEntries(
			summary.map((row) => [row.status, Number(row.total)]),
		),
		limit: query.limit,
		nextCursor,
	};
}

export async function fetchCampaignsList(organizationId: string) {
	const rows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select()
			.from(communicationCampaigns)
			.where(eq(communicationCampaigns.organizationId, organizationId))
			.orderBy(desc(communicationCampaigns.createdAt))
			.limit(100),
	);

	return rows.map((row) => ({
		id: row.id,
		title: row.title,
		channel: row.channel,
		scope: row.scope,
		status: row.status,
		templateId: row.templateId,
		criteria: parseAudienceCriteria(row.audienceJson),
		scheduledAt: row.scheduledAt,
		launchedAt: row.launchedAt,
		completedAt: row.completedAt,
		createdAt: row.createdAt,
	}));
}

/**
 * Сколько сообщений ждёт отправки и с какого времени.
 *
 * Считается по времени, когда сообщение уже ДОЛЖНО было уйти: строка,
 * запланированная на завтра, не «застряла». Возраст самой старой такой
 * строки — это и есть ответ на вопрос «давно ли всё стоит».
 */
export async function queueBacklog(
	organizationId: string,
): Promise<{ waiting: number; oldestWaitingAt: Date | null }> {
	const now = new Date();
	const [row] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				waiting: sql<number>`count(*)::int`,
				oldest: sql<Date | null>`min(${communicationOutbox.scheduledAt})`,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.status, "queued"),
					lte(communicationOutbox.scheduledAt, now),
				),
			),
	);

	return {
		waiting: Number(row?.waiting ?? 0),
		oldestWaitingAt: row?.oldest ?? null,
	};
}
