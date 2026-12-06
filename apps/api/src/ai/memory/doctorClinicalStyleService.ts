import { and, eq, sql } from "drizzle-orm";
import type {
	DoctorClinicalStyleProfileDto,
	UpdateDoctorClinicalStyleProfileRequest,
} from "@dental/shared";
import {
	doctorClinicalStyleProfiles,
	type DoctorComboTriple,
	type DoctorDiaryBrevity,
	type DoctorDiaryTone,
	type DoctorPreferredTemplate,
} from "../../db/schema/v2v5ClinicalAiBrain.js";
import type { TenantDb } from "../../db/rls.js";

const MAX_STYLE_HINT_CHARS = 900;

interface ComboRow {
	diagnosis_code: string;
	service_code: string;
	service_title: string;
	usage_count: number;
}

interface SampleCountRow {
	visit_count: number;
}

export function formatDoctorStylePromptHint(profile: {
	diaryTone: DoctorDiaryTone;
	diaryBrevity: DoctorDiaryBrevity;
	preferredAnesthesiaCode: string | null;
	preferredCompositeBrand: string | null;
	preferredImplantSystem: string | null;
	topComboTriples: readonly DoctorComboTriple[];
	learnedSummaryText: string;
}): string {
	const parts: string[] = [];
	const toneLabel =
		profile.diaryTone === "detailed_academic"
			? "подробный академический клинический дневник"
			: profile.diaryTone === "patient_friendly"
				? "понятный и бережный стиль формулировок"
				: "лаконичный структурированный клинический стиль";
	const brevityLabel =
		profile.diaryBrevity === "terse"
			? "предельно кратко (тезисы)"
			: profile.diaryBrevity === "extended"
				? "развёрнутое описание статуса"
				: "стандартная полнота записей";
	parts.push(`Стиль записей врача: ${toneLabel}, ${brevityLabel}.`);

	if (profile.preferredAnesthesiaCode) {
		parts.push(`Предпочитаемая анестезия по опыту: ${profile.preferredAnesthesiaCode}.`);
	}
	if (profile.preferredCompositeBrand) {
		parts.push(`Привычный пломбировочный материал: ${profile.preferredCompositeBrand}.`);
	}
	if (profile.preferredImplantSystem) {
		parts.push(`Базовая имплантационная система: ${profile.preferredImplantSystem}.`);
	}
	if (profile.topComboTriples.length > 0) {
		const top = profile.topComboTriples
			.slice(0, 5)
			.map((t) => `${t.diagnosisCode || "без МКБ"} → ${t.serviceTitle} (${t.usageCount}×)`)
			.join("; ");
		parts.push(`Частые связки (диагноз → процедура): ${top}.`);
	}
	if (profile.learnedSummaryText.trim().length > 0) {
		parts.push(`Особые предпочтения врача: ${profile.learnedSummaryText.trim()}`);
	}

	const combined = parts.join(" ");
	if (combined.length <= MAX_STYLE_HINT_CHARS) {
		return combined;
	}
	return `${combined.slice(0, MAX_STYLE_HINT_CHARS - 3).trimEnd()}...`;
}

function mapProfileRowToDto(
	row: typeof doctorClinicalStyleProfiles.$inferSelect,
): DoctorClinicalStyleProfileDto {
	return {
		doctorId: row.doctorId,
		preferredAnesthesiaCode: row.preferredAnesthesiaCode,
		preferredCompositeBrand: row.preferredCompositeBrand,
		preferredImplantSystem: row.preferredImplantSystem,
		diaryTone: row.diaryTone,
		diaryBrevity: row.diaryBrevity,
		defaultMaterials: row.defaultMaterialsJson ?? {},
		topComboTriples: row.topComboTriplesJson ?? [],
		preferredTemplates: row.preferredTemplatesJson ?? [],
		learnedSummaryText: row.learnedSummaryText,
		stylePromptHint: row.stylePromptHint,
		sampleVisitsCount: row.sampleVisitsCount,
		isFrozenByDoctor: row.isFrozenByDoctor,
		lastRecomputedAt: row.lastRecomputedAt ? row.lastRecomputedAt.toISOString() : null,
		updatedAt: row.updatedAt.toISOString(),
	};
}

function buildEmptyStyleDto(doctorId: string): DoctorClinicalStyleProfileDto {
	const nowIso = new Date().toISOString();
	return {
		doctorId,
		preferredAnesthesiaCode: null,
		preferredCompositeBrand: null,
		preferredImplantSystem: null,
		diaryTone: "concise_clinical",
		diaryBrevity: "standard",
		defaultMaterials: {},
		topComboTriples: [],
		preferredTemplates: [],
		learnedSummaryText: "",
		stylePromptHint: "",
		sampleVisitsCount: 0,
		isFrozenByDoctor: false,
		lastRecomputedAt: null,
		updatedAt: nowIso,
	};
}

export async function getDoctorClinicalStyleProfile(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
): Promise<DoctorClinicalStyleProfileDto> {
	const rows = await tx
		.select()
		.from(doctorClinicalStyleProfiles)
		.where(
			and(
				eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				eq(doctorClinicalStyleProfiles.doctorId, doctorId),
			),
		)
		.limit(1);

	const row = rows[0];
	return row ? mapProfileRowToDto(row) : buildEmptyStyleDto(doctorId);
}

export async function getDoctorStylePromptHintForHarness(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
): Promise<string | undefined> {
	const rows = await tx
		.select({
			stylePromptHint: doctorClinicalStyleProfiles.stylePromptHint,
			learnedSummaryText: doctorClinicalStyleProfiles.learnedSummaryText,
			diaryTone: doctorClinicalStyleProfiles.diaryTone,
			diaryBrevity: doctorClinicalStyleProfiles.diaryBrevity,
			preferredAnesthesiaCode: doctorClinicalStyleProfiles.preferredAnesthesiaCode,
			preferredCompositeBrand: doctorClinicalStyleProfiles.preferredCompositeBrand,
			preferredImplantSystem: doctorClinicalStyleProfiles.preferredImplantSystem,
			topComboTriplesJson: doctorClinicalStyleProfiles.topComboTriplesJson,
		})
		.from(doctorClinicalStyleProfiles)
		.where(
			and(
				eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				eq(doctorClinicalStyleProfiles.doctorId, doctorId),
			),
		)
		.limit(1);

	const row = rows[0];
	if (!row) {
		return undefined;
	}
	if (row.stylePromptHint.trim().length > 0) {
		return row.stylePromptHint;
	}
	const computed = formatDoctorStylePromptHint({
		diaryTone: row.diaryTone,
		diaryBrevity: row.diaryBrevity,
		preferredAnesthesiaCode: row.preferredAnesthesiaCode,
		preferredCompositeBrand: row.preferredCompositeBrand,
		preferredImplantSystem: row.preferredImplantSystem,
		topComboTriples: row.topComboTriplesJson ?? [],
		learnedSummaryText: row.learnedSummaryText,
	});
	return computed.trim().length > 0 ? computed : undefined;
}

export async function upsertDoctorClinicalStyleProfile(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	input: UpdateDoctorClinicalStyleProfileRequest,
): Promise<DoctorClinicalStyleProfileDto> {
	const existingRows = await tx
		.select()
		.from(doctorClinicalStyleProfiles)
		.where(
			and(
				eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				eq(doctorClinicalStyleProfiles.doctorId, doctorId),
			),
		)
		.limit(1);

	const current = existingRows[0];
	const nextTone: DoctorDiaryTone =
		input.diaryTone ?? current?.diaryTone ?? "concise_clinical";
	const nextBrevity: DoctorDiaryBrevity =
		input.diaryBrevity ?? current?.diaryBrevity ?? "standard";
	const nextAnesthesia =
		input.preferredAnesthesiaCode !== undefined
			? input.preferredAnesthesiaCode
			: (current?.preferredAnesthesiaCode ?? null);
	const nextComposite =
		input.preferredCompositeBrand !== undefined
			? input.preferredCompositeBrand
			: (current?.preferredCompositeBrand ?? null);
	const nextImplant =
		input.preferredImplantSystem !== undefined
			? input.preferredImplantSystem
			: (current?.preferredImplantSystem ?? null);
	const nextMaterials: Record<string, string> =
		input.defaultMaterials ?? current?.defaultMaterialsJson ?? {};
	const nextTemplates: DoctorPreferredTemplate[] =
		input.preferredTemplates ?? current?.preferredTemplatesJson ?? [];
	const nextLearnedSummary =
		input.learnedSummaryText ?? current?.learnedSummaryText ?? "";
	const nextFrozen =
		input.isFrozenByDoctor ?? current?.isFrozenByDoctor ?? false;
	const topCombos = current?.topComboTriplesJson ?? [];

	const stylePromptHint = formatDoctorStylePromptHint({
		diaryTone: nextTone,
		diaryBrevity: nextBrevity,
		preferredAnesthesiaCode: nextAnesthesia,
		preferredCompositeBrand: nextComposite,
		preferredImplantSystem: nextImplant,
		topComboTriples: topCombos,
		learnedSummaryText: nextLearnedSummary,
	});

	if (current) {
		const [updated] = await tx
			.update(doctorClinicalStyleProfiles)
			.set({
				preferredAnesthesiaCode: nextAnesthesia,
				preferredCompositeBrand: nextComposite,
				preferredImplantSystem: nextImplant,
				diaryTone: nextTone,
				diaryBrevity: nextBrevity,
				defaultMaterialsJson: nextMaterials,
				preferredTemplatesJson: nextTemplates,
				learnedSummaryText: nextLearnedSummary,
				stylePromptHint,
				isFrozenByDoctor: nextFrozen,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(doctorClinicalStyleProfiles.id, current.id),
					eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				),
			)
			.returning();
		if (!updated) {
			throw new Error("Не удалось обновить профиль стиля врача");
		}
		return mapProfileRowToDto(updated);
	}

	const [inserted] = await tx
		.insert(doctorClinicalStyleProfiles)
		.values({
			organizationId,
			doctorId,
			preferredAnesthesiaCode: nextAnesthesia,
			preferredCompositeBrand: nextComposite,
			preferredImplantSystem: nextImplant,
			diaryTone: nextTone,
			diaryBrevity: nextBrevity,
			defaultMaterialsJson: nextMaterials,
			topComboTriplesJson: [],
			preferredTemplatesJson: nextTemplates,
			learnedSummaryText: nextLearnedSummary,
			stylePromptHint,
			sampleVisitsCount: 0,
			isFrozenByDoctor: nextFrozen,
		})
		.returning();
	if (!inserted) {
		throw new Error("Не удалось создать профиль стиля врача");
	}
	return mapProfileRowToDto(inserted);
}

export async function recomputeDoctorClinicalStyleFromHistory(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
): Promise<DoctorClinicalStyleProfileDto> {
	const existingRows = await tx
		.select()
		.from(doctorClinicalStyleProfiles)
		.where(
			and(
				eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				eq(doctorClinicalStyleProfiles.doctorId, doctorId),
			),
		)
		.limit(1);

	const existing = existingRows[0];
	if (existing?.isFrozenByDoctor) {
		return mapProfileRowToDto(existing);
	}

	const comboResult = await tx.execute(sql`
		SELECT
			COALESCE(NULLIF(TRIM(v.diagnosis), ''), 'K02.9') AS diagnosis_code,
			COALESCE(NULLIF(TRIM(s.code), ''), 'CUSTOM') AS service_code,
			COALESCE(NULLIF(TRIM(ti.title), ''), NULLIF(TRIM(s.title), ''), 'Услуга') AS service_title,
			COUNT(*)::int AS usage_count
		FROM treatment_items ti
		INNER JOIN visits v
			ON v.id = ti.visit_id
			AND v.organization_id = ti.organization_id
		LEFT JOIN appointments a
			ON a.id = v.appointment_id
			AND a.organization_id = v.organization_id
		LEFT JOIN visit_diaries vd
			ON vd.visit_id = v.id
			AND vd.organization_id = v.organization_id
		LEFT JOIN service_catalog_items s
			ON s.id = ti.service_id
			AND s.organization_id = ti.organization_id
		WHERE ti.organization_id = ${organizationId}::uuid
			AND v.is_training_sandbox = false
			AND ti.status::text NOT IN ('cancelled', 'refunded')
			AND COALESCE(ti.planned_doctor_user_id, a.doctor_user_id, vd.doctor_id) = ${doctorId}::uuid
		GROUP BY 1, 2, 3
		ORDER BY usage_count DESC, service_title ASC
		LIMIT 12
	`);

	const visitCountResult = await tx.execute(sql`
		SELECT COUNT(DISTINCT v.id)::int AS visit_count
		FROM visits v
		LEFT JOIN appointments a
			ON a.id = v.appointment_id
			AND a.organization_id = v.organization_id
		LEFT JOIN visit_diaries vd
			ON vd.visit_id = v.id
			AND vd.organization_id = v.organization_id
		WHERE v.organization_id = ${organizationId}::uuid
			AND v.is_training_sandbox = false
			AND (
				COALESCE(a.doctor_user_id, vd.doctor_id) = ${doctorId}::uuid
				OR EXISTS (
					SELECT 1
					FROM treatment_items ti
					WHERE ti.visit_id = v.id
						AND ti.organization_id = v.organization_id
						AND ti.planned_doctor_user_id = ${doctorId}::uuid
						AND ti.status::text NOT IN ('cancelled', 'refunded')
				)
			)
	`);

	const comboRows = (comboResult.rows ?? []) as unknown[];
	const topComboTriples: DoctorComboTriple[] = [];
	for (const raw of comboRows) {
		if (typeof raw !== "object" || raw === null) continue;
		const row = raw as Partial<ComboRow>;
		if (typeof row.service_title === "string") {
			topComboTriples.push({
				diagnosisCode: typeof row.diagnosis_code === "string" ? row.diagnosis_code : "K02.9",
				serviceCode: typeof row.service_code === "string" ? row.service_code : "CUSTOM",
				serviceTitle: row.service_title,
				usageCount: typeof row.usage_count === "number" ? row.usage_count : Number(row.usage_count ?? 1),
			});
		}
	}

	const countRow = ((visitCountResult.rows ?? [])[0] ?? {}) as Partial<SampleCountRow>;
	const sampleVisitsCount =
		typeof countRow.visit_count === "number"
			? countRow.visit_count
			: Number(countRow.visit_count ?? 0);

	const diaryTone: DoctorDiaryTone = existing?.diaryTone ?? "concise_clinical";
	const diaryBrevity: DoctorDiaryBrevity = existing?.diaryBrevity ?? "standard";
	const preferredAnesthesiaCode = existing?.preferredAnesthesiaCode ?? null;
	const preferredCompositeBrand = existing?.preferredCompositeBrand ?? null;
	const preferredImplantSystem = existing?.preferredImplantSystem ?? null;
	const learnedSummaryText = existing?.learnedSummaryText ?? "";

	const stylePromptHint = formatDoctorStylePromptHint({
		diaryTone,
		diaryBrevity,
		preferredAnesthesiaCode,
		preferredCompositeBrand,
		preferredImplantSystem,
		topComboTriples,
		learnedSummaryText,
	});

	const now = new Date();
	if (existing) {
		const [updated] = await tx
			.update(doctorClinicalStyleProfiles)
			.set({
				topComboTriplesJson: topComboTriples,
				sampleVisitsCount,
				stylePromptHint,
				lastRecomputedAt: now,
				updatedAt: now,
			})
			.where(
				and(
					eq(doctorClinicalStyleProfiles.id, existing.id),
					eq(doctorClinicalStyleProfiles.organizationId, organizationId),
				),
			)
			.returning();
		if (!updated) {
			throw new Error("Не удалось пересчитать профиль стиля врача");
		}
		return mapProfileRowToDto(updated);
	}

	const [inserted] = await tx
		.insert(doctorClinicalStyleProfiles)
		.values({
			organizationId,
			doctorId,
			diaryTone,
			diaryBrevity,
			topComboTriplesJson: topComboTriples,
			sampleVisitsCount,
			stylePromptHint,
			lastRecomputedAt: now,
		})
		.returning();
	if (!inserted) {
		throw new Error("Не удалось сохранить пересчитанный профиль стиля врача");
	}
	return mapProfileRowToDto(inserted);
}
