import { kopecksToRubles, parseStrictFiniteNumber } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import { withTenantWriteCtx, type TenantDb } from "../db/rls.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../db/paymentRefundSql.js";
import {
	biAnalyticsSnapshots,
	patients,
	payments,
	treatmentPlans,
} from "../db/schema.js";
import { isNotSandboxPaymentSql } from "../services/finance/trainingSandboxIsolation.js";
// Ветви воронки планов лечения выводятся из перечисления базы ОДНИМ местом на
// проект. Своя карта состояний здесь и была дефектом: она разошлась с `pg_enum`
// и по регистру, и по составу, а воронка показывала нули при любом числе планов.
import { buildPlanFunnel } from "../services/biAnalyticsWorker.js";
// Пояс клиники берётся ОДНИМ домом на проект — из отчётов руководителя. Своя
// копия `clinicTimeZone` здесь стала бы вторым источником истины о поясе, а из
// этой болезни в проекте уже выросли четыре разных расчёта долга.
import {
	clinicTimeZone,
	inClinicZone,
	postgresKnowsTimeZone,
} from "../services/reports/managerReports.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const analyticsLogger = createApiLogger("cron-analytics");

export interface CohortLtvQueryRow extends Record<string, unknown> {
	readonly cohort: string | null;
	readonly month_1_revenue: string | number | null;
	readonly month_12_revenue: string | number | null;
}

export interface ChairUsageQueryRow extends Record<string, unknown> {
	readonly name: string | null;
	readonly appointment_count: string | number | null;
}

/**
 * Сырая строка запроса прибыльности. Числа объявлены `string | number`, потому
 * что драйвер отдаёт их по-разному, и тип, обещающий `number`, был бы ложью:
 *
 *  - `COUNT(*)` — это bigint, а int8 в db/moneyTypeParsers.ts сознательно не
 *    разбирается, поэтому счётчики приходят строками. Проверено на живой базе:
 *    `total_appointments: "15"`, `completed_appointments: "8"`.
 *  - `SUM(numeric)` проходит через parseNumericMoney и обычно приходит числом,
 *    но при точности, которой числу JavaScript не хватает, остаётся строкой.
 */
export interface DoctorProfitabilityQueryRow extends Record<string, unknown> {
	readonly name: string | null;
	readonly revenue: string | number | null;
	readonly total_appointments: string | number | null;
	readonly completed_appointments: string | number | null;
}

/**
 * Строка «эффективности врача» в том виде, в каком она ложится в
 * bi_analytics_snapshots.doctor_profitability_json и доезжает до экрана
 * аналитики. `margin` и `completionRate` — `number | null`: null означает
 * «считать не из чего», и интерфейс печатает на его месте прочерк
 * (pages/analyticsDoctorMetrics.ts:154-159).
 */
export interface DoctorProfitabilitySnapshotRow {
	readonly name: string;
	readonly revenue: number;
	readonly margin: number | null;
	readonly completionRate: number | null;
}

/** Число из того, что вернул драйвер: строка, число или null. */
function toCount(value: string | number | null | undefined): number {
	return parseStrictFiniteNumber(value) ?? 0;
}

/**
 * Сборка строки прибыльности врача. Вынесена из запроса отдельно, чтобы её
 * можно было проверить обычным node:test без базы — тем же приёмом, что и
 * `doctorProfitabilityRow` в services/biAnalyticsWorker.ts.
 *
 * СЕБЕСТОИМОСТИ В СИСТЕМЕ НЕТ, ПОЭТОМУ ПРИБЫЛИ НЕТ. Здесь стояло
 * `margin: Number(row.revenue) * 0.4` с подписью «Simplified margin heuristic»:
 * сорок процентов выручки объявлялись прибылью врача и уходили в
 * bi_analytics_snapshots — ту же таблицу и ту же форму, что читает экран
 * аналитики. Число выглядело расчётом, расчётом не являясь.
 *
 * Посчитать маржу честно не из чего: на 2026-07-28 в базе пусты все источники
 * затрат — inventory_transactions, inventory_items, procedure_material_rules,
 * doctor_commissions, pricelist_doctor_payrolls (по нулю строк в каждой).
 * Подставить ноль вместо неизвестной себестоимости нельзя: тогда прибылью
 * объявляется вся выручка целиком — ложь крупнее прежней. То же решение уже
 * принято на живом маршруте routes/analytics.ts:127-132.
 *
 * Успешность, в отличие от маржи, измерима: статусы приёмов в базе есть.
 * Здесь стояла константа `85`. Единица — процентные пункты (85 означает 85 %),
 * как того требует `formatCompletionRate`
 * (pages/analyticsDoctorMetrics.ts:117-118); доля 0..1 из
 * services/reports/managerReports.ts:255 — другой контракт, сюда не годится.
 * Округление не делаем: это задача отображения, оно там и живёт.
 */
export function buildDoctorProfitabilityRow(
	row: DoctorProfitabilityQueryRow,
): DoctorProfitabilitySnapshotRow {
	// Приёмов у врача может не быть вовсе — тогда делить не на что. Ноль здесь
	// был бы утверждением «врач не завершил ни одного приёма», а это разные
	// вещи: нечего считать ≠ посчитали и вышел ноль.
	const totalAppointments = toCount(row.total_appointments);
	const completedAppointments = toCount(row.completed_appointments);

	return {
		name: row.name ?? "Врач не указан",
		revenue: toCount(row.revenue),
		margin: null,
		completionRate:
			totalAppointments > 0
				? (completedAppointments / totalAppointments) * 100
				: null,
	};
}

export async function runBiAnalyticsAggregation(orgId: string, executor?: TenantDb) {
	try {
		const runAggregation = async (tx: TenantDb) => {
			analyticsLogger.info(
				{ organizationId: orgId },
				"[BI Analytics] Starting aggregation for organization",
			);

			/*
			 * МЕСЯЦ КОГОРТЫ СЧИТАЛСЯ В ПОЯСЕ СЕССИИ POSTGRESQL, А НЕ КЛИНИКИ.
			 *
			 * `to_char(created_at, 'YYYY-MM')` для колонки с часовым поясом печатает
			 * месяц по поясу СЕССИИ. У всех российских поясов смещение положительное,
			 * поэтому день в поясе сессии ОТСТАЁТ от местного каждую ночь: в Самаре
			 * (пояс клиники по умолчанию в схеме) до 04:00, на Камчатке половину
			 * суток. Пациент, зарегистрированный вечером последнего дня месяца,
			 * попадал в когорту СЛЕДУЮЩЕГО месяца и оставался там навсегда: когорта
			 * присваивается один раз, по дате регистрации.
			 *
			 * ИЗМЕРЕНО на живой базе: момент 30 июня 2026 23:30 по часам клиники
			 * (Europe/Moscow) при поясе сессии Europe/Samara даёт когорту 2026-07, в
			 * поясе клиники — 2026-06. Владелец сравнивает когорты и по ним решает,
			 * какая реклама сработала; сдвинутый пациент уносит свою выручку в чужой
			 * месяц, и ошибаются оба месяца сразу.
			 *
			 * ПОЯС ЗДЕСЬ ЕСТЬ ОТКУДА ВЗЯТЬ, и это проверено: `orgId` — аргумент этой
			 * функции, поэтому фоновая задача знает своего арендатора. Подставлять
			 * московский за клинику было бы нельзя: в схеме пояс по умолчанию
			 * Europe/Samara. Если пояс всё-таки не определён — это «неизвестно», и
			 * поведение остаётся прежним, месяц режется в поясе сессии, как до
			 * правки.
			 *
			 * Приведение делается только к поясу, который PostgreSQL знает: иначе
			 * `AT TIME ZONE` бросает 22023 и агрегация валится в catch, оставляя
			 * снимок ненаписанным.
			 */
			const cohortZone = await postgresKnowsTimeZone(
				await clinicTimeZone(orgId, tx),
				tx,
			);
			const cohortMonth = sql`to_char(date_trunc('month', ${inClinicZone(sql.raw("p.created_at"), cohortZone)}), 'YYYY-MM')`;

			// 1. Cohort LTV (Real PG18 aggregation over signed net `payments` flow)
			// Table alias MUST stay "payments" because paymentSignedFlowKopecksSql()
			// and isNotSandboxPaymentSql() reference "payments".*
			const rawLtv = await tx.execute<CohortLtvQueryRow>(sql`
				WITH cohorts AS (
					SELECT
						p.id AS patient_id,
						${cohortMonth} AS cohort
					FROM patients p
					WHERE p.organization_id = ${orgId}
						AND p.is_training_sandbox = false
				),
				revenues AS (
					SELECT
						"payments".patient_id,
						${paymentSignedFlowKopecksSql()} AS signed_flow_kopecks,
						EXTRACT(day FROM (COALESCE("payments".paid_at, "payments".created_at) - p.created_at)) AS days_since_registration
					FROM payments "payments"
					JOIN patients p
						ON p.id = "payments".patient_id
						AND p.organization_id = ${orgId}
						AND p.is_training_sandbox = false
					WHERE "payments".organization_id = ${orgId}
						AND "payments".status IN ('paid', 'refunded')
						AND ${isNotSandboxPaymentSql()}
						AND ${isNotVoidedOrCancelledInvoicePaymentSql(orgId)}
				)
				SELECT
					c.cohort,
					COALESCE(SUM(CASE WHEN r.days_since_registration <= 30 THEN r.signed_flow_kopecks ELSE 0 END), 0)::bigint AS month_1_revenue,
					COALESCE(SUM(CASE WHEN r.days_since_registration <= 365 THEN r.signed_flow_kopecks ELSE 0 END), 0)::bigint AS month_12_revenue
				FROM cohorts c
				LEFT JOIN revenues r ON c.patient_id = r.patient_id
				GROUP BY c.cohort
				ORDER BY c.cohort DESC
				LIMIT 6
			`);

			const cohortLtvJson = rawLtv.rows.map((row) => ({
				cohort: row.cohort ?? "",
				"Month 1": kopecksToRubles(toCount(row.month_1_revenue)),
				"Month 12": kopecksToRubles(toCount(row.month_12_revenue)),
			}));

			// 2. Treatment Plan Funnel (Real Implementation)
			const planCounts = await tx
				.select({
					status: treatmentPlans.status,
					count: sql<number>`count(*)::int`,
				})
				.from(treatmentPlans)
				.innerJoin(patients, eq(treatmentPlans.patientId, patients.id))
				.where(eq(patients.organizationId, orgId))
				.groupBy(treatmentPlans.status);

			/*
			 * ВОРОНКА ПОКАЗЫВАЛА НУЛИ ПРИ ЛЮБОМ ЧИСЛЕ ПЛАНОВ.
			 *
			 * Здесь стояла своя карта состояний со СТРОЧНЫМИ ключами
			 * (`{ draft, proposed, approved, active, completed }`) и отбор
			 * `if (p.status in funnelMap) funnelMap[p.status] = p.count`. Перечисление
			 * `treatment_plan_status` в базе — `Draft, Active, Approved, Completed,
			 * Rejected` С БОЛЬШОЙ БУКВЫ, поэтому условие не выполнялось НИ ДЛЯ ОДНОГО
			 * статуса. ЗАМЕРЕНО на живой базе: 15 планов дали пять нулей.
			 *
			 * И карта расходилась с базой в обе стороны: `proposed` в перечислении нет
			 * вовсе, а `Rejected` — есть, и воронка его не знала, то есть отказы
			 * пациентов от смет в отчёт не попадали никогда.
			 *
			 * Второго списка состояний больше нет: `buildPlanFunnel` выводит ветви из
			 * самого перечисления (`treatmentPlanStatus.enumValues`) и служит обоим
			 * писателям колонки `plan_funnel_json` — этому и
			 * `services/biAnalyticsWorker.ts`. Список, который приходилось бы держать
			 * вторым, разошёлся бы снова.
			 */
			const planFunnelJson = buildPlanFunnel(planCounts);

			// 3. Chair Utilization Rate (Real Implementation)
			const chairUsage = await tx.execute<ChairUsageQueryRow>(sql`
				SELECT
					c.name,
					COUNT(a.id) AS appointment_count
				FROM chairs c
				LEFT JOIN appointments a ON a.chair_id = c.id
					AND a.organization_id = ${orgId}
					AND a.is_training_sandbox = false
					AND a.starts_at > NOW() - INTERVAL '30 days'
				WHERE c.organization_id = ${orgId}
				GROUP BY c.id, c.name
			`);

			const colors = ["#14b8a6", "#3b82f6", "#8b5cf6", "#f59e0b", "#ef4444"];
			const chairUtilizationJson = chairUsage.rows.map(
				(row, idx) => ({
					name: row.name ?? "Без названия",
					value: Number(row.appointment_count ?? 0),
					fill: colors[idx % colors.length] ?? "#14b8a6",
				}),
			);

			// 4. Doctor Profitability (Real signed net `payments` flow with COALESCE(invoice_id, document_id) attribution)
			//
			// ВЫРУЧКА и УСПЕШНОСТЬ СЧИТАЮТСЯ ПО РАЗНЫМ МНОЖЕСТВАМ ПРИЁМОВ, поэтому здесь
			// два отдельных CTE, а не один JOIN. Outer invoice join uses alias `pi_link`
			// so it cannot collide with `pi` inside isNotVoidedOrCancelledInvoicePaymentSql().
			// Table alias in doctor_revenue MUST stay "payments".
			const doctorProf = await tx.execute<DoctorProfitabilityQueryRow>(sql`
				WITH doctor_revenue AS (
					SELECT
						a.doctor_user_id AS doctor_id,
						COALESCE(SUM(${paymentSignedFlowKopecksSql()}), 0)::bigint AS revenue
					FROM payments "payments"
					LEFT JOIN patient_invoices pi_link
						ON pi_link.id = COALESCE("payments".invoice_id, "payments".document_id)
						AND pi_link.organization_id = ${orgId}
						AND "payments".visit_id IS NULL
					JOIN visits v
						ON v.id = COALESCE("payments".visit_id, pi_link.visit_id)
						AND v.organization_id = ${orgId}
						AND v.is_training_sandbox = false
					JOIN appointments a
						ON a.id = v.appointment_id
						AND a.organization_id = ${orgId}
						AND a.is_training_sandbox = false
					WHERE "payments".organization_id = ${orgId}
						AND "payments".status IN ('paid', 'refunded')
						AND ${isNotSandboxPaymentSql()}
						AND ${isNotVoidedOrCancelledInvoicePaymentSql(orgId)}
						AND a.doctor_user_id IS NOT NULL
					GROUP BY a.doctor_user_id
				),
				doctor_appointments AS (
					SELECT
						a.doctor_user_id AS doctor_id,
						COUNT(*) AS total_count,
						COUNT(*) FILTER (WHERE a.status = 'completed') AS completed_count
					FROM appointments a
					WHERE a.organization_id = ${orgId}
						AND a.is_training_sandbox = false
						AND a.doctor_user_id IS NOT NULL
					GROUP BY a.doctor_user_id
				)
				SELECT
					u.full_name AS name,
					COALESCE(r.revenue, 0)::bigint AS revenue,
					ap.total_count AS total_appointments,
					ap.completed_count AS completed_appointments
				FROM users u
				LEFT JOIN doctor_revenue r ON r.doctor_id = u.id
				LEFT JOIN doctor_appointments ap ON ap.doctor_id = u.id
				WHERE u.organization_id = ${orgId}
					AND (r.revenue IS NOT NULL OR ap.total_count IS NOT NULL)
				ORDER BY revenue DESC
				LIMIT 5
			`);

			const doctorProfitabilityJson = doctorProf.rows.map((row) =>
				buildDoctorProfitabilityRow({
					...row,
					revenue: kopecksToRubles(toCount(row.revenue)),
				}),
			);

			// Insert new snapshot
			await tx.insert(biAnalyticsSnapshots).values({
				organizationId: orgId,
				snapshotDate: new Date(),
				cohortLtvJson: cohortLtvJson.length ? cohortLtvJson : [],
				planFunnelJson,
				chairUtilizationJson: chairUtilizationJson.length
					? chairUtilizationJson
					: [],
				doctorProfitabilityJson: doctorProfitabilityJson.length
					? doctorProfitabilityJson
					: [],
			});

			analyticsLogger.info(
				{ organizationId: orgId },
				"[BI Analytics] Snapshot generated successfully for organization",
			);
		};

		return executor ? await runAggregation(executor) : await withTenantWriteCtx(orgId, runAggregation);
	} catch (err: unknown) {
		analyticsLogger.error(
			{ err: safeLogError(err), organizationId: orgId },
			"[BI Analytics] Failed to run aggregation for organization",
		);
		throw err;
	}
}
