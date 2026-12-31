import { isValidUuid } from "@dental/shared";
import { and, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { patients } from "../../db/schema.js";
import { escapeLikePattern } from "../../routes/telephony/types.js";
import {
	normalizePhoneNumber,
	type NormalizedPhone,
} from "./telephonySecurity.js";

/**
 * Единый SSOT-ключ транзакционной advisory-блокировки PG18 для предотвращения
 * дублирования `crm_leads` при параллельных ringing / answered / ended / AMI вебхуках.
 */
export function buildTelephonyLeadAdvisoryLockKey(
	organizationId: string,
	phoneKey: string,
): string {
	return `telephony:lead:${organizationId}:${phoneKey}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractLegalRepresentativePhone(
	patient: typeof patients.$inferSelect,
): string | null {
	if (!isPlainRecord(patient.administrativeProfile)) {
		return null;
	}
	const raw = patient.administrativeProfile.legalRepresentativePhone;
	return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function scorePhoneMatch(
	candidatePhoneRaw: string | null | undefined,
	incoming: NormalizedPhone,
	isRepresentativePhone: boolean,
): number | null {
	if (!candidatePhoneRaw) return null;
	const candidate = normalizePhoneNumber(candidatePhoneRaw);
	if (!candidate.isValid) return null;

	if (candidate.e164 && incoming.e164 && candidate.e164 === incoming.e164) {
		return isRepresentativePhone ? 3 : 1;
	}

	const incomingHas10 = incoming.cleanDigits.length >= 10 && incoming.national10.length >= 10;
	const candidateHas10 = candidate.cleanDigits.length >= 10 && candidate.national10.length >= 10;

	if (incomingHas10 && candidateHas10) {
		if (candidate.national10.slice(-10) === incoming.national10.slice(-10)) {
			return isRepresentativePhone ? 3 : 2;
		}
		// Оба номера полные федеральные (10+ цифр), но коды DEF/ABC различаются —
		// совпадение только последних 7 цифр является ложным (другой оператор/регион).
		return null;
	}

	if (incoming.cleanDigits.length >= 7 && candidate.cleanDigits.length >= 7) {
		if (candidate.cleanDigits.slice(-7) === incoming.cleanDigits.slice(-7)) {
			return isRepresentativePhone ? 5 : 4;
		}
	}

	return null;
}

export interface FindActivePatientsByPhoneParams {
	organizationId: string;
	normalized?: NormalizedPhone | null | undefined;
	phone?: string | null | undefined;
	patientId?: string | null | undefined;
	limit?: number | undefined;
	includeLegalRepresentativePhone?: boolean | undefined;
}

/**
 * Единый SSOT-поиск активных (не архивных и не слитых) карточек пациентов по номеру телефона.
 * Исключает `status = 'archived'` и дубли с `merged_into_patient_id IS NOT NULL`.
 */
export async function findActivePatientsByPhoneInTx(
	tx: TenantDb,
	params: FindActivePatientsByPhoneParams,
): Promise<Array<typeof patients.$inferSelect>> {
	const {
		organizationId,
		patientId,
		includeLegalRepresentativePhone = true,
	} = params;
	const limit = Math.max(1, Math.min(params.limit ?? 10, 50));
	const normalized =
		params.normalized ??
		(params.phone ? normalizePhoneNumber(params.phone) : null);

	const searchConditions: SQL<unknown>[] = [];

	if (patientId && isValidUuid(patientId)) {
		searchConditions.push(eq(patients.id, patientId));
	}

	if (normalized && normalized.isValid) {
		searchConditions.push(eq(patients.phone, normalized.e164));

		if (normalized.cleanDigits.length >= 10 && normalized.national10.length >= 10) {
			const digits10 = escapeLikePattern(normalized.national10.slice(-10));
			searchConditions.push(ilike(patients.phone, `%${digits10}%`));
			searchConditions.push(
				sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${digits10}%`}`,
			);
			if (includeLegalRepresentativePhone) {
				searchConditions.push(
					sql`regexp_replace(coalesce(${patients.administrativeProfile}->>'legalRepresentativePhone', ''), '[^0-9]', '', 'g') LIKE ${`%${digits10}%`}`,
				);
			}
		}

		if (normalized.cleanDigits.length >= 7) {
			const digits7 = escapeLikePattern(normalized.cleanDigits.slice(-7));
			searchConditions.push(ilike(patients.phone, `%${digits7}%`));
			searchConditions.push(
				sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${digits7}%`}`,
			);
			if (includeLegalRepresentativePhone) {
				searchConditions.push(
					sql`regexp_replace(coalesce(${patients.administrativeProfile}->>'legalRepresentativePhone', ''), '[^0-9]', '', 'g') LIKE ${`%${digits7}%`}`,
				);
			}
		}
	}

	if (searchConditions.length === 0) {
		return [];
	}

	// Выбираем с запасом, чтобы фильтрация ложных 7-значных коллизий не отрезала реальные карты
	const fetchLimit = Math.min(limit * 3, 60);
	const rawRows = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.status, "active"),
				isNull(patients.mergedIntoPatientId),
				or(...searchConditions),
			),
		)
		.orderBy(desc(patients.updatedAt))
		.limit(fetchLimit);

	if (rawRows.length === 0) {
		return [];
	}

	const scored: Array<{ row: typeof patients.$inferSelect; rank: number }> = [];
	for (const row of rawRows) {
		if (patientId && row.id === patientId) {
			scored.push({ row, rank: 0 });
			continue;
		}
		if (!normalized || !normalized.isValid) {
			continue;
		}
		const ownRank = scorePhoneMatch(row.phone, normalized, false);
		const repRank = includeLegalRepresentativePhone
			? scorePhoneMatch(extractLegalRepresentativePhone(row), normalized, true)
			: null;
		const bestRank =
			ownRank !== null && repRank !== null
				? Math.min(ownRank, repRank)
				: (ownRank ?? repRank);
		if (bestRank !== null) {
			scored.push({ row, rank: bestRank });
		}
	}

	scored.sort((a, b) => {
		if (a.rank !== b.rank) return a.rank - b.rank;
		if (a.row.isTrainingSandbox !== b.row.isTrainingSandbox) {
			return a.row.isTrainingSandbox ? 1 : -1;
		}
		return b.row.updatedAt.getTime() - a.row.updatedAt.getTime();
	});

	return scored.slice(0, limit).map((entry) => entry.row);
}

export async function findActivePatientByPhoneInTx(
	tx: TenantDb,
	params: Omit<FindActivePatientsByPhoneParams, "limit">,
): Promise<typeof patients.$inferSelect | null> {
	const rows = await findActivePatientsByPhoneInTx(tx, {
		...params,
		limit: 1,
	});
	return rows[0] ?? null;
}
