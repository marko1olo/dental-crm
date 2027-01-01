import { kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	assertValidIanaTimeZone,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantDb } from "../../../db/client.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { clinics, payments } from "../../../db/schema.js";
import {
	getRequestIdentity,
	verifyActiveStaffSession,
} from "../../../security/identity.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";

const billingPaymentsQuerySchema = z
	.object({
		period: z.enum(["day", "week", "month", "quarter", "year"]).optional(),
		patientId: z.string().optional(),
	})
	.strict();

function pad2(value: number): string {
	return value < 10 ? `0${value}` : String(value);
}

function formatYmd(parts: { year: number; month: number; day: number }): string {
	return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** Resolves the clinic IANA timezone (clinics.timezone, canonical pattern from calendarConfigRepo); falls back to the canonical default. */
async function resolveClinicTimezoneForOrg(
	orgId: string,
	externalTx?: TenantDb,
): Promise<string> {
	const loadTz = async (tx: TenantDb): Promise<string | undefined> => {
		const [clinicRow] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.orderBy(asc(clinics.createdAt))
			.limit(1);
		const rawTz = clinicRow?.timezone?.trim() ?? "";
		return isValidIanaTimeZone(rawTz) ? assertValidIanaTimeZone(rawTz) : undefined;
	};
	const tz = externalTx ? await loadTz(externalTx) : await withTenantReadCtx(orgId, loadTz);
	return tz ?? DEFAULT_CLINIC_TIMEZONE;
}

export async function handleGetBillingPayments(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) {
	const orgId =
		externalCtx?.organizationId ??
		(await requireResolvedOrganizationId(
			request,
			reply,
			"billing get payments",
		));
	if (reply.sent) return reply;
	if (!orgId) return reply;

	if (!externalCtx) {
		const identity = getRequestIdentity(request);
		if (identity.verified && identity.userId) {
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				orgId,
				identity.userId,
				identity.sessionId,
			);
			if (!sessionOk) return reply;
		}
	}

	const parsedQuery = billingPaymentsQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: "Некорректные параметры запроса платежей.",
			details: parsedQuery.error.format(),
		});
	}
	const query = parsedQuery.data;
	const period = query.period;
	const patientId = query.patientId?.trim();
	if (patientId && !isValidUuid(patientId)) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: "Некорректный идентификатор пациента (ожидается UUID).",
		});
	}

	let dateThreshold: Date | undefined;
	const now = new Date();
	if (period) {
		const clinicTz = await resolveClinicTimezoneForOrg(orgId, externalCtx?.tx);
		// Period boundaries are computed on the clinic calendar in clinicTimezone,
		// never on server-local midnights (the server runs UTC in containers).
		if (period === "day") {
			const wall = getClinicWallClockParts(now, clinicTz);
			dateThreshold = getClinicDayBoundsUtc(formatYmd(wall), clinicTz).startUtc;
		} else if (period === "week") {
			// Rolling 7-day window: timezone-neutral (exact 7*24h back from now).
			dateThreshold = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
		} else if (period === "month") {
			const wall = getClinicWallClockParts(now, clinicTz);
			dateThreshold = getClinicDayBoundsUtc(
				`${wall.year}-${pad2(wall.month)}-01`,
				clinicTz,
			).startUtc;
		} else if (period === "quarter") {
			const wall = getClinicWallClockParts(now, clinicTz);
			const quarterStartMonth = Math.floor((wall.month - 1) / 3) * 3 + 1;
			dateThreshold = getClinicDayBoundsUtc(
				`${wall.year}-${pad2(quarterStartMonth)}-01`,
				clinicTz,
			).startUtc;
		} else if (period === "year") {
			const wall = getClinicWallClockParts(now, clinicTz);
			dateThreshold = getClinicDayBoundsUtc(`${wall.year}-01-01`, clinicTz).startUtc;
		}
	}

	const conditions = [eq(payments.organizationId, orgId)];
	if (patientId) {
		conditions.push(eq(payments.patientId, patientId));
	}
	if (dateThreshold) {
		conditions.push(sql`${payments.paidAt} >= ${dateThreshold}`);
	}

	const queryLimit = 500;
	const queryPayments = (tx: TenantDb) =>
		tx
			.select()
			.from(payments)
			.where(and(...conditions))
			.orderBy(desc(payments.paidAt), desc(payments.id))
			.limit(queryLimit + 1);
	const rawRows = externalCtx
		? await queryPayments(externalCtx.tx)
		: await withTenantReadCtx(orgId, queryPayments);
	const truncated = rawRows.length > queryLimit;
	const rows = truncated ? rawRows.slice(0, queryLimit) : rawRows;

	const data = rows.map((row) => {
		const amountKopecks = requireSafeKopecksNumber(
			row.amountKopecks,
			"payments.amountKopecks",
		);
		return {
			id: row.id,
			amountRub: kopecksToRubles(amountKopecks),
			amountKopecks,
			status: row.status,
			method: row.method,
			paymentMethod: row.method,
			patientId: row.patientId,
			visitId: row.visitId,
			documentId: row.documentId,
			isPrimaryPatient: patientId ? row.patientId === patientId : true,
			paidAt: row.paidAt ? row.paidAt.toISOString() : undefined,
			createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
		};
	});

	return reply.send({ success: true, data, truncated });
}
