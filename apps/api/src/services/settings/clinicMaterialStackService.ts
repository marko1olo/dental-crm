import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	clinicMaterialStackSchema,
	type ClinicMaterialStack,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { clinicSettingsV2, clinics } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveEffectiveSettings } from "./clinicSettingsEngine.js";

const logger = createApiLogger("clinicMaterialStackService");

export interface ClinicMaterialStackLayers {
	readonly orgStack: ClinicMaterialStack | null;
	readonly branchStack: ClinicMaterialStack | null;
}

function parseStoredMaterialStack(
	raw: unknown,
	scopeType: "org" | "branch",
	organizationId: string,
	scopeId: string,
): ClinicMaterialStack | null {
	if (raw === null || raw === undefined) {
		return null;
	}
	const parsed = clinicMaterialStackSchema.safeParse(raw);
	if (!parsed.success) {
		logger.warn(
			{
				organizationId,
				scopeType,
				scopeId,
				settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY,
				issuesCount: parsed.error.issues.length,
				firstIssue: parsed.error.issues[0]?.message ?? "invalid_json",
			},
			"[clinicMaterialStackService] Invalid clinic material stack JSON in clinic_settings_v2; falling back to null",
		);
		return null;
	}
	return Object.keys(parsed.data).length > 0 ? parsed.data : null;
}

/**
 * Читает слои рабочего стека материалов (`org` + опционально `branch`) из существующей
 * `clinic_settings_v2` строго внутри переданной транзакции `tx` (под PG18 `FORCE RLS`).
 *
 * Fail-closed по филиалам: если `clinicId` передан, проверяется принадлежность к `organizationId`;
 * чужой или несуществующий филиал игнорируется с warning-логом и не отдаёт чужие данные.
 * При повреждённом JSON в `clinic_settings_v2` логирует warning и возвращает `null`, не роняя вызов.
 */
export async function readClinicMaterialStackLayers(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | null | undefined,
): Promise<ClinicMaterialStackLayers> {
	try {
		const trimmedClinicId = typeof clinicId === "string" ? clinicId.trim() : "";
		let verifiedBranchId: string | null = null;

		if (trimmedClinicId.length > 0) {
			const [clinicRow] = await tx
				.select({ id: clinics.id })
				.from(clinics)
				.where(
					and(
						eq(clinics.id, trimmedClinicId),
						eq(clinics.organizationId, organizationId),
					),
				)
				.limit(1);
			if (clinicRow) {
				verifiedBranchId = clinicRow.id;
			} else {
				logger.warn(
					{ organizationId, clinicId: trimmedClinicId },
					"[clinicMaterialStackService] Branch does not belong to organization; ignoring branch override",
				);
			}
		}

		const scopeIds = verifiedBranchId
			? [organizationId, verifiedBranchId]
			: [organizationId];

		const rows = await tx
			.select({
				scopeType: clinicSettingsV2.scopeType,
				scopeId: clinicSettingsV2.scopeId,
				valueJson: clinicSettingsV2.valueJson,
			})
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, organizationId),
					eq(clinicSettingsV2.settingKey, CLINIC_MATERIAL_STACK_SETTING_KEY),
					inArray(clinicSettingsV2.scopeId, scopeIds),
				),
			);

		let orgStack: ClinicMaterialStack | null = null;
		let branchStack: ClinicMaterialStack | null = null;

		for (const row of rows) {
			if (row.scopeType === "org" && row.scopeId === organizationId) {
				orgStack = parseStoredMaterialStack(
					row.valueJson,
					"org",
					organizationId,
					row.scopeId,
				);
			} else if (
				verifiedBranchId &&
				row.scopeType === "branch" &&
				row.scopeId === verifiedBranchId
			) {
				branchStack = parseStoredMaterialStack(
					row.valueJson,
					"branch",
					organizationId,
					row.scopeId,
				);
			}
		}

		return { orgStack, branchStack };
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId, clinicId: clinicId ?? null },
			"[clinicMaterialStackService] Failed reading clinic material stack from clinic_settings_v2; falling back to null",
		);
		return { orgStack: null, branchStack: null };
	}
}

/**
 * Читает эффективный стек материалов через существующий SSOT `resolveEffectiveSettings`
 * (приоритет `branch -> org`, без создания второго settings-клиента).
 */
export async function readClinicMaterialStack(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | null | undefined,
): Promise<ClinicMaterialStack | null> {
	try {
		const trimmedClinicId = typeof clinicId === "string" ? clinicId.trim() : "";
		let verifiedBranchId: string | undefined;

		if (trimmedClinicId.length > 0) {
			const [clinicRow] = await tx
				.select({ id: clinics.id })
				.from(clinics)
				.where(
					and(
						eq(clinics.id, trimmedClinicId),
						eq(clinics.organizationId, organizationId),
					),
				)
				.limit(1);
			if (clinicRow) {
				verifiedBranchId = clinicRow.id;
			} else {
				logger.warn(
					{ organizationId, clinicId: trimmedClinicId },
					"[clinicMaterialStackService] Branch does not belong to organization; ignoring branch override",
				);
			}
		}

		const resolvedMap = await resolveEffectiveSettings(organizationId, {
			keys: [CLINIC_MATERIAL_STACK_SETTING_KEY],
			...(verifiedBranchId ? { branchId: verifiedBranchId } : {}),
			tx,
		});
		const entry = resolvedMap[CLINIC_MATERIAL_STACK_SETTING_KEY];
		if (!entry || entry.effectiveScope === "default") {
			return null;
		}
		const scopeType: "org" | "branch" =
			entry.effectiveScope === "branch" ? "branch" : "org";
		return parseStoredMaterialStack(
			entry.value,
			scopeType,
			organizationId,
			entry.effectiveScopeId ?? organizationId,
		);
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId, clinicId: clinicId ?? null },
			"[clinicMaterialStackService] Failed resolving clinic material stack; falling back to null",
		);
		return null;
	}
}
