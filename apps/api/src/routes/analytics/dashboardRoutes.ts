import { and, eq, gte, inArray, lte, sql, type Column } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	isIncomePaymentRowSql,
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentAbsKopecksSql,
	paymentFlowSignSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import {
	appointments,
	chairs,
	patients,
	payments,
	treatmentPlans,
	visits,
} from "../../db/schema.js";
// Ветви воронки планов лечения выводятся из перечисления базы ОДНИМ местом на
// проект — той же функцией, что пишет колонку `bi_analytics_snapshots.plan_funnel_json`
// (`services/biAnalyticsWorker.ts` и `scripts/cronAnalyticsWorker.ts`). Своя карта
// состояний здесь стала бы ТРЕТЬИМ списком, а второй уже разошёлся с `pg_enum` и по
// регистру, и по составу: воронка показывала нули при любом числе планов (d1ff7ab21).
import { buildPlanFunnel } from "../../services/biAnalyticsWorker.js";
import {
	clinicTimeZone,
	currentMonthPeriod,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../services/reports/managerReports.js";
import { resolvePeriod } from "../reports/reportsShared.js";
import { calculateCohortLtv } from "./cohortLtvCalculator.js";
import { requireExecutiveAccess } from "./executiveAccessGuard.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import type { TierKey } from "./types.js";
import {
	calculateChairUtilization,
	calculateDoctorProfitability,
	calculateNoShowHeatmap,
} from "./utilizationRoutes.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxPatientSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentPlanSql,
} from "../../services/finance/trainingSandboxIsolation.js";

const ALLOWED_DASHBOARD_RANGES = new Set([
	"today",
	"yesterday",
	"week",
	"month",
	"last_month",
	"quarter",
	"last_3_months",
	"year",
	"this_year",
	"all",
]);

const dashboardQuerySchema = z
	.object({
		range: z.string().trim().min(1).max(32).optional(),
		branchId: z.string().uuid().optional(),
	})
	.strict();

export async function registerDashboardRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		path: "/api/analytics/dashboard",
		permission: {
			customCheck: async (_principal, request, reply) =>
				Boolean(await requireExecutiveAccess(request, reply)),
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const queryParse = dashboardQuerySchema.safeParse(request.query ?? {});
			if (!queryParse.success) {
				return reply.code(400).send({
					success: false,
					error: "ValidationError",
					message:
						queryParse.error.issues.map((i) => i.message).join(", ") ||
						"Некорректные параметры запроса дашборда аналитики",
				});
			}

			try {
				const { range, branchId } = queryParse.data;
				if (range !== undefined && !ALLOWED_DASHBOARD_RANGES.has(range)) {
					return reply.code(400).send({
						success: false,
						error: "ValidationError",
						message: `Неизвестный период «${range}». Допустимы: today, yesterday, week, month, last_month, quarter, last_3_months, year, this_year, all.`,
					});
				}
				const now = new Date();
				let mappedPeriod: "day" | "week" | "month" | "quarter" | "year" | undefined;
				if (range === "today") mappedPeriod = "day";
				else if (range === "week") mappedPeriod = "week";
				else if (range === "month") mappedPeriod = "month";
				else if (range === "quarter" || range === "last_3_months") mappedPeriod = "quarter";
				else if (range === "year" || range === "this_year") mappedPeriod = "year";

				const data = await (async () => {
				const timeZone = await clinicTimeZone(orgId, tx);
				let startDate: Date | undefined;
				let effectiveEndDate: Date = now;

				if (range === "yesterday") {
					const yesterdayRange = resolveExecutiveDateRange("yesterday", undefined, undefined, timeZone);
					startDate = yesterdayRange.startDate;
					effectiveEndDate = yesterdayRange.endDate;
				} else if (mappedPeriod) {
					const periodRes = resolvePeriod({ period: mappedPeriod }, timeZone);
					if (periodRes.ok) {
						startDate = periodRes.from;
					}
				} else if (range === "last_month") {
					const tz = timeZone ?? DEFAULT_CLINIC_TIME_ZONE;
					const parts = new Map(
						new Intl.DateTimeFormat("en-CA", {
							timeZone: tz,
							year: "numeric",
							month: "2-digit",
						})
							.formatToParts(now)
							.map((p) => [p.type, p.value] as const),
					);
					const y = Number(parts.get("year") ?? now.getUTCFullYear());
					const m = Number(parts.get("month") ?? now.getUTCMonth() + 1);
					const prevMonthAnchor = new Date(Date.UTC(y, m - 2, 15, 12, 0, 0));
					const prevMonth = currentMonthPeriod(prevMonthAnchor, tz);
					startDate = prevMonth.from;
					effectiveEndDate = prevMonth.to;
				}

				const withDate = (orgCol: Column, dateCol?: Column) => {
					if (!dateCol) return eq(orgCol, orgId);
					return startDate
						? and(eq(orgCol, orgId), gte(dateCol, startDate), lte(dateCol, effectiveEndDate))
						: and(eq(orgCol, orgId), lte(dateCol, effectiveEndDate));
				};

				const branchChairIds =
					branchId
						? (
								await tx
									.select({ id: chairs.id })
									.from(chairs)
									.where(and(eq(chairs.organizationId, orgId), eq(chairs.clinicId, branchId)))
							).map((c) => c.id)
						: null;
				const branchApptFilter =
					branchId && branchChairIds
						? branchChairIds.length > 0
							? inArray(appointments.chairId, branchChairIds)
							: sql`false`
						: sql`true`;
				const branchPaymentFilter =
					branchId
						? eq(payments.clinicId, branchId)
						: sql`true`;
				const branchPatientFilter =
					branchId
						? eq(patients.homeClinicId, branchId)
						: sql`true`;
				const branchPlanFilter =
					branchId
						? sql`exists (select 1 from patients bp where bp.id = ${treatmentPlans.patientId} and bp.organization_id = ${orgId} and bp.home_clinic_id = ${branchId})`
						: sql`true`;

				// 4. Cohort LTV — payments grouped by patient creation month (строгий учет таймзоны клиники)
				const { cohortLtvJson, cohortZone } = await calculateCohortLtv(
					orgId,
					now,
					tx,
					branchId,
				);

				const planCounts = await tx
					.select({
						status: treatmentPlans.status,
						count: sql<number>`count(*)::int`,
					})
					.from(treatmentPlans)
					.where(
						and(
							withDate(treatmentPlans.organizationId, treatmentPlans.createdAt),
							isNotSandboxTreatmentPlanSql(),
							branchPlanFilter,
						),
					)
					.groupBy(treatmentPlans.status);

			/*
			 * Ветви — из перечисления базы, подписи и цвета — из `Record` по нему,
			 * поэтому сумма ветвей всегда равна числу планов: состояние, которого нет в
			 * объявлении, попадает в воронку под сырым именем и кричит в лог, а не
			 * исчезает в `else`. Именно из-за `else` соседний писатель этой же колонки
			 * объявлял завершёнными планы, которых никто не завершал.
			 *
			 * Нулевые ветви отбрасываются, и это не потеря данных: экран сам скрывает
			 * ветви со нулём (`AnalyticsDashboardView.tsx:416`), а ПУСТАЯ воронка —
			 * единственный признак, по которому он показывает «Планов лечения ещё нет»
			 * с указанием, что делать, и по которому считается `isEmpty` всего
			 * дашборда. Сумма от этого не меняется: отброшенные ветви несут ноль.
			 */
			const planFunnelJson = buildPlanFunnel(planCounts).filter(
				(x) => x.value > 0,
			);

			// 2. Doctor Profitability — payments and appointments grouped by doctorUserId
			const doctorProfitabilityJson = await calculateDoctorProfitability(
				orgId,
				startDate,
				tx,
				effectiveEndDate,
				branchId,
			);

			// 3. Chair Utilization (% времени в кресле от доступного рабочего времени смены)
			const { chairUtilizationJson, chairOccupancyRate } =
				await calculateChairUtilization(orgId, startDate, effectiveEndDate, branchId, tx);

			const [patientCountRow] = await tx
				.select({ count: sql<number>`count(*)` })
				.from(patients)
				.where(and(withDate(patients.organizationId, patients.createdAt), isNotSandboxPatientSql(), branchPatientFilter));

			// [ANL-02] Честный расчет выручки и способов оплат:
			// 1) Исключение двойного учета 'online' одновременно в cashless и sbp
			// 2) Распаковка комбинированных сплит-чеков ('split') по тендерам (касса, карты, СБП, аванс, ДМС)
			// 3) Строгая сходимость сумм всех тендеров с totalKopecks
			// 4) Прямое чтение целочисленных копеек coalesce(amountKopecks, round(amountRub * 100))
			const absPaymentKopExpr = paymentAbsKopecksSql();
			const signExpr = paymentFlowSignSql();
			const signedFlowKopExpr = paymentSignedFlowKopecksSql();
			const incomePaymentPred = isIncomePaymentRowSql();
			const methodText = sql`${payments.method}::text`;
			const splitCashKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'cashKopecks')::bigint, 0))`;
			const splitSbpKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'sbpKopecks')::bigint, 0))`;
			const splitAdvanceKopExpr = sql`abs(coalesce(coalesce((${payments.fiscalReceipt}->>'advanceOffsetKopecks')::bigint, (${payments.fiscalReceipt}->>'depositKopecks')::bigint), 0))`;
			const splitDmsKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'dmsKopecks')::bigint, 0))`;
			const splitCardKopExpr = sql`coalesce(abs(coalesce((${payments.fiscalReceipt}->>'cardKopecks')::bigint, (${payments.fiscalReceipt}->>'electronicKopecks')::bigint)), greatest(0, ${absPaymentKopExpr} - ${splitCashKopExpr} - ${splitSbpKopExpr} - ${splitAdvanceKopExpr} - ${splitDmsKopExpr}), 0)`;
			const [revenueRow] = await tx
				.select({
					totalKopecks: sql<number>`coalesce(sum(${signedFlowKopExpr})::bigint, 0)`,
					cashKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} = 'cash' then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitCashKopExpr} else 0 end)), 0)::bigint`,
					cardKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} = 'card' then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitCardKopExpr} else 0 end)), 0)::bigint`,
					advanceKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} in ('deposit', 'family_wallet', 'advance', 'certificate', 'other') then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitAdvanceKopExpr} else 0 end)), 0)::bigint`,
					sbpKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} in ('sbp', 'online') then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitSbpKopExpr} else 0 end)), 0)::bigint`,
					bankTransferKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} = 'bank_transfer' then ${absPaymentKopExpr} else 0 end)), 0)::bigint`,
					insuranceKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} = 'insurance' then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitDmsKopExpr} else 0 end)), 0)::bigint`,
				})
				.from(payments)
				// [ANL-02] Только фактически полученные деньги: чистый приход минус возвраты по фактическому времени проведения платежа, исключая аннулированные счета
				.where(
					and(
						eq(payments.organizationId, orgId),
						startDate ? gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate) : sql`true`,
						lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, effectiveEndDate),
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						branchPaymentFilter,
					),
				);

			// Средний чек считается на ПЛАТИВШИХ пациентов. Раньше делили выручку
			// периода на число пациентов, ЗАРЕГИСТРИРОВАННЫХ в этом периоде: при
			// 10 новых пациентах и выручке со старых средний чек улетал в космос.
			const [payingPatientRow] = await tx
				.select({ count: sql<number>`count(distinct ${payments.patientId})` })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						startDate ? gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate) : sql`true`,
						lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, effectiveEndDate),
						incomePaymentPred,
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						branchPaymentFilter,
					),
				);

			// [DEF-ANL-02] Честный подсчет повторных плативших пациентов: платившие пациенты, у которых patients.createdAt < startDate либо первый визит был до startDate
			const [repeatPayingPatientRow] = await tx
				.select({ count: sql<number>`count(distinct ${payments.patientId})` })
				.from(payments)
				.innerJoin(patients, and(eq(payments.patientId, patients.id), eq(patients.organizationId, orgId)))
				.where(
					and(
						eq(payments.organizationId, orgId),
						startDate ? gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate) : sql`true`,
						lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, effectiveEndDate),
						incomePaymentPred,
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
						branchPaymentFilter,
						startDate
							? sql`(${patients.createdAt} < ${startDate} or exists (select 1 from appointments a where a.patient_id = ${payments.patientId} and a.organization_id = ${orgId} and a.starts_at < ${startDate}))`
							: sql`false`,
					),
				);

			const [apptCountRow] = await tx
				.select({ count: sql<number>`count(*)` })
				.from(appointments)
				.where(and(withDate(appointments.organizationId, appointments.startsAt), isNotSandboxAppointmentSql(), branchApptFilter));

			// 5. 3-Tier Treatment Plan Acceptance Rate & Primary Consultation Conversion (SQL GROUP BY без выгрузки всех строк в ОЗУ)
			const planTierAggRows = await tx
				.select({
					alternativeTier: treatmentPlans.alternativeTier,
					status: treatmentPlans.status,
					count: sql<number>`count(*)::int`,
					totalKopecks: sql<string>`coalesce(sum(coalesce(${treatmentPlans.totalPriceKopecks}, 0)::bigint), 0)::bigint`,
				})
				.from(treatmentPlans)
				.where(
					and(
						withDate(treatmentPlans.organizationId, treatmentPlans.createdAt),
						isNotSandboxTreatmentPlanSql(),
						branchPlanFilter,
					),
				)
				.groupBy(treatmentPlans.alternativeTier, treatmentPlans.status);

			// [ANL-05] Первичный приём: по явному маркеру консультации/первички в причине,
			// либо по отсутствию у пациента завершенных приемов в прошлом (без ложного "or reason is null").
			const [consultationApptRow] = await tx
				.select({
					count: sql<number>`count(*)::int`,
				})
				.from(appointments)
				.where(
					and(
						withDate(appointments.organizationId, appointments.startsAt),
						isNotSandboxAppointmentSql(),
						branchApptFilter,
						sql`(${appointments.reason} ilike '%конс%' or ${appointments.reason} ilike '%первич%' or not exists (select 1 from appointments a2 where a2.patient_id = "appointments"."patient_id" and a2.organization_id = ${orgId} and a2.status = 'completed' and a2.starts_at < "appointments"."starts_at"))`,
					),
				);

			const totalConsultations = Number(consultationApptRow?.count ?? 0);

			const tierGroups: Record<
				TierKey,
				{
					label: string;
					totalPlans: number;
					acceptedPlans: number;
					totalKopecksBig: bigint;
					totalKopecks: number;
					totalRub: number;
				}
			> = {
				basic: {
					label: "Базовый (эконом)",
					totalPlans: 0,
					acceptedPlans: 0,
					totalKopecksBig: 0n,
					totalKopecks: 0,
					totalRub: 0,
				},
				optimum: {
					label: "Оптимальный (стандарт)",
					totalPlans: 0,
					acceptedPlans: 0,
					totalKopecksBig: 0n,
					totalKopecks: 0,
					totalRub: 0,
				},
				premium: {
					label: "Премиум (комплексный)",
					totalPlans: 0,
					acceptedPlans: 0,
					totalKopecksBig: 0n,
					totalKopecks: 0,
					totalRub: 0,
				},
			};

			// [ANL-05] Реляционная классификация по alternativeTier; неизвестный/пустой тир идёт в unclassified, не в "optimum".
			let totalPlansCount = 0;
			let unclassifiedAcceptedCount = 0;
			for (const aggRow of planTierAggRows) {
				const rowCount = Number(aggRow.count ?? 0);
				const priceKopBig =
					aggRow.totalKopecks == null
						? 0n
						: parseStrictBigIntKopecks(aggRow.totalKopecks, "dashboard.tier.totalKopecks");
				const rawTier = (aggRow.alternativeTier || "").toLowerCase().trim();
				let tier: TierKey | "unclassified";
				if (rawTier === "premium" || rawTier === "vip") {
					tier = "premium";
				} else if (
					rawTier === "basic" ||
					rawTier === "economy" ||
					rawTier === "compromise"
				) {
					tier = "basic";
				} else if (
					rawTier === "optimum" ||
					rawTier === "optimal" ||
					rawTier === "standard"
				) {
					tier = "optimum";
				} else {
					tier = "unclassified";
				}

				totalPlansCount += rowCount;
				const isAccepted =
					aggRow.status === "Approved" ||
					aggRow.status === "Active" ||
					aggRow.status === "Completed";
				if (tier === "unclassified") {
					if (isAccepted) unclassifiedAcceptedCount += rowCount;
					continue;
				}
				tierGroups[tier].totalPlans += rowCount;
				if (isAccepted) {
					tierGroups[tier].acceptedPlans += rowCount;
					tierGroups[tier].totalKopecksBig += priceKopBig;
					const safeTierKop = requireSafeKopecksNumber(
						tierGroups[tier].totalKopecksBig,
						`dashboard.tier.${tier}.totalKopecks`,
					);
					tierGroups[tier].totalKopecks = safeTierKop;
					tierGroups[tier].totalRub = kopecksToRubles(safeTierKop);
				}
			}

			const acceptedPlansCount =
				Object.values(tierGroups).reduce((s, g) => s + g.acceptedPlans, 0) +
				unclassifiedAcceptedCount;
			const overallAcceptancePercent =
				totalPlansCount > 0
					? Math.round((acceptedPlansCount / totalPlansCount) * 100)
					: null;
			const consultationToPlanConversionPercent =
				totalConsultations > 0
					? Math.min(
							100,
							Math.round((acceptedPlansCount / totalConsultations) * 100),
						)
					: null;

			const tierAcceptance = {
				totalConsultations,
				consultationToPlanConversionPercent,
				totalPlansCount,
				acceptedPlansCount,
				unclassifiedPlansCount:
					totalPlansCount -
					Object.values(tierGroups).reduce((s, g) => s + g.totalPlans, 0),
				overallAcceptancePercent,
				tiers: (["basic", "optimum", "premium"] as const).map((key) => {
					const group = tierGroups[key];
					const acceptanceRatePercent =
						group.totalPlans > 0
							? Math.round((group.acceptedPlans / group.totalPlans) * 100)
							: null;
					return {
						tier: key,
						label: group.label,
						totalPlans: group.totalPlans,
						acceptedPlans: group.acceptedPlans,
						acceptanceRatePercent,
						totalKopecks: group.totalKopecks,
						totalRub: group.totalRub,
					};
				}),
			};

			// 6. No-Show & Cancellation Heatmap
			const noShowHeatmap = await calculateNoShowHeatmap(
				orgId,
				startDate,
				cohortZone,
				tx,
				effectiveEndDate,
				undefined,
				branchId,
			);

			const totalPayingPatients = Number(payingPatientRow?.count ?? 0);
			const repeatCount = Number(repeatPayingPatientRow?.count ?? 0);
			const primaryCount = Math.max(0, totalPayingPatients - repeatCount);
			const totalRegisteredPatients = Number(patientCountRow?.count ?? 0);
			const parseRevKop = (raw: number | bigint | string | null | undefined, field: string): number =>
				raw == null ? 0 : requireSafeKopecksNumber(parseStrictBigIntKopecks(raw, field), field);
			const totalRevenueKopecks = parseRevKop(revenueRow?.totalKopecks, "dashboard.totalRevenueKopecks");
			const cashKopecks = parseRevKop(revenueRow?.cashKopecks, "dashboard.cashKopecks");
			const cardKopecks = parseRevKop(revenueRow?.cardKopecks, "dashboard.cardKopecks");
			const advanceKopecks = parseRevKop(revenueRow?.advanceKopecks, "dashboard.advanceKopecks");
			const sbpKopecks = parseRevKop(revenueRow?.sbpKopecks, "dashboard.sbpKopecks");
			const bankTransferKopecks = parseRevKop(revenueRow?.bankTransferKopecks, "dashboard.bankTransferKopecks");
			const cashlessKopecks = bankTransferKopecks;
			const insuranceKopecks = parseRevKop(revenueRow?.insuranceKopecks, "dashboard.insuranceKopecks");

			const avgCheckKopecks =
				totalPayingPatients > 0 && totalRevenueKopecks !== 0
					? Math.round(totalRevenueKopecks / totalPayingPatients)
					: 0;
			const avgChk = kopecksToRubles(avgCheckKopecks);

				return {
					kpis: {
						totalPatients: totalRegisteredPatients,
						totalRevenue: kopecksToRubles(totalRevenueKopecks),
						totalRevenueKopecks,
						cashRevenue: kopecksToRubles(cashKopecks),
						cashKopecks,
						cardRevenue: kopecksToRubles(cardKopecks),
						cardKopecks,
						cashlessRevenue: kopecksToRubles(cashlessKopecks),
						cashlessKopecks,
						advanceRevenue: kopecksToRubles(advanceKopecks),
						advanceKopecks,
						sbpRevenue: kopecksToRubles(sbpKopecks),
						sbpKopecks,
						bankTransferRevenue: kopecksToRubles(bankTransferKopecks),
						bankTransferKopecks,
						insuranceRevenue: kopecksToRubles(insuranceKopecks),
						insuranceKopecks,
						bonusRevenue: 0,
						totalAppointments: Number(apptCountRow?.count ?? 0),
						avgRevenuePerPatient: avgChk,
						averageCheck: avgChk,
						averageCheckKopecks: avgCheckKopecks,
						primaryPatientsCount: primaryCount,
						repeatPatientsCount: repeatCount,
						chairOccupancyRatePercent: chairOccupancyRate,
					},
					cohortLtvJson,
					planFunnelJson,
					chairUtilizationJson,
					doctorProfitabilityJson,
					tierAcceptance,
					noShowHeatmap,
					// Явный признак пустого периода, чтобы интерфейс отличал "нет данных"
					// от "все показатели равны нулю".
					isEmpty:
						!cohortLtvJson.length &&
						!planFunnelJson.length &&
						!chairUtilizationJson.length &&
						!doctorProfitabilityJson.length &&
						totalPlansCount === 0 &&
						noShowHeatmap.totalCancelled === 0 &&
						noShowHeatmap.totalNoShow === 0 &&
						totalRevenueKopecks === 0 &&
						Number(apptCountRow?.count ?? 0) === 0,
				};
			})();

			return { success: true, data };
			} catch (e) {
				if (e instanceof RangeError) throw e;
				request.log.error({ err: e }, "Не удалось построить аналитику");
				return reply.code(503).send({
					success: false,
					error: "AnalyticsUnavailable",
					message:
						"Не удалось построить аналитику. Данные не потеряны, повторите позже.",
				});
			}
		},
	});
}
