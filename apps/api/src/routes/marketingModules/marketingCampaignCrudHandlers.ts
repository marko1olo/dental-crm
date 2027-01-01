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
	patients,
	payments,
} from "../../db/schema.js";
import {
	isNotSandboxPatientSql,
	isNotSandboxPaymentSql,
} from "../../services/finance/trainingSandboxIsolation.js";
import {
	withTenantReadCtx,
	withTenantWriteCtx,
	type TenantDb,
} from "../../db/rls.js";
import { requireOrganizationId } from "../../security/identity.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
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
import {
	cleanPhoneDigits,
	detectChannelFromSource,
	generateMarketingReportsSummary,
	sumMarketingNetPaymentKopecksBigInt,
} from "./marketingAnalyticsEngine.js";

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
		const { allLeads, attributedPatients, allPayments } = await withTenantReadCtx(orgId, async (tx) => {
			const leadsRows = await tx
				.select({
					id: crmLeads.id,
					patientId: crmLeads.patientId,
					phone: crmLeads.phone,
					source: crmLeads.source,
				})
				.from(crmLeads)
				.where(eq(crmLeads.organizationId, orgId));

			const patientsRows = await tx
				.select({
					id: patients.id,
					phone: patients.phone,
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), isNotSandboxPatientSql()))
				.limit(10_000);

			const paymentsRows = await tx
				.select({
					id: payments.id,
					patientId: payments.patientId,
					status: payments.status,
					parentPaymentId: payments.parentPaymentId,
					note: payments.note,
					fiscalReceipt: payments.fiscalReceipt,
					amountKopecks: payments.amountKopecks,
					signedFlowKopecks: sql<string>`${paymentSignedFlowKopecksSql()}::bigint`,
					isIncome: sql<boolean>`${isIncomePaymentRowSql()}`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					),
				)
				.limit(25_000);

			return {
				allLeads: leadsRows,
				attributedPatients: patientsRows,
				allPayments: paymentsRows,
			};
		});

		const { channelCounts } = generateMarketingReportsSummary({
			allLeads,
			allPayments: [],
		});

		// Честная атрибуция выручки: считаем только платежи пациентов, связанных с лидом или явным источником.
		const phoneToChannel = new Map<string, string>();
		const patientToChannel = new Map<string, string>();
		for (const lead of allLeads) {
			const ch = detectChannelFromSource(lead.source);
			if (lead.patientId) {
				patientToChannel.set(lead.patientId, ch);
			}
			const cp = cleanPhoneDigits(lead.phone);
			if (cp) {
				phoneToChannel.set(cp, ch);
			}
		}
		for (const p of attributedPatients) {
			if (patientToChannel.has(p.id)) continue;
			const cp = cleanPhoneDigits(p.phone);
			if (cp) {
				const chFromPhone = phoneToChannel.get(cp);
				if (chFromPhone) {
					patientToChannel.set(p.id, chFromPhone);
					continue;
				}
			}
			const adminProfile = isPlainRecord(p.administrativeProfile)
				? p.administrativeProfile
				: null;
			const readOptStr = (key: string): string | null => {
				const v = adminProfile?.[key];
				return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
			};
			const prefNote = readOptStr("preferredAppointmentNote");
			const explicitSource =
				readOptStr("utmSource") ||
				readOptStr("leadSource") ||
				readOptStr("advertisingSource") ||
				readOptStr("marketingSource") ||
				(prefNote && prefNote.startsWith("src:") ? prefNote.slice(4) : null);
			if (explicitSource) {
				patientToChannel.set(p.id, detectChannelFromSource(explicitSource));
			}
		}

		const attributedPaymentsByChannel = new Map<string, typeof allPayments>();
		const attributedPayments: typeof allPayments = [];
		let totalPaidTransactions = 0;
		for (const pay of allPayments) {
			const ch = patientToChannel.get(pay.patientId);
			if (!ch) continue;
			attributedPayments.push(pay);
			if (pay.isIncome) totalPaidTransactions += 1;
			const existingList = attributedPaymentsByChannel.get(ch) ?? [];
			existingList.push(pay);
			attributedPaymentsByChannel.set(ch, existingList);
		}
		for (const [ch, rows] of attributedPaymentsByChannel.entries()) {
			const chNetBig = sumMarketingNetPaymentKopecksBigInt(rows);
			const chRevKop = chNetBig > 0n ? Number(chNetBig) : 0;
			if (!channelCounts[ch]) {
				channelCounts[ch] = { leads: 0, revenueKopecks: chRevKop };
			} else {
				channelCounts[ch].revenueKopecks = chRevKop;
			}
		}
		const netRevenueBig = sumMarketingNetPaymentKopecksBigInt(attributedPayments);
		const totalRevenueKopecks = netRevenueBig > 0n ? Number(netRevenueBig) : 0;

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
				revenueKopecks: data.revenueKopecks,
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
