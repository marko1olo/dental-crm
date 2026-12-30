/**
 * marketingCampaignCrudHandlers.ts — Layer 2/3: Обработчики CRUD рекламных источников,
 * настроек обязательности полей пациента и маркетинговых отчетов с транзакционной безопасностью.
 */

import { escapeCsvCell } from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import {
	isIncomePaymentRowSql,
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import {
	crmLeads,
	organizations,
	payments,
} from "../../db/schema.js";
import { isNotSandboxPaymentSql } from "../../services/finance/trainingSandboxIsolation.js";
import {
	withTenantReadCtx,
	withTenantWriteCtx,
	type TenantDb,
} from "../../db/rls.js";
import { requireOrganizationId } from "../../security/identity.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { requireMarketingReadAccess } from "./marketingAccessGuard.js";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	patientFieldRequirementsSchema,
	marketingReportsQuerySchema,
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
} from "./marketingSchemas.js";
import { generateMarketingReportsSummary } from "./marketingAnalyticsEngine.js";

export type DatabaseTransaction = TenantDb;

export function formatMarketingReportsCsv(
	channelCounts: Readonly<Record<string, { readonly leads: number }>>,
): string {
	const headers = "channel,leadsCount,category\n";
	const rows = Object.entries(channelCounts)
		.map(
			([channel, stats]) =>
				`${escapeCsvCell(channel, { delimiter: "," })},${escapeCsvCell(stats.leads, { delimiter: "," })},marketing_funnel`,
		)
		.join("\n");
	return `\uFEFF${headers}${rows}`;
}

/**
 * Чтение настроек обязательности полей карточки пациента из БД.
 */
export async function fetchPatientFieldRequirementsFromDb(
	orgId: string,
	tx?: DatabaseTransaction,
): Promise<z.infer<typeof patientFieldRequirementsSchema>> {
	const run = async (executor: DatabaseTransaction) => {
		const [org] = await executor
			.select({ flags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const flags = toPlainRecord(org?.flags);
		const parsedReqs = patientFieldRequirementsSchema.safeParse(flags.patientFieldRequirements);
		return parsedReqs.success ? parsedReqs.data : DEFAULT_PATIENT_FIELD_REQUIREMENTS;
	};

	if (tx) {
		return run(tx);
	}
	return withTenantReadCtx(orgId, run);
}

/**
 * Транзакционное сохранение настроек обязательности полей карточки пациента.
 */
export async function updatePatientFieldRequirementsInDb(
	orgId: string,
	requirements: z.infer<typeof patientFieldRequirementsSchema>,
	tx?: DatabaseTransaction,
): Promise<z.infer<typeof patientFieldRequirementsSchema>> {
	const applyUpdate = async (client: DatabaseTransaction) => {
		const [org] = await client
			.select({ flags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.orderBy(asc(organizations.id))
			.for("no key update")
			.limit(1);

		const existingFlags: Record<string, unknown> = {};
		if (org?.flags && typeof org.flags === "object" && !Array.isArray(org.flags)) {
			Object.assign(existingFlags, org.flags);
		}
		const updatedFlags = {
			...existingFlags,
			patientFieldRequirements: requirements,
		};

		await client
			.update(organizations)
			.set({ workspaceFeatureFlags: updatedFlags })
			.where(eq(organizations.id, orgId));

		return requirements;
	};

	if (tx) {
		return applyUpdate(tx);
	}
	return withTenantWriteCtx(orgId, async (tenantTx) => {
		return applyUpdate(tenantTx);
	});
}

/**
 * GET /api/marketing/patient-field-requirements
 */
export async function handleGetPatientFieldRequirements(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const orgId = resolvedOrgId ?? (await requireMarketingReadAccess(request, reply, "patient field requirements"));
	if (!orgId) return;

	try {
		const requirements = await fetchPatientFieldRequirementsFromDb(orgId);
		return reply.code(200).send(requirements);
	} catch (err) {
		request.log.error({ err }, "[Marketing] Error fetching patient field requirements");
		return reply.code(500).send({
			error: "InternalServerError",
			message: "Не удалось загрузить настройки обязательности полей",
		});
	}
}

/**
 * PUT /api/marketing/patient-field-requirements
 */
export async function handlePutPatientFieldRequirements(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const idempotencyKey = extractIdempotencyKey(request);
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
	}

	const parsed = patientFieldRequirementsSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат настроек обязательности полей",
		});
	}

	try {
		const saved = await updatePatientFieldRequirementsInDb(orgId, parsed.data);
		return reply.code(200).send({
			success: true,
			requirements: saved,
		});
	} catch (err) {
		request.log.error({ err }, "[Marketing] Error updating patient field requirements");
		return reply.code(500).send({
			error: "InternalServerError",
			message: "Не удалось сохранить настройки обязательности полей",
		});
	}
}

/**
 * GET /api/marketing/reports
 */
export async function handleGetMarketingReports(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const orgId = resolvedOrgId ?? (await requireMarketingReadAccess(request, reply, "marketing reports"));
	if (!orgId) return;

	const parsedQuery = marketingReportsQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры запроса маркетингового отчёта",
			details: parsedQuery.error.issues,
		});
	}

	try {
		const { allLeads, paymentAgg } = await withTenantReadCtx(orgId, async (tx) => {
			const leadsRows = await tx
				.select({
					id: crmLeads.id,
					source: crmLeads.source,
				})
				.from(crmLeads)
				.where(eq(crmLeads.organizationId, orgId));

			const [aggRow] = await tx
				.select({
					netRevenueKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
					paidTransactionsCount: sql<number>`count(*) filter (where ${isIncomePaymentRowSql()})::int`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					),
				);

			return { allLeads: leadsRows, paymentAgg: aggRow };
		});

		const { channelCounts } = generateMarketingReportsSummary({
			allLeads,
			allPayments: [],
		});
		const netRevenueBig = BigInt(paymentAgg?.netRevenueKopecks ?? "0");
		const totalRevenueKopecks = netRevenueBig > 0n ? Number(netRevenueBig) : 0;
		const totalPaidTransactions = Number(paymentAgg?.paidTransactionsCount ?? 0);

		if (parsedQuery.data.format === "csv") {
			reply.header("Content-Type", "text/csv; charset=utf-8");
			reply.header(
				"Content-Disposition",
				`attachment; filename="marketing-report-${orgId}.csv"`,
			);
			return reply.send(formatMarketingReportsCsv(channelCounts));
		}

		return reply.code(200).send({
			organizationId: orgId,
			reportKind: "marketing_attribution_summary",
			totalLeads: allLeads.length,
			totalPaidTransactions,
			totalRevenueKopecks,
			channels: Object.entries(channelCounts).map(([key, data]) => ({
				channel: key,
				leadsCount: data.leads,
			})),
		});
	} catch (err) {
		request.log.error({ err }, "[Marketing] Error generating marketing reports");
		return reply.code(500).send({
			error: "InternalServerError",
			message: "Не удалось сформировать маркетинговый отчет",
		});
	}
}
