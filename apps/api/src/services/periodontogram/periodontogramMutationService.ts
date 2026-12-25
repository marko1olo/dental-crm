/**
 * apps/api/src/services/periodontogram/periodontogramMutationService.ts
 *
 * Atomic batch mutations for periodontogram examinations, teeth, and sites.
 * Eliminates N+1 transactional loops via PostgreSQL ON CONFLICT DO UPDATE batching.
 * Mandate 8b: File <= 300 lines (Sweet Spot 200-300 lines).
 */

import { SEPA_PERMANENT_TEETH } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	patients,
	periodontogramSnapshots,
	periodontogramTeeth,
	toothStates,
	visits,
} from "../../db/schema.js";
import { computeSnapshotIndices, type PeriodontogramSnapshotIndices } from "../periodontogramIndices.js";
import {
	ensurePerioPatientExists,
	isPerioDemoContext,
	type PerioDemoContextOptions,
	resolveExistingPerioUserId,
} from "./periodontogramDemoHelper.js";
import {
	fetchSnapshotTeethAndSites,
} from "./periodontogramQueryService.js";
import {
	batchUpsertSites,
	batchUpsertTeeth,
	type PeriodontogramSnapshotWithTeeth,
	type UpsertPatientFullPeriodontogramParams,
} from "./periodontogramBatchMappers.js";

export * from "./periodontogramBatchMappers.js";

class PeriodontogramHttpError extends Error {
	public readonly statusCode: number;
	public readonly code: string;

	constructor(message: string, statusCode: number, code: string) {
		super(message);
		this.name = "PeriodontogramHttpError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractPgErrorCodeAndMessage(err: unknown): { code: string | undefined; message: string } {
	if (!isPlainObject(err) && !(err instanceof Error)) {
		return { code: undefined, message: String(err) };
	}
	const directCode = Object.getOwnPropertyDescriptor(err, "code")?.value;
	const cause = Object.getOwnPropertyDescriptor(err, "cause")?.value;
	const causeCode =
		isPlainObject(cause) || cause instanceof Error
			? Object.getOwnPropertyDescriptor(cause, "code")?.value
			: undefined;
	const code =
		typeof directCode === "string"
			? directCode
			: typeof causeCode === "string"
				? causeCode
				: undefined;
	const message = err instanceof Error ? err.message : String(Object.getOwnPropertyDescriptor(err, "message")?.value ?? err);
	return { code, message };
}

export async function createDraftWithInitialTeeth(
	orgId: string,
	patientId: string,
	recordedByUserId: string | null,
	visitId?: string | null,
	rawPatientId?: string | null,
	executor?: TenantDb,
	demoOptions?: PerioDemoContextOptions,
) {
	const executeDraftCreation = async (tx: TenantDb) => {
		const validUserId = await resolveExistingPerioUserId(orgId, recordedByUserId, tx);
		const existingStates = await tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
			})
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, orgId),
					eq(toothStates.patientId, patientId),
				),
			);

		const statesMap = new Map<number, string>();
		for (const row of existingStates) {
			statesMap.set(row.toothNumber, row.state);
		}

		await ensurePerioPatientExists(tx, orgId, patientId, rawPatientId, demoOptions);
		const [newDraft] = await tx
			.insert(periodontogramSnapshots)
			.values({
				organizationId: orgId,
				patientId,
				visitId: visitId ?? null,
				status: "draft",
				recordedAt: new Date(),
				recordedByUserId: validUserId,
			})
			.returning();

		if (!newDraft) {
			throw new Error("FailedToCreateDraftSnapshot");
		}

		const teethToInsert = SEPA_PERMANENT_TEETH.map((toothNumber) => {
			const rawState = (statesMap.get(toothNumber) ?? "").toLowerCase();
			const isMissing =
				rawState.includes("missing") ||
				rawState.includes("absent") ||
				rawState.includes("extracted") ||
				rawState.includes("отсутств") ||
				rawState.includes("удален");
			const isImplant =
				rawState.includes("implant") || rawState.includes("имплант");

			return {
				snapshotId: newDraft.id,
				toothNumber,
				isPresent: !isMissing,
				isImplant: isImplant,
			};
		});

		const insertedTeeth = await tx
			.insert(periodontogramTeeth)
			.values(teethToInsert)
			.returning();

		return {
			...newDraft,
			teeth: insertedTeeth
				.sort((a, b) => a.toothNumber - b.toothNumber)
				.map((t) => ({ ...t, sites: [] })),
		};
	};

	if (!executor) {
		return await withTenantWriteCtx(orgId, async (tx) => await executeDraftCreation(tx));
	}
	return await executeDraftCreation(executor);
}

/**
 * Upserts a full periodontogram draft or closed record for a patient (Медицинская карта приёма).
 * Creates draft if none exists, batch updates teeth, batch upserts sites, and calculates indices on close.
 */
export async function upsertPatientFullPeriodontogram({
	orgId,
	patientId,
	rawPatientId,
	visitId,
	recordedByUserId,
	teeth = [],
	sites = [],
	notes,
	status,
	autoClose = false,
	psrData,
	tx: externalTx,
	demoOptions,
}: UpsertPatientFullPeriodontogramParams) {
	try {
		const run = async (tx: TenantDb) => {
			const validRecordedByUserId = await resolveExistingPerioUserId(
				orgId,
				recordedByUserId,
				tx,
			);
			// Проверяем существование пациента в базе данных (Мандаты 8z / 8wy)
			const [existingPatient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.limit(1);

			if (!existingPatient && !isPerioDemoContext(orgId, patientId, rawPatientId, demoOptions)) {
				throw new PeriodontogramHttpError("Пациент не найден", 404, "PatientNotFound");
			}

			if (visitId) {
				const [visitRow] = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(
						and(
							eq(visits.id, visitId),
							eq(visits.organizationId, orgId),
							eq(visits.patientId, patientId),
						),
					)
					.limit(1);
				if (!visitRow) {
					throw new PeriodontogramHttpError("Визит не найден", 404, "VisitNotFound");
				}
			}

			// Find existing draft snapshot or create a new one within same transaction
			let [activeDraft] = await tx
				.select()
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, orgId),
						eq(periodontogramSnapshots.patientId, patientId),
						eq(periodontogramSnapshots.status, "draft"),
					),
				)
				.orderBy(asc(periodontogramSnapshots.id))
				.limit(1)
				.for("update");

			if (!activeDraft) {
				activeDraft = await createDraftWithInitialTeeth(
					orgId,
					patientId,
					validRecordedByUserId,
					visitId,
					rawPatientId,
					tx,
					demoOptions,
				);
			}
			// Update visitId if provided and different
			if (visitId !== undefined && activeDraft.visitId !== visitId) {
				await tx
					.update(periodontogramSnapshots)
					.set({ visitId: visitId ?? null, updatedAt: new Date() })
					.where(
						and(
							eq(periodontogramSnapshots.id, activeDraft.id),
							eq(periodontogramSnapshots.organizationId, orgId),
						),
					);
				activeDraft.visitId = visitId ?? null;
			}

			// 1. Пакетное обновление параметров зубов (1 запрос вместо 32)
			if (teeth && teeth.length > 0) {
				await batchUpsertTeeth(tx, activeDraft.id, teeth);

				// SEV-2.1: Пакетная синхронизация подвижности (mobility) в tooth_states.clinical_data в рамках транзакции tx
				const mobilityByTooth = new Map<number, number>();
				for (const t of teeth) {
					const toothNum = t.toothNumber ?? t.tooth_number;
					if (typeof toothNum !== "number" || t.mobility === undefined || t.mobility === null) continue;
					const mobilityVal = Number(t.mobility);
					if (Number.isInteger(mobilityVal) && mobilityVal >= 0 && mobilityVal <= 3) {
						mobilityByTooth.set(toothNum, mobilityVal);
					}
				}

				if (mobilityByTooth.size > 0) {
					const now = new Date();
					const mobilityRows = [...mobilityByTooth.entries()].map(([toothNumber, mobility]) => ({
						organizationId: orgId,
						patientId,
						toothNumber,
						state: "healthy",
						clinicalData: { mobility },
						isSynced: false,
						updatedAt: now,
					}));
					await tx
						.insert(toothStates)
						.values(mobilityRows)
						.onConflictDoUpdate({
							target: [
								toothStates.organizationId,
								toothStates.patientId,
								toothStates.toothNumber,
							],
							set: {
								clinicalData: sql`coalesce(${toothStates.clinicalData}, '{}'::jsonb) || jsonb_build_object('mobility', excluded.clinical_data->'mobility')`,
								updatedAt: now,
							},
						});
				}
			}

			// 2. Пакетное обновление сайтов зондирования (1 запрос вместо 192)
			if (sites && sites.length > 0) {
				const dbTeeth = await tx
					.select({
						id: periodontogramTeeth.id,
						toothNumber: periodontogramTeeth.toothNumber,
					})
					.from(periodontogramTeeth)
					.where(eq(periodontogramTeeth.snapshotId, activeDraft.id));

				const toothIdMap = new Map<number, string>();
				for (const dt of dbTeeth) {
					toothIdMap.set(dt.toothNumber, dt.id);
				}

				await batchUpsertSites(tx, activeDraft.id, sites, toothIdMap);
			}

			// 3. Update notes if provided
			if (notes !== undefined) {
				await tx
					.update(periodontogramSnapshots)
					.set({ notes, updatedAt: new Date() })
					.where(
						and(
							eq(periodontogramSnapshots.id, activeDraft.id),
							eq(periodontogramSnapshots.organizationId, orgId),
						),
					);
			}

			// 4. Close examination if requested
			const shouldClose = status === "closed" || autoClose;
			let finalRecord: PeriodontogramSnapshotWithTeeth;
			if (shouldClose) {
				const { teeth: currentTeeth, sites: currentSites } =
					await fetchSnapshotTeethAndSites(activeDraft.id, tx);
				const computedIndices = computeSnapshotIndices(currentTeeth, currentSites);
				const baseIndices: Record<string, unknown> = isPlainObject(activeDraft.indices)
					? activeDraft.indices
					: {};
				const mergedIndices = {
					...baseIndices,
					...computedIndices,
					...(psrData ? { psrData } : {}),
				};

				const [closedSnap] = await tx
					.update(periodontogramSnapshots)
					.set({
						status: "closed",
						closedAt: new Date(),
						closedByUserId: validRecordedByUserId,
						indices: mergedIndices,
						...(notes !== undefined ? { notes } : {}),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(periodontogramSnapshots.id, activeDraft.id),
							eq(periodontogramSnapshots.organizationId, orgId),
							eq(periodontogramSnapshots.status, "draft"),
						),
					)
					.returning();

				if (!closedSnap) {
					throw new Error("FailedToClosePeriodontogramSnapshot");
				}
				const { formattedTeeth } = await fetchSnapshotTeethAndSites(activeDraft.id, tx);
				finalRecord = {
					...closedSnap,
					teeth: formattedTeeth,
				};
			} else {
				if (psrData) {
					const existingIndices: Record<string, unknown> = isPlainObject(activeDraft.indices)
						? activeDraft.indices
						: {};
					const mergedIndices: Record<string, unknown> = {
						...existingIndices,
						psrData,
					};
					await tx
						.update(periodontogramSnapshots)
						.set({
							indices: mergedIndices,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(periodontogramSnapshots.id, activeDraft.id),
								eq(periodontogramSnapshots.organizationId, orgId),
							),
						);
				}

				const [updatedSnap] = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(eq(periodontogramSnapshots.id, activeDraft.id))
					.limit(1);

				if (!updatedSnap) {
					throw new Error("PeriodontogramSnapshotNotFound");
				}
				const { formattedTeeth } = await fetchSnapshotTeethAndSites(activeDraft.id, tx);
				finalRecord = {
					...updatedSnap,
					teeth: formattedTeeth,
				};
			}

			return finalRecord;
		};
		return externalTx ? await run(externalTx) : await withTenantWriteCtx(orgId, run);
	} catch (err: unknown) {
		const { code: pgCode, message: errMsg } = extractPgErrorCodeAndMessage(err);
		const isForeignKey =
			pgCode === "23503" ||
			errMsg.includes("foreign key") ||
			errMsg.includes("violates foreign key");

		if (isForeignKey) {
			throw new PeriodontogramHttpError("Пациент или организация не найдены", 404, "PatientNotFound");
		}

		throw err;
	}
}
