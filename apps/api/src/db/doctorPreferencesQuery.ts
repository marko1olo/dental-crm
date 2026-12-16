import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { isPlainRecord, toPlainRecord } from "../lib/safeHttpJson.js";
import type { TenantDb } from "./client.js";
import { withSavepoint } from "./rls.js";
import { doctorPreferences } from "./schema.js";

export interface DoctorPreferencesRecord {
	id: string;
	organizationId: string;
	doctorId: string | null;
	specialty: string;
	preferences: Record<string, unknown>;
	createdAt: Date;
	updatedAt: Date;
}

function mapDoctorPreferencesRow(
	row: typeof doctorPreferences.$inferSelect,
): DoctorPreferencesRecord {
	return {
		id: row.id,
		organizationId: row.organizationId,
		doctorId: row.doctorId,
		specialty: row.specialty,
		preferences: toPlainRecord(row.preferences),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

/**
 * Reads doctor clinical preferences from PostgreSQL (127.0.0.1:5432).
 * First attempts to find preferences tailored to the specific doctor,
 * falling back to clinic-wide default preferences (where doctorId is null).
 */
export async function getDoctorPreferencesFromDb(
	organizationId: string,
	doctorId?: string | null,
	client?: TenantDb | undefined,
): Promise<DoctorPreferencesRecord | null> {
	// S57/Q7: fallback на глобальный db убран — запрос мимо tx под FORCE RLS
	// вернул бы тихий []. Все вызывающие передают tx (проверено grep, 2026-12-16).
	if (!client) {
		throw new Error(
			"getDoctorPreferencesFromDb требует активную транзакцию арендатора (client/tx) — чтение мимо неё под FORCE RLS вернуло бы пустой список.",
		);
	}
	const conn = client;
	if (doctorId) {
		const [specific] = await conn
			.select()
			.from(doctorPreferences)
			.where(
				and(
					eq(doctorPreferences.organizationId, organizationId),
					eq(doctorPreferences.doctorId, doctorId),
				),
			)
			.limit(1);

		if (specific) {
			return mapDoctorPreferencesRow(specific);
		}
	}

	// Fallback to clinic-wide default preferences (where doctorId is null)
	const [clinicDefault] = await conn
		.select()
		.from(doctorPreferences)
		.where(
			and(
				eq(doctorPreferences.organizationId, organizationId),
				isNull(doctorPreferences.doctorId),
			),
		)
		.limit(1);

	if (clinicDefault) {
		return mapDoctorPreferencesRow(clinicDefault);
	}

	// Исключен фоллбек на чужого врача клиники (DEF-DOCPREF-01).
	// Если настроек нет — возвращаем null, вызывающий код отдаёт системный дефолт.
	return null;
}

/**
 * Saves/upserts doctor clinical preferences in PostgreSQL (127.0.0.1:5432).
 * Guarantees atomic cross-device synchronization and persistence on remote server.
 */
export async function saveDoctorPreferencesInDb(
	organizationId: string,
	doctorId: string | null | undefined,
	preferences: Record<string, unknown>,
	specialty = "therapist",
	client?: TenantDb | undefined,
): Promise<DoctorPreferencesRecord> {
	if (!client) {
		throw new Error(
			"saveDoctorPreferencesInDb требует активную транзакцию арендатора (client/tx) — мутация мимо неё под FORCE RLS недопустима.",
		);
	}
	const conn = client;
	const cleanDoctorId =
		doctorId && doctorId.trim().length > 0 ? doctorId.trim() : null;
	const now = new Date();

	// 1. Check existing record
	let existing: { id: string } | undefined;
	if (cleanDoctorId) {
		const [row] = await conn
			.select({ id: doctorPreferences.id })
			.from(doctorPreferences)
			.where(
				and(
					eq(doctorPreferences.organizationId, organizationId),
					eq(doctorPreferences.doctorId, cleanDoctorId),
				),
			)
			.limit(1);
		existing = row;
	} else {
		const [row] = await conn
			.select({ id: doctorPreferences.id })
			.from(doctorPreferences)
			.where(
				and(
					eq(doctorPreferences.organizationId, organizationId),
					isNull(doctorPreferences.doctorId),
				),
			)
			.limit(1);
		existing = row;
	}

	if (existing) {
		const [updated] = await conn
			.update(doctorPreferences)
			.set({
				specialty,
				preferences,
				updatedAt: now,
			})
			.where(
				and(
					eq(doctorPreferences.id, existing.id),
					eq(doctorPreferences.organizationId, organizationId),
				),
			)
			.returning();
		if (!updated) {
			throw new Error("Настройки врача не обновлены: строка не найдена.");
		}
		return mapDoctorPreferencesRow(updated);
	}

	try {
		const [inserted] = await withSavepoint(conn, async (spTx) =>
			spTx
				.insert(doctorPreferences)
				.values({
					organizationId,
					doctorId: cleanDoctorId,
					specialty,
					preferences,
					createdAt: now,
					updatedAt: now,
				})
				.returning(),
		);
		if (!inserted) {
			throw new Error("Настройки врача не сохранены: строка не создана.");
		}
		return mapDoctorPreferencesRow(inserted);
	} catch (err: unknown) {
		// Concurrent insert race condition: fallback to update
		const isConflict = isPlainRecord(err) && err.code === "23505";
		if (isConflict) {
			const fallbackWhere = cleanDoctorId
				? and(
						eq(doctorPreferences.organizationId, organizationId),
						eq(doctorPreferences.doctorId, cleanDoctorId),
					)
				: and(
						eq(doctorPreferences.organizationId, organizationId),
						isNull(doctorPreferences.doctorId),
					);

			const [updated] = await conn
				.update(doctorPreferences)
				.set({
					specialty,
					preferences,
					updatedAt: now,
				})
				.where(fallbackWhere)
				.returning();
			if (updated) {
				return mapDoctorPreferencesRow(updated);
			}
		}
		throw err;
	}
}
