import { sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { biAnalyticsSnapshots } from "../../db/schema.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import {
	computeCohortLtvAll,
	computeDoctorProfitabilityAll,
} from "./biAnalyticsCohorts.js";
import {
	computeChairUtilizationAll,
	computePlanFunnelAll,
} from "./biAnalyticsEngine.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("biAnalyticsSnapshots");

export const DEFAULT_BI_SNAPSHOT_ACTIVE_WINDOW_DAYS = 90;
export const DEFAULT_BI_SNAPSHOT_MIN_AGE_MS = 50 * 60_000;
export const DEFAULT_BI_SNAPSHOT_MAX_ORGS_PER_TICK = 100;
export const DEFAULT_BI_SNAPSHOT_TICK_BUDGET_MS = 120_000;

export interface BiAnalyticsSnapshotOptions {
	readonly activeWindowDays?: number | undefined;
	readonly minSnapshotAgeMs?: number | undefined;
	readonly maxOrgsPerTick?: number | undefined;
	readonly tickBudgetMs?: number | undefined;
	readonly now?: Date | undefined;
	readonly shouldStop?: (() => boolean) | undefined;
}

/**
 * Итог прогона снимков аналитики.
 */
export interface BiAnalyticsSnapshotRun {
	/** Сколько организаций было отобрано для расчёта на этом тике. */
	readonly organizations: number;
	/** Сколько снимков действительно записано. */
	readonly succeeded: number;
	/** Организации, чей снимок НЕ записан. Пустой список — полный успех. */
	readonly failed: readonly string[];
	/** Есть ещё организации за пределами `maxOrgsPerTick`. */
	readonly truncated?: boolean | undefined;
	/** Цикл остановлен по истечении `tickBudgetMs`. */
	readonly stoppedByBudget?: boolean | undefined;
	/** Цикл остановлен по сигналу `shouldStop`. */
	readonly stoppedBySignal?: boolean | undefined;
}

function clampNonNegativeInt(
	raw: number | undefined,
	fallback: number,
	max: number,
): number {
	if (raw === undefined || !Number.isFinite(raw)) return fallback;
	return Math.max(0, Math.min(max, Math.trunc(raw)));
}

/**
 * Отбирает только организации со свежей не-sandbox клинической/финансовой активностью,
 * у которых ещё нет снимка либо появились новые/обновлённые данные после последнего снимка.
 * Возвращает только UUID организаций (0 ПДн) через SSOT `withCrossTenantInfra`.
 */
export async function listOrganizationsNeedingBiSnapshot(
	options: BiAnalyticsSnapshotOptions = {},
): Promise<{ readonly orgIds: string[]; readonly truncated: boolean }> {
	const now = options.now ?? new Date();
	const activeWindowDays = clampNonNegativeInt(
		options.activeWindowDays,
		DEFAULT_BI_SNAPSHOT_ACTIVE_WINDOW_DAYS,
		3650,
	);
	const minSnapshotAgeMs = clampNonNegativeInt(
		options.minSnapshotAgeMs,
		DEFAULT_BI_SNAPSHOT_MIN_AGE_MS,
		30 * 86_400_000,
	);
	const maxOrgsPerTick = clampNonNegativeInt(
		options.maxOrgsPerTick,
		DEFAULT_BI_SNAPSHOT_MAX_ORGS_PER_TICK,
		5000,
	);
	if (maxOrgsPerTick === 0) {
		return { orgIds: [], truncated: false };
	}

	const activeCutoffIso = new Date(
		now.getTime() - activeWindowDays * 86_400_000,
	).toISOString();
	const minSnapshotCutoffIso = new Date(
		now.getTime() - minSnapshotAgeMs,
	).toISOString();
	const fetchLimit = maxOrgsPerTick + 1;

	const rows = await withCrossTenantInfra(async (tx) => {
		const res = await tx.execute<{ id: string }>(sql`
			SELECT o.id::text AS id
			FROM organizations o
			LEFT JOIN LATERAL (
				SELECT max(s.snapshot_date) AS last_snapshot_date
				FROM bi_analytics_snapshots s
				WHERE s.organization_id = o.id
			) ls ON true
			WHERE (
				EXISTS (
					SELECT 1
					FROM patients p
					WHERE p.organization_id = o.id
						AND p.is_training_sandbox = false
						AND GREATEST(p.created_at, p.updated_at) >= ${activeCutoffIso}::timestamptz
				)
				OR EXISTS (
					SELECT 1
					FROM appointments a
					WHERE a.organization_id = o.id
						AND a.is_training_sandbox = false
						AND GREATEST(a.created_at, a.updated_at) >= ${activeCutoffIso}::timestamptz
						AND (
							a.patient_id IS NULL
							OR NOT EXISTS (
								SELECT 1 FROM patients p_sb
								WHERE p_sb.id = a.patient_id AND p_sb.is_training_sandbox = true
							)
						)
				)
				OR EXISTS (
					SELECT 1
					FROM payments pay
					WHERE pay.organization_id = o.id
						AND pay.status IN ('paid', 'refunded')
						AND GREATEST(COALESCE(pay.paid_at, pay.created_at), pay.updated_at) >= ${activeCutoffIso}::timestamptz
						AND NOT EXISTS (
							SELECT 1 FROM patients p_sb
							WHERE p_sb.id = pay.patient_id AND p_sb.is_training_sandbox = true
						)
						AND (
							pay.visit_id IS NULL
							OR NOT EXISTS (
								SELECT 1 FROM visits v_sb
								WHERE v_sb.id = pay.visit_id AND v_sb.is_training_sandbox = true
							)
						)
						AND (
							pay.invoice_id IS NULL
							OR NOT EXISTS (
								SELECT 1 FROM patient_invoices pi_sb
								WHERE pi_sb.id = pay.invoice_id AND pi_sb.is_training_sandbox = true
							)
						)
						AND (
							pay.document_id IS NULL
							OR NOT EXISTS (
								SELECT 1 FROM patient_invoices pi_sb2
								WHERE pi_sb2.id = pay.document_id AND pi_sb2.is_training_sandbox = true
							)
						)
				)
				OR EXISTS (
					SELECT 1
					FROM treatment_plans tp
					WHERE tp.organization_id = o.id
						AND GREATEST(tp.created_at, tp.updated_at) >= ${activeCutoffIso}::timestamptz
						AND NOT EXISTS (
							SELECT 1 FROM patients p_sb
							WHERE p_sb.id = tp.patient_id AND p_sb.is_training_sandbox = true
						)
				)
			)
			AND (
				ls.last_snapshot_date IS NULL
				OR (
					ls.last_snapshot_date <= ${minSnapshotCutoffIso}::timestamptz
					AND (
						EXISTS (
							SELECT 1
							FROM patients p
							WHERE p.organization_id = o.id
								AND p.is_training_sandbox = false
								AND GREATEST(p.created_at, p.updated_at) > ls.last_snapshot_date
						)
						OR EXISTS (
							SELECT 1
							FROM appointments a
							WHERE a.organization_id = o.id
								AND a.is_training_sandbox = false
								AND GREATEST(a.created_at, a.updated_at) > ls.last_snapshot_date
								AND (
									a.patient_id IS NULL
									OR NOT EXISTS (
										SELECT 1 FROM patients p_sb
										WHERE p_sb.id = a.patient_id AND p_sb.is_training_sandbox = true
									)
								)
						)
						OR EXISTS (
							SELECT 1
							FROM payments pay
							WHERE pay.organization_id = o.id
								AND pay.status IN ('paid', 'refunded')
								AND GREATEST(COALESCE(pay.paid_at, pay.created_at), pay.updated_at) > ls.last_snapshot_date
								AND NOT EXISTS (
									SELECT 1 FROM patients p_sb
									WHERE p_sb.id = pay.patient_id AND p_sb.is_training_sandbox = true
								)
								AND (
									pay.visit_id IS NULL
									OR NOT EXISTS (
										SELECT 1 FROM visits v_sb
										WHERE v_sb.id = pay.visit_id AND v_sb.is_training_sandbox = true
									)
								)
								AND (
									pay.invoice_id IS NULL
									OR NOT EXISTS (
										SELECT 1 FROM patient_invoices pi_sb
										WHERE pi_sb.id = pay.invoice_id AND pi_sb.is_training_sandbox = true
									)
								)
								AND (
									pay.document_id IS NULL
									OR NOT EXISTS (
										SELECT 1 FROM patient_invoices pi_sb2
										WHERE pi_sb2.id = pay.document_id AND pi_sb2.is_training_sandbox = true
									)
								)
						)
						OR EXISTS (
							SELECT 1
							FROM treatment_plans tp
							WHERE tp.organization_id = o.id
								AND GREATEST(tp.created_at, tp.updated_at) > ls.last_snapshot_date
								AND NOT EXISTS (
									SELECT 1 FROM patients p_sb
									WHERE p_sb.id = tp.patient_id AND p_sb.is_training_sandbox = true
								)
						)
					)
				)
			)
			ORDER BY ls.last_snapshot_date ASC NULLS FIRST, o.created_at DESC, o.id ASC
			LIMIT ${fetchLimit}
		`);
		return res.rows;
	});

	const truncated = rows.length > maxOrgsPerTick;
	const orgIds = (truncated ? rows.slice(0, maxOrgsPerTick) : rows).map((r) => r.id);
	return { orgIds, truncated };
}

/**
 * Сбор и сохранение снапшотов BI-аналитики для всех подходящих или явно указанной организации.
 * При переданном `targetOrgId` фильтрация по активности/дельте намеренно отключается.
 * Сохранение выполняется в таблицу `bi_analytics_snapshots` с соблюдением
 * tenant-изоляции `withTenantWriteCtx`. Ошибки отдельных клиник логируются без
 * срыва выполнения для остальных.
 */
export async function computeBiAnalyticsSnapshots(
	targetOrgId?: string,
	options: BiAnalyticsSnapshotOptions = {},
): Promise<BiAnalyticsSnapshotRun> {
	try {
		const startedAtMs = Date.now();
		const tickBudgetMs = clampNonNegativeInt(
			options.tickBudgetMs,
			DEFAULT_BI_SNAPSHOT_TICK_BUDGET_MS,
			3_600_000,
		);
		let orgIds: string[];
		let truncated = false;
		if (targetOrgId) {
			orgIds = [targetOrgId];
		} else {
			const selection = await listOrganizationsNeedingBiSnapshot(options);
			orgIds = selection.orgIds;
			truncated = selection.truncated;
		}
		if (!orgIds.length) {
			return { organizations: 0, succeeded: 0, failed: [], truncated };
		}

		const snapshotDate = options.now ?? new Date();
		const failed: string[] = [];
		let succeeded = 0;
		let processed = 0;
		let stoppedByBudget = false;
		let stoppedBySignal = false;

		for (const orgId of orgIds) {
			if (options.shouldStop?.()) {
				stoppedBySignal = true;
				break;
			}
			if (processed > 0 && Date.now() - startedAtMs >= tickBudgetMs) {
				stoppedByBudget = true;
				break;
			}
			processed += 1;
			try {
				await withTenantWriteCtx(orgId, async (tx) => {
					const cohortLtvMap = await computeCohortLtvAll([orgId], tx);
					const planFunnelMap = await computePlanFunnelAll([orgId], tx);
					const chairUtilizationMap = await computeChairUtilizationAll([orgId], tx);
					const doctorProfitabilityMap = await computeDoctorProfitabilityAll([orgId], tx);

					const cohortLtvJson = cohortLtvMap.get(orgId) ?? [];
					const planFunnelJson = planFunnelMap.get(orgId) ?? [];
					const chairUtilizationJson = chairUtilizationMap.get(orgId) ?? [];
					const doctorProfitabilityJson =
						doctorProfitabilityMap.get(orgId) ?? [];

					await tx.insert(biAnalyticsSnapshots).values({
						organizationId: orgId,
						snapshotDate,
						cohortLtvJson,
						planFunnelJson,
						chairUtilizationJson,
						doctorProfitabilityJson,
					});

					logger.info({ orgId }, "Snapshot generated for org");
				});
				succeeded += 1;
			} catch (err) {
				failed.push(orgId);
				logger.error(
					{ err: safeLogError(err), orgId },
					"Error generating snapshot for organization",
				);
			}
		}

		if (truncated || stoppedByBudget || stoppedBySignal) {
			logger.warn(
				{
					selectedCount: orgIds.length,
					processed,
					succeeded,
					truncated,
					stoppedByBudget,
					stoppedBySignal,
					tickBudgetMs,
				},
				"Прогон BI-снимков ограничен бюджетом/лимитом или остановлен",
			);
		}

		if (failed.length > 0) {
			logger.error(
				{ failedCount: failed.length, totalCount: orgIds.length, failedOrgIds: failed },
				"Снимки не записаны у части организаций",
			);
		}

		return {
			organizations: orgIds.length,
			succeeded,
			failed,
			truncated,
			stoppedByBudget,
			stoppedBySignal,
		};
	} catch (err) {
		logger.error({ err: safeLogError(err) }, "Error generating snapshots");
		throw err;
	}
}
