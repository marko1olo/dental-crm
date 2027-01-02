import { invertRelationshipKind, parseKopecks, patientRelationshipKindSchema, type PatientAdministrativeProfile, type PatientRelationshipKind } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { clinics, crossOrgEmrConsents, familyGroups, patientBonusBalances, patientCommunicationConsents, patientReferrals, patientRelationships, patients, periodontogramSnapshots, toothStates } from "../../../db/schema.js";
import { rowCount, type UNIQUE_CONFLICT_TABLES } from "./patientReferenceInspector.js";

function toPatientRelationshipKind(raw: string): PatientRelationshipKind {
	const parsed = patientRelationshipKindSchema.safeParse(raw);
	return parsed.success ? parsed.data : "other";
}

function isStrictAdultInTz(
	birthDate: string | null | undefined,
	ianaTz: string,
	now: Date = new Date(),
): boolean {
	if (!birthDate) return false;
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate.trim());
	if (!match) return false;
	const bYear = Number(match[1]);
	const bMonth = Number(match[2]);
	const bDay = Number(match[3]);
	const probe = new Date(Date.UTC(bYear, bMonth - 1, bDay));
	if (
		probe.getUTCFullYear() !== bYear ||
		probe.getUTCMonth() !== bMonth - 1 ||
		probe.getUTCDate() !== bDay
	) {
		return false;
	}
	const today = getClinicWallClockParts(now, ianaTz);
	let age = today.year - bYear;
	if (today.month < bMonth || (today.month === bMonth && today.day < bDay)) {
		age -= 1;
	}
	return age >= 18;
}

function bigintKopecksToNumericString(kopecks: bigint): string {
	const negative = kopecks < 0n;
	const abs = negative ? -kopecks : kopecks;
	const rubles = abs / 100n;
	const frac = (abs % 100n).toString().padStart(2, "0");
	return `${negative ? "-" : ""}${rubles.toString()}.${frac}`;
}

function isIntactToothRow(row: {
	state: string;
	surfaces: unknown;
	notes: string | null;
	clinicalData: unknown;
	canalMeasurements: unknown;
}): boolean {
	const normalizedState = row.state.trim().toLowerCase();
	if (normalizedState !== "healthy" && normalizedState !== "intact") {
		return false;
	}
	const hasSurfaces =
		Array.isArray(row.surfaces)
			? row.surfaces.length > 0
			: Boolean(row.surfaces && typeof row.surfaces === "object" && Object.keys(row.surfaces).length > 0);
	const hasNotes = Boolean(row.notes && row.notes.trim().length > 0);
	const hasClinicalData = Boolean(
		row.clinicalData &&
			typeof row.clinicalData === "object" &&
			Object.keys(row.clinicalData).length > 0,
	);
	const hasCanals = Boolean(
		row.canalMeasurements &&
			typeof row.canalMeasurements === "object" &&
			Object.keys(row.canalMeasurements).length > 0,
	);
	return !hasSurfaces && !hasNotes && !hasClinicalData && !hasCanals;
}

export interface PatientRecord {
	id: string;
	fullName: string;
	phone: string | null;
	email: string | null;
	birthDate: string | null;
	notes: string | null;
	status: string;
	mergedInto: string | null;
	weightKg: string | null;
	familyGroupId: string | null;
	administrativeProfile: Partial<PatientAdministrativeProfile> | null;
}

export interface PatientFillPayload {
	fullName?: string;
	phone?: string;
	email?: string;
	birthDate?: string;
	weightKg?: string;
	familyGroupId?: string;
	administrativeProfile?: Partial<PatientAdministrativeProfile> | null;
}

/**
 * Снятие конфликтов уникальности последовательно в транзакции.
 * При конфликте побеждает запись основной карточки.
 */
export async function resolveUniqueConflicts(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	existingConflictTables: typeof UNIQUE_CONFLICT_TABLES,
	organizationId: string,
): Promise<Record<string, number>> {
	const droppedConflicts: Record<string, number> = {};

	for (const conflict of existingConflictTables) {
		if (
			conflict.table === "tooth_states" ||
			conflict.table === "patient_communication_consents" ||
			conflict.table === "cross_org_emr_consents" ||
			conflict.table === "patient_relationships"
		) {
			// Конфликты tooth_states разбирает reconcileToothStates,
			// согласия (revoked > granted) — reconcileCommunicationConsents / reconcileCrossOrgEmrConsents,
			// а связи и права семьи — reconcilePatientRelationships.
			continue;
		}
		const scopeMatch =
			conflict.scope.length === 0
				? sql`true`
				: sql.join(
						conflict.scope.map(
							(column) =>
								sql`d.${sql.identifier(column)} = p.${sql.identifier(column)}`,
						),
						sql` and `,
					);
		const orgFilterD = conflict.hasOrganizationId
			? sql` and d.organization_id = ${organizationId}`
			: sql``;
		const orgFilterP = conflict.hasOrganizationId
			? sql` and p.organization_id = ${organizationId}`
			: sql``;

		const deleted = await inner.execute(sql`
			delete from ${sql.identifier(conflict.table)} d
			where d.${sql.identifier(conflict.column)} = ${duplicatePatientId}
				${orgFilterD}
				and exists (
					select 1 from ${sql.identifier(conflict.table)} p
					where p.${sql.identifier(conflict.column)} = ${primaryPatientId}
						${orgFilterP}
						and ${scopeMatch}
				)
			returning d.${sql.identifier(conflict.column)}
		`);
		const count = rowCount(deleted);
		if (count > 0) {
			droppedConflicts[conflict.table] = (droppedConflicts[conflict.table] ?? 0) + count;
		}
	}

	return droppedConflicts;
}

/**
 * Бережное слияние согласий на коммуникации (`patient_communication_consents`, 152-ФЗ / ФЗ-38):
 * при конфликте по (organization_id, channel, scope) отзыв (`revoked`) всегда
 * побеждает разрешение (`granted`). При двух отзывах сохраняются более свежие данные отзыва.
 */
export async function reconcileCommunicationConsents(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<number> {
	const rows = await inner
		.select()
		.from(patientCommunicationConsents)
		.where(
			and(
				eq(patientCommunicationConsents.organizationId, organizationId),
				inArray(patientCommunicationConsents.patientId, [
					primaryPatientId,
					duplicatePatientId,
				]),
			),
		)
		.orderBy(asc(patientCommunicationConsents.id))
		.for("update");

	const primaryByKey = new Map<string, (typeof rows)[number]>();
	const duplicateByKey = new Map<string, (typeof rows)[number]>();
	for (const row of rows) {
		const key = `${row.channel}:${row.scope}`;
		if (row.patientId === primaryPatientId) {
			primaryByKey.set(key, row);
		} else if (row.patientId === duplicatePatientId) {
			duplicateByKey.set(key, row);
		}
	}

	let droppedCount = 0;
	for (const [key, dupRow] of duplicateByKey.entries()) {
		const primRow = primaryByKey.get(key);
		if (!primRow) continue;

		const shouldPromoteRevoked =
			dupRow.state === "revoked" &&
			(primRow.state !== "revoked" ||
				dupRow.decidedAt.getTime() > primRow.decidedAt.getTime());

		if (shouldPromoteRevoked) {
			await inner
				.update(patientCommunicationConsents)
				.set({
					state: "revoked",
					source: dupRow.source,
					evidence: dupRow.evidence ?? primRow.evidence,
					decidedAt: dupRow.decidedAt,
					decidedByUserId: dupRow.decidedByUserId ?? primRow.decidedByUserId,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientCommunicationConsents.id, primRow.id),
						eq(patientCommunicationConsents.organizationId, organizationId),
					),
				);
		}

		await inner
			.delete(patientCommunicationConsents)
			.where(
				and(
					eq(patientCommunicationConsents.id, dupRow.id),
					eq(patientCommunicationConsents.organizationId, organizationId),
				),
			);
		droppedCount += 1;
	}

	return droppedCount;
}

/**
 * Бережное слияние кросс-юрлицевых согласий (`cross_org_emr_consents`, 152-ФЗ):
 * при конфликте по (organization_id, target_organization_id) отзыв (`revoked`)
 * всегда побеждает активное согласие (`active`/`granted`).
 */
export async function reconcileCrossOrgEmrConsents(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<number> {
	const rows = await inner
		.select()
		.from(crossOrgEmrConsents)
		.where(
			and(
				eq(crossOrgEmrConsents.organizationId, organizationId),
				inArray(crossOrgEmrConsents.patientId, [
					primaryPatientId,
					duplicatePatientId,
				]),
			),
		)
		.orderBy(asc(crossOrgEmrConsents.id))
		.for("update");

	const primaryByTarget = new Map<string, (typeof rows)[number]>();
	const duplicateByTarget = new Map<string, (typeof rows)[number]>();
	for (const row of rows) {
		if (row.patientId === primaryPatientId) {
			primaryByTarget.set(row.targetOrganizationId, row);
		} else if (row.patientId === duplicatePatientId) {
			duplicateByTarget.set(row.targetOrganizationId, row);
		}
	}

	let droppedCount = 0;
	for (const [targetOrgId, dupRow] of duplicateByTarget.entries()) {
		const primRow = primaryByTarget.get(targetOrgId);
		if (!primRow) continue;

		const dupIsRevoked = dupRow.status.toLowerCase() === "revoked";
		const primIsRevoked = primRow.status.toLowerCase() === "revoked";
		const dupRevokedAtMs = dupRow.revokedAt ? dupRow.revokedAt.getTime() : 0;
		const primRevokedAtMs = primRow.revokedAt ? primRow.revokedAt.getTime() : 0;

		if (dupIsRevoked && (!primIsRevoked || dupRevokedAtMs > primRevokedAtMs)) {
			await inner
				.update(crossOrgEmrConsents)
				.set({
					status: "revoked",
					revokedAt: dupRow.revokedAt ?? new Date(),
				})
				.where(
					and(
						eq(crossOrgEmrConsents.id, primRow.id),
						eq(crossOrgEmrConsents.organizationId, organizationId),
					),
				);
		}

		await inner
			.delete(crossOrgEmrConsents)
			.where(
				and(
					eq(crossOrgEmrConsents.id, dupRow.id),
					eq(crossOrgEmrConsents.organizationId, organizationId),
				),
			);
		droppedCount += 1;
	}

	return droppedCount;
}

/**
 * Консервативное слияние связей пациента (`patient_relationships`) с канонизацией
 * неориентированной пары `(min(a,b), max(a,b))` против встречных дублей `(A,C)+(C,A)`:
 * - явный запрет `canSpendFamilyWallet: false` побеждает `true`;
 * - `isLegalRepresentative`, `canSignConsents`, `canViewMedicalRecord`, `canViewRecords`,
 *   `isPrimaryPayer` сохраняются через логическое OR, чтобы не потерять законные полномочия/ограничения;
 * - минимальный неотрицательный `spendLimitKopecks` побеждает (более жёсткий лимит).
 */
export async function reconcilePatientRelationships(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<number> {
	const rows = await inner
		.select()
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, organizationId),
				or(
					inArray(patientRelationships.patientId, [primaryPatientId, duplicatePatientId]),
					inArray(patientRelationships.relatedPatientId, [primaryPatientId, duplicatePatientId]),
				),
			),
		)
		.orderBy(asc(patientRelationships.id))
		.for("update");

	type RelRow = (typeof rows)[number];
	const groups = new Map<string, Array<{ row: RelRow; projectedPatientId: string; projectedRelatedId: string; projectedKind: PatientRelationshipKind }>>();

	for (const row of rows) {
		const rawA = row.patientId === duplicatePatientId ? primaryPatientId : row.patientId;
		const rawB = row.relatedPatientId === duplicatePatientId ? primaryPatientId : row.relatedPatientId;
		if (rawA === rawB) continue;

		const rawKind = toPatientRelationshipKind(row.relationshipType);
		const shouldSwap = rawA > rawB;
		const canonicalA = shouldSwap ? rawB : rawA;
		const canonicalB = shouldSwap ? rawA : rawB;
		const canonicalKind = shouldSwap ? invertRelationshipKind(rawKind) : rawKind;
		const pairKey = `${canonicalA}:${canonicalB}`;
		const list = groups.get(pairKey) ?? [];
		list.push({
			row,
			projectedPatientId: canonicalA,
			projectedRelatedId: canonicalB,
			projectedKind: canonicalKind,
		});
		groups.set(pairKey, list);
	}

	let droppedCount = 0;
	for (const entries of groups.values()) {
		if (entries.length === 0) continue;
		// Выбираем запись, уже относящуюся к primary (если есть), как базовую; иначе первую.
		entries.sort((left, right) => {
			const leftIsPrim =
				left.row.patientId === primaryPatientId || left.row.relatedPatientId === primaryPatientId ? 0 : 1;
			const rightIsPrim =
				right.row.patientId === primaryPatientId || right.row.relatedPatientId === primaryPatientId ? 0 : 1;
			if (leftIsPrim !== rightIsPrim) return leftIsPrim - rightIsPrim;
			return left.row.id.localeCompare(right.row.id);
		});

		const keeper = entries[0];
		if (!keeper) continue;
		const others = entries.slice(1);

		const mergedCanSpend = entries.every((e) => e.row.canSpendFamilyWallet === true);
		const mergedIsLegalRep = entries.some((e) => e.row.isLegalRepresentative === true);
		const mergedCanViewMed = entries.some((e) => e.row.canViewMedicalRecord === true);
		const mergedCanSign = entries.some((e) => e.row.canSignConsents === true);
		const mergedIsPrimaryPayer = entries.some((e) => e.row.isPrimaryPayer === true);
		const mergedCanViewRecords = entries.some((e) => e.row.canViewRecords === true);

		let mergedSpendLimit: bigint | null = null;
		for (const e of entries) {
			if (e.row.spendLimitKopecks === null || e.row.spendLimitKopecks === undefined) continue;
			const candidate = BigInt(e.row.spendLimitKopecks);
			if (mergedSpendLimit === null || candidate < mergedSpendLimit) {
				mergedSpendLimit = candidate;
			}
		}

		const docProof = entries.map((e) => e.row.documentProofNumber?.trim()).find(Boolean) ?? null;
		const mergedNotes = Array.from(
			new Set(
				entries
					.map((e) => e.row.notes?.trim())
					.filter((n): n is string => Boolean(n)),
			),
		).join("\n") || null;

		// Удаляем остальные строки ДО канонического UPDATE keeper, чтобы не упереться в patient_relationships_pair_uniq_idx
		for (const extra of others) {
			await inner
				.delete(patientRelationships)
				.where(
					and(
						eq(patientRelationships.id, extra.row.id),
						eq(patientRelationships.organizationId, organizationId),
					),
				);
			droppedCount += 1;
		}

		const needsUpdate =
			others.length > 0 ||
			keeper.row.patientId !== keeper.projectedPatientId ||
			keeper.row.relatedPatientId !== keeper.projectedRelatedId ||
			keeper.row.relationshipType !== keeper.projectedKind ||
			keeper.row.canSpendFamilyWallet !== mergedCanSpend ||
			keeper.row.isLegalRepresentative !== mergedIsLegalRep ||
			keeper.row.canViewMedicalRecord !== mergedCanViewMed ||
			keeper.row.canSignConsents !== mergedCanSign ||
			keeper.row.isPrimaryPayer !== mergedIsPrimaryPayer ||
			keeper.row.canViewRecords !== mergedCanViewRecords ||
			keeper.row.spendLimitKopecks !== mergedSpendLimit ||
			keeper.row.documentProofNumber !== docProof ||
			keeper.row.notes !== mergedNotes;

		if (needsUpdate) {
			await inner
				.update(patientRelationships)
				.set({
					patientId: keeper.projectedPatientId,
					relatedPatientId: keeper.projectedRelatedId,
					relationshipType: keeper.projectedKind,
					canSpendFamilyWallet: mergedCanSpend,
					isLegalRepresentative: mergedIsLegalRep,
					canViewMedicalRecord: mergedCanViewMed,
					canSignConsents: mergedCanSign,
					isPrimaryPayer: mergedIsPrimaryPayer,
					canViewRecords: mergedCanViewRecords,
					spendLimitKopecks: mergedSpendLimit,
					documentProofNumber: docProof,
					notes: mergedNotes,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientRelationships.id, keeper.row.id),
						eq(patientRelationships.organizationId, organizationId),
					),
				);
		}
	}

	return droppedCount;
}

/**
 * Бережное слияние одонтограммы (`tooth_states`) без `23505`:
 * если у основной карты зуб отмечен как пустой `healthy`/`intact`, а в дубле
 * есть реальное клиническое состояние — переносим клинику на основную карту;
 * если у основной карты уже зафиксирована клиника (например, коронка) — побеждает основная.
 */
export async function reconcileToothStates(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<number> {
	const rows = await inner
		.select()
		.from(toothStates)
		.where(
			and(
				eq(toothStates.organizationId, organizationId),
				inArray(toothStates.patientId, [primaryPatientId, duplicatePatientId]),
			),
		)
		.orderBy(asc(toothStates.id))
		.for("update");

	const primaryByTooth = new Map<number, (typeof rows)[number]>();
	const duplicateByTooth = new Map<number, (typeof rows)[number]>();
	for (const row of rows) {
		if (row.patientId === primaryPatientId) {
			primaryByTooth.set(row.toothNumber, row);
		} else if (row.patientId === duplicatePatientId) {
			duplicateByTooth.set(row.toothNumber, row);
		}
	}

	let droppedCount = 0;
	for (const [toothNumber, dupRow] of duplicateByTooth.entries()) {
		const primRow = primaryByTooth.get(toothNumber);
		if (!primRow) continue;

		if (isIntactToothRow(primRow) && !isIntactToothRow(dupRow)) {
			await inner
				.update(toothStates)
				.set({
					state: dupRow.state,
					surfaces: dupRow.surfaces,
					notes: dupRow.notes,
					clinicalData: dupRow.clinicalData,
					canalMeasurements: dupRow.canalMeasurements,
					version: primRow.version + 1,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(toothStates.id, primRow.id),
						eq(toothStates.organizationId, organizationId),
					),
				);
		}

		await inner
			.delete(toothStates)
			.where(
				and(
					eq(toothStates.id, dupRow.id),
					eq(toothStates.organizationId, organizationId),
				),
			);
		droppedCount += 1;
	}

	return droppedCount;
}

/**
 * Защита partial unique index `uq_perio_snap_one_draft_per_patient`:
 * если у обеих карт открыт черновик пародонтограммы (`status = 'draft'`),
 * черновик дубля не удаляется (чтобы не потерять замеры и не упасть по FK),
 * а переводится в закрытый снимок (`closed`) перед переносом на основную карту.
 */
export async function reconcilePeriodontogramDrafts(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<number> {
	const drafts = await inner
		.select({
			id: periodontogramSnapshots.id,
			patientId: periodontogramSnapshots.patientId,
			notes: periodontogramSnapshots.notes,
		})
		.from(periodontogramSnapshots)
		.where(
			and(
				eq(periodontogramSnapshots.organizationId, organizationId),
				eq(periodontogramSnapshots.status, "draft"),
				inArray(periodontogramSnapshots.patientId, [primaryPatientId, duplicatePatientId]),
			),
		)
		.orderBy(asc(periodontogramSnapshots.id))
		.for("update");

	const primaryHasDraft = drafts.some((d) => d.patientId === primaryPatientId);
	if (!primaryHasDraft) return 0;

	const duplicateDrafts = drafts.filter((d) => d.patientId === duplicatePatientId);
	for (const dupDraft of duplicateDrafts) {
		const nextNote = dupDraft.notes?.trim()
			? `${dupDraft.notes.trim()}\nЧерновик закрыт при объединении карт пациента.`
			: "Черновик закрыт при объединении карт пациента.";
		await inner
			.update(periodontogramSnapshots)
			.set({
				status: "closed",
				notes: nextNote,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(periodontogramSnapshots.id, dupDraft.id),
					eq(periodontogramSnapshots.organizationId, organizationId),
				),
			);
	}
	return duplicateDrafts.length;
}

/**
 * Объединение бонусных баллов перед удалением строки дубля (с детерминированным `FOR UPDATE`).
 */
export async function mergeBonusBalances(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<void> {
	await inner
		.select({ id: patientBonusBalances.id })
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, organizationId),
				inArray(patientBonusBalances.patientId, [primaryPatientId, duplicatePatientId]),
			),
		)
		.orderBy(asc(patientBonusBalances.id))
		.for("update");

	await inner.execute(sql`
		update patient_bonus_balances p
		set
			active_points = p.active_points + d.active_points,
			pending_points = p.pending_points + d.pending_points,
			lifetime_earned_points = p.lifetime_earned_points + d.lifetime_earned_points,
			lifetime_spent_points = p.lifetime_spent_points + d.lifetime_spent_points,
			lifetime_expired_points = p.lifetime_expired_points + d.lifetime_expired_points,
			updated_at = now()
		from patient_bonus_balances d
		where p.patient_id = ${primaryPatientId}
			and d.patient_id = ${duplicatePatientId}
			and p.organization_id = ${organizationId}
			and d.organization_id = ${organizationId}
	`);
}

/**
 * Снятие кольцевых, самореферальных и взаимных семейных связей между объединяемыми карточками.
 */
export async function removeSelfReferralLoops(
	inner: TenantDb,
	primaryPatientId: string,
	duplicatePatientId: string,
	organizationId: string,
): Promise<void> {
	await inner
		.delete(patientReferrals)
		.where(
			and(
				eq(patientReferrals.organizationId, organizationId),
				or(
					and(
						eq(patientReferrals.referrerPatientId, primaryPatientId),
						eq(patientReferrals.refereePatientId, duplicatePatientId),
					),
					and(
						eq(patientReferrals.referrerPatientId, duplicatePatientId),
						eq(patientReferrals.refereePatientId, primaryPatientId),
					),
				),
			),
		);

	await inner
		.delete(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, organizationId),
				or(
					and(
						eq(patientRelationships.patientId, primaryPatientId),
						eq(patientRelationships.relatedPatientId, duplicatePatientId),
					),
					and(
						eq(patientRelationships.patientId, duplicatePatientId),
						eq(patientRelationships.relatedPatientId, primaryPatientId),
					),
				),
			),
		);
}

/**
 * Согласование семейных групп и балансов кошельков при слиянии.
 */
export async function reconcileFamilyGroups(
	inner: TenantDb,
	primary: PatientRecord,
	duplicate: PatientRecord,
	organizationId: string,
	filledFields: string[],
): Promise<string | undefined> {
	if (!primary.familyGroupId && duplicate.familyGroupId) {
		filledFields.push("семейная группа");
		return duplicate.familyGroupId;
	}

	if (
		primary.familyGroupId &&
		duplicate.familyGroupId &&
		primary.familyGroupId !== duplicate.familyGroupId
	) {
		const [firstFamId, secondFamId] =
			duplicate.familyGroupId < primary.familyGroupId
				? [duplicate.familyGroupId, primary.familyGroupId]
				: [primary.familyGroupId, duplicate.familyGroupId];

		const lockedFamilyRows = await inner
			.select()
			.from(familyGroups)
			.where(
				and(
					or(
						eq(familyGroups.id, firstFamId),
						eq(familyGroups.id, secondFamId),
					),
					eq(familyGroups.organizationId, organizationId),
				),
			)
			.orderBy(familyGroups.id)
			.for("update");

		const dupFamily = lockedFamilyRows.find(
			(f: { id: string }) => f.id === duplicate.familyGroupId,
		);
		const primFamily = lockedFamilyRows.find(
			(f: { id: string }) => f.id === primary.familyGroupId,
		);

		if (dupFamily && primFamily) {
			const dupBalKopCol =
				dupFamily.balanceKopecks != null ? BigInt(dupFamily.balanceKopecks) : 0n;
			const dupBalLegacyKop = BigInt(parseKopecks(dupFamily.balance));
			const dupBalKop: bigint =
				dupBalKopCol !== 0n ? dupBalKopCol : dupBalLegacyKop;
			if (dupBalKop !== 0n) {
				const primBalKopCol =
					primFamily.balanceKopecks != null ? BigInt(primFamily.balanceKopecks) : 0n;
				const primBalLegacyKop = BigInt(parseKopecks(primFamily.balance));
				const primBalKop: bigint =
					primBalKopCol !== 0n ? primBalKopCol : primBalLegacyKop;
				const totalBalKop = primBalKop + dupBalKop;
				await inner
					.update(familyGroups)
					.set({
						balance: bigintKopecksToNumericString(totalBalKop),
						balanceKopecks: totalBalKop,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(familyGroups.id, primary.familyGroupId),
							eq(familyGroups.organizationId, organizationId),
						),
					);
				// Обнуляем баланс поглощенной семейной группы
				await inner
					.update(familyGroups)
					.set({
						balance: "0.00",
						balanceKopecks: 0n,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(familyGroups.id, duplicate.familyGroupId),
							eq(familyGroups.organizationId, organizationId),
						),
					);
				filledFields.push(
					dupBalKop > 0n
						? `семейный кошелек (${bigintKopecksToNumericString(dupBalKop)} ₽ перенесено в основную группу)`
						: `семейный долг (${bigintKopecksToNumericString(dupBalKop)} ₽ перенесено в основную группу)`,
				);
			}

			// Переносим всех оставшихся членов семьи из поглощенной группы в основную
			await inner
				.update(patients)
				.set({ familyGroupId: primary.familyGroupId, updatedAt: new Date() })
				.where(
					and(
						eq(patients.familyGroupId, duplicate.familyGroupId),
						eq(patients.organizationId, organizationId),
					),
				);
		}
	}

	return undefined;
}

/**
 * Защита от автоматического назначения несовершеннолетнего, умершего или архивного
 * пациента главой / основным плательщиком `family_groups` при слиянии.
 */
export async function canPatientHeadFamilyGroup(
	inner: TenantDb,
	organizationId: string,
	patient: PatientRecord,
	dupIsDeceased: boolean,
): Promise<boolean> {
	if (dupIsDeceased || patient.status === "archived") {
		return false;
	}
	const [clinicRow] = await inner
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);
	const rawTz = clinicRow?.timezone?.trim() ?? "";
	const tz = isValidIanaTimeZone(rawTz) ? rawTz : DEFAULT_CLINIC_TIMEZONE;
	return isStrictAdultInTz(patient.birthDate, tz);
}

/**
 * Согласование профилей пациентов: перенос незаполненных полей,
 * деанонимизация, объединение заметок и административного профиля.
 */
export function reconcilePatientProfiles(
	primary: PatientRecord,
	duplicate: PatientRecord,
	filledFields: string[],
): { fill: PatientFillPayload; nextNotes: string } {
	const fill: PatientFillPayload = {};

	// Деанонимизация: если основная карта была временным анонимом (UUID_ANON),
	// а дубликат несет подтвержденное ФИО — восстанавливаем паспортное ФИО
	if (
		primary.fullName.startsWith("UUID_ANON") &&
		duplicate.fullName &&
		!duplicate.fullName.startsWith("UUID_ANON")
	) {
		fill.fullName = duplicate.fullName;
		filledFields.push("ФИО (деанонимизация)");
	}

	if (!primary.phone?.trim() && duplicate.phone?.trim()) {
		fill.phone = duplicate.phone.trim();
		filledFields.push("телефон");
	}
	if (!primary.email?.trim() && duplicate.email?.trim()) {
		fill.email = duplicate.email.trim();
		filledFields.push("почта");
	}
	if (!primary.birthDate?.trim() && duplicate.birthDate?.trim()) {
		fill.birthDate = duplicate.birthDate.trim();
		filledFields.push("дата рождения");
	}
	if (!primary.weightKg && duplicate.weightKg) {
		fill.weightKg = duplicate.weightKg;
		filledFields.push("вес (кг)");
	}

	let nextAdminProfile: Partial<PatientAdministrativeProfile> | null = primary.administrativeProfile
		? { ...primary.administrativeProfile }
		: null;
	const dupAdmin = duplicate.administrativeProfile;
	if (dupAdmin && typeof dupAdmin === "object") {
		if (!nextAdminProfile) {
			nextAdminProfile = { ...dupAdmin };
			if (dupAdmin.snils) filledFields.push("СНИЛС");
			if (dupAdmin.identityDocument) filledFields.push("документ / паспорт");
			if (dupAdmin.insurancePolicyNumber) filledFields.push("полис ОМС/ДМС");
			if (dupAdmin.taxpayerInn) filledFields.push("ИНН");
			if (dupAdmin.registrationAddress || dupAdmin.residentialAddress) filledFields.push("адрес");
			if (Array.isArray(dupAdmin.somaticAlerts) && dupAdmin.somaticAlerts.length > 0) {
				filledFields.push("аллергии и стоп-факторы");
			}
		} else {
			for (const [key, value] of Object.entries(dupAdmin)) {
				const curVal: unknown = Reflect.get(nextAdminProfile, key);
				if (key === "somaticAlerts") {
					if (Array.isArray(curVal) && Array.isArray(value)) {
						const merged = Array.from(new Set([...curVal, ...value]));
						if (merged.length > curVal.length) {
							Reflect.set(nextAdminProfile, key, merged);
							filledFields.push("аллергии и стоп-факторы");
						}
					} else if (
						(curVal === null || curVal === undefined || (Array.isArray(curVal) && curVal.length === 0)) &&
						Array.isArray(value) &&
						value.length > 0
					) {
						Reflect.set(nextAdminProfile, key, Array.from(new Set(value)));
						filledFields.push("аллергии и стоп-факторы");
					}
					continue;
				}
				const isCurEmpty =
					curVal === null ||
					curVal === undefined ||
					(typeof curVal === "string" && curVal.trim() === "");
				const isValNonEmpty =
					value !== null &&
					value !== undefined &&
					(typeof value !== "string" || value.trim() !== "");
				if (isCurEmpty && isValNonEmpty) {
					Reflect.set(nextAdminProfile, key, value);
					if (key === "snils") filledFields.push("СНИЛС");
					else if (key === "identityDocument") filledFields.push("документ / паспорт");
					else if (key === "insurancePolicyNumber") filledFields.push("полис ОМС/ДМС");
					else if (key === "taxpayerInn") filledFields.push("ИНН");
					else if (key === "registrationAddress" || key === "residentialAddress") filledFields.push("адрес");
					else if (key === "curatorId") filledFields.push("куратор лечения");
					else if (key === "loyaltyTier") filledFields.push("уровень лояльности");
				}
			}
			// Если основная карта была анонимной, а дубликат реально неанонимный с именем (не "Анонимный пациент") — снимаем флаг анонимности
			const effectivePrimaryName = (fill.fullName ?? primary.fullName).trim().toLowerCase();
			const primaryNameIsAnonymousPlaceholder =
				effectivePrimaryName === "" ||
				effectivePrimaryName.startsWith("uuid_anon") ||
				effectivePrimaryName.startsWith("анонимный пациент");
			if (
				primary.administrativeProfile?.isAnonymous &&
				!dupAdmin.isAnonymous &&
				!primaryNameIsAnonymousPlaceholder
			) {
				nextAdminProfile.isAnonymous = false;
			}
		}
	}
	if (nextAdminProfile) {
		fill.administrativeProfile = nextAdminProfile;
	}

	// Заметки не заменяются, а дописываются: в них бывает важное.
	const duplicateNotes = duplicate.notes?.trim();
	const mergedNote = `Объединено из карточки «${duplicate.fullName}»${duplicateNotes ? `. Заметки оттуда: ${duplicateNotes}` : ""}`;
	const nextNotes = primary.notes?.trim()
		? `${primary.notes.trim()}\n${mergedNote}`
		: mergedNote;

	return { fill, nextNotes };
}
