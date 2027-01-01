import { and, eq, inArray, sql } from "drizzle-orm";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { toothStateHistory, toothStates } from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	resolveMergedToothState,
	type PreviousToothStateRecord,
	type ToothStateTransitionInput,
} from "./odontogramStateMerge.js";
import { TOOTH_NUMBER_TO_JAW_CODE, parseClinicalDataFromNotes } from "./types.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const odontogramMutationLog = createApiLogger("odontogramMutationService");

function toPlainClinicalRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const rec: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		rec[k] = v;
	}
	return rec;
}

export type { ToothStateTransitionInput };

export interface FormattedToothStateRow {
	toothNumber: number;
	jawCode?: "JU" | "JL" | "C" | undefined;
	state: string;
	surfaces: unknown;
	notes: string | null;
	canalMeasurements: unknown;
	updatedAt: string | null;
	clinicalData: Record<string, unknown> | null;
	rootResorptionStage: unknown;
	rootResorption: unknown;
	mobility: number | undefined;
}

export function formatToothStateRow(row: {
	toothNumber: number;
	state: string;
	surfaces: unknown;
	notes: string | null;
	clinicalData: unknown;
	canalMeasurements: unknown;
	updatedAt: Date | null;
}): FormattedToothStateRow {
	const clin =
		toPlainClinicalRecord(row.clinicalData) ||
		parseClinicalDataFromNotes(row.notes);
	const cleanNotes =
		row.notes &&
		row.notes.trim().startsWith("{") &&
		row.notes.trim().endsWith("}")
			? null
			: row.notes;
	const jawCode = TOOTH_NUMBER_TO_JAW_CODE[row.toothNumber];
	return {
		toothNumber: row.toothNumber,
		...(jawCode ? { jawCode } : {}),
		state: row.state,
		surfaces: row.surfaces,
		notes: cleanNotes,
		canalMeasurements: row.canalMeasurements ?? null,
		updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
		clinicalData: clin,
		rootResorptionStage: clin?.resorptionStage ?? undefined,
		rootResorption: clin?.resorptionStage ?? undefined,
		mobility: (clin?.mobility ?? clin?.mobilityDegree) as number | undefined,
	};
}

function parseIncomingNotesAndClinical(
	clinicalData: ToothStateTransitionInput["clinicalData"],
	notes: ToothStateTransitionInput["notes"],
): {
	incomingClinicalData: Record<string, unknown> | null;
	incomingDoctorNotes: string | null | undefined;
} {
	let incomingClinicalData: Record<string, unknown> | null =
		toPlainClinicalRecord(clinicalData);
	let incomingDoctorNotes: string | null | undefined = notes;

	if (
		typeof incomingDoctorNotes === "string" &&
		incomingDoctorNotes.trim().startsWith("{") &&
		incomingDoctorNotes.trim().endsWith("}")
	) {
		try {
			const parsed: unknown = JSON.parse(incomingDoctorNotes);
			const parsedRecord = toPlainClinicalRecord(parsed);
			if (parsedRecord) {
				if (!incomingClinicalData) {
					incomingClinicalData = parsedRecord;
				}
				const rawDoctorNotes = parsedRecord.doctorNotes;
				const rawNotes = parsedRecord.notes;
				const innerNotes = rawDoctorNotes ?? rawNotes;
				incomingDoctorNotes =
					typeof innerNotes === "string" && !innerNotes.trim().startsWith("{")
						? innerNotes
						: null;
			}
		} catch (err: unknown) {
			odontogramMutationLog.warn(
				{ err: safeLogError(err) },
				"Failed to parse incoming JSON tooth notes in odontogram mutation",
			);
		}
	}

	return { incomingClinicalData, incomingDoctorNotes };
}

export interface ToothStateMutationBatchOptions {
	skipBroadcast?: boolean | undefined;
	skipReadBack?: boolean | undefined;
	prelockedPreviousStates?: ReadonlyArray<PreviousToothStateRecord> | undefined;
}

export async function applyToothStateMutationsBatch(
	organizationId: string,
	patientId: string,
	actorUserId: string | null,
	items: ReadonlyArray<ToothStateTransitionInput>,
	options?: ToothStateMutationBatchOptions,
	externalTx?: TenantDb,
): Promise<FormattedToothStateRow[]> {
	const skipBroadcast = options?.skipBroadcast ?? false;
	const skipReadBack = (options?.skipReadBack ?? false) && skipBroadcast;
	const normalizedItems = items
		.map((data) => ({
			data,
			toothNumbers: [...new Set<number>(data.toothNumbers)].sort((a, b) => a - b),
		}))
		.filter((entry) => entry.toothNumbers.length > 0);
	if (normalizedItems.length === 0) return [];

	const allToothNumbers = Array.from(
		new Set<number>(normalizedItems.flatMap((entry) => entry.toothNumbers)),
	).sort((a, b) => a - b);

	const now = new Date();
	const maxFutureSkewMs = 60 * 1000;

	const runInTx = async (tx: TenantDb): Promise<FormattedToothStateRow[]> => {
		const previousStates = options?.prelockedPreviousStates
			? options.prelockedPreviousStates
			: await tx
					.select({
						toothNumber: toothStates.toothNumber,
						state: toothStates.state,
						surfaces: toothStates.surfaces,
						notes: toothStates.notes,
						clinicalData: toothStates.clinicalData,
						canalMeasurements: toothStates.canalMeasurements,
						updatedAt: toothStates.updatedAt,
						version: toothStates.version,
					})
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, organizationId),
							eq(toothStates.patientId, patientId),
							inArray(toothStates.toothNumber, allToothNumbers),
						),
					)
					.orderBy(toothStates.toothNumber)
					.for("update");

		const previousByTooth = new Map<number, PreviousToothStateRecord>(
			(previousStates as PreviousToothStateRecord[]).map((row) => [
				row.toothNumber,
				row,
			]),
		);

		const historyToInsert: (typeof toothStateHistory.$inferInsert)[] = [];
		const statesByToothNumber = new Map<number, typeof toothStates.$inferInsert>();

		for (const { data, toothNumbers } of normalizedItems) {
			const incomingRawTime = data.updatedAt
				? new Date(data.updatedAt).getTime()
				: now.getTime();
			const boundedIncomingTime = Math.min(
				incomingRawTime,
				now.getTime() + maxFutureSkewMs,
			);
			const incomingUpdatedAt = new Date(boundedIncomingTime);
			const incomingVersion = data.version ?? 1;
			const { incomingClinicalData, incomingDoctorNotes } =
				parseIncomingNotesAndClinical(data.clinicalData, data.notes);

			for (const toothNumber of toothNumbers) {
				const prev = previousByTooth.get(toothNumber);
				const prevTime = prev?.updatedAt ? new Date(prev.updatedAt).getTime() : 0;
				const prevVersion = prev?.version ?? 0;
				const incomingTime = incomingUpdatedAt.getTime();

				const incomingWins =
					!prev ||
					incomingTime > prevTime ||
					(incomingTime === prevTime && incomingVersion >= prevVersion);

				const effectiveCanalMeasurements =
					data.canalMeasurements !== undefined
						? data.canalMeasurements
						: prev?.canalMeasurements ?? null;

				if (incomingWins) {
					const prevClinical =
						toPlainClinicalRecord(prev?.clinicalData) ||
						parseClinicalDataFromNotes(prev?.notes);
					const merged = resolveMergedToothState({
						toothNumber,
						prev,
						prevClinical,
						incomingClinicalData,
						incomingDoctorNotes,
						incomingUpdatedAt,
						data,
					});
					const nextVersion = Math.max(prevVersion + 1, incomingVersion, 1);

					historyToInsert.push({
						organizationId,
						patientId,
						visitId: data.visitId ?? null,
						toothNumber,
						previousState: prev?.state ?? null,
						newState: merged.historyNewState,
						previousSurfaces: prev?.surfaces ?? null,
						newSurfaces: merged.effectiveSurfaces || null,
						clinicalData: merged.effectiveClinicalData,
						canalMeasurements: effectiveCanalMeasurements,
						changedByUserId: actorUserId,
						reason: merged.historyReason,
						changedAt: incomingUpdatedAt,
					});

					const nextStateRow: typeof toothStates.$inferInsert = {
						organizationId,
						patientId,
						toothNumber,
						state: merged.effectiveState,
						surfaces: merged.effectiveSurfaces || null,
						notes: merged.effectiveNotes,
						clinicalData: merged.effectiveClinicalData,
						canalMeasurements: effectiveCanalMeasurements,
						updatedAt: incomingUpdatedAt,
						isSynced: false,
						version: nextVersion,
					};
					statesByToothNumber.set(toothNumber, nextStateRow);
					previousByTooth.set(toothNumber, {
						toothNumber,
						state: merged.effectiveState,
						surfaces: merged.effectiveSurfaces || null,
						notes: merged.effectiveNotes,
						clinicalData: merged.effectiveClinicalData,
						canalMeasurements: effectiveCanalMeasurements,
						updatedAt: incomingUpdatedAt,
						version: nextVersion,
					});
				} else {
					historyToInsert.push({
						organizationId,
						patientId,
						visitId: data.visitId ?? null,
						toothNumber,
						previousState: null,
						newState: data.state,
						previousSurfaces: null,
						newSurfaces: data.surfaces || null,
						clinicalData: toPlainClinicalRecord(data.clinicalData),
						canalMeasurements: effectiveCanalMeasurements,
						changedByUserId: actorUserId,
						reason: data.reason || "Оффлайн-синхронизация (LWW архив)",
						changedAt: incomingUpdatedAt,
					});
				}
			}
		}

		if (historyToInsert.length > 0) {
			await tx.insert(toothStateHistory).values(historyToInsert);
		}
		const statesToInsert = Array.from(statesByToothNumber.values());
		if (statesToInsert.length > 0) {
			await tx
				.insert(toothStates)
				.values(statesToInsert)
				.onConflictDoUpdate({
					target: [
						toothStates.organizationId,
						toothStates.patientId,
						toothStates.toothNumber,
					],
					set: {
						state: sql`excluded.state`,
						surfaces: sql`excluded.surfaces`,
						notes: sql`excluded.notes`,
						clinicalData: sql`excluded.clinical_data`,
						canalMeasurements: sql`excluded.canal_measurements`,
						updatedAt: sql`excluded.updated_at`,
						isSynced: sql`excluded.is_synced`,
						version: sql`excluded.version`,
					},
				});
		}

		if (skipReadBack) {
			return [];
		}

		const currentStates = await tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
				surfaces: toothStates.surfaces,
				notes: toothStates.notes,
				clinicalData: toothStates.clinicalData,
				canalMeasurements: toothStates.canalMeasurements,
				updatedAt: toothStates.updatedAt,
			})
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, organizationId),
					eq(toothStates.patientId, patientId),
					inArray(toothStates.toothNumber, allToothNumbers),
				),
			);

		const formatted = currentStates.map(formatToothStateRow);
		if (!skipBroadcast) {
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "UPDATE_ODONTOGRAM",
					payload: { patientId, states: formatted },
				});
			});
		}
		return formatted;
	};

	return externalTx
		? await runInTx(externalTx)
		: await withTenantWriteCtx(organizationId, runInTx);
}

export async function applyToothStateMutation(
	organizationId: string,
	patientId: string,
	actorUserId: string | null,
	data: ToothStateTransitionInput,
	skipBroadcast = false,
	externalTx?: TenantDb,
): Promise<FormattedToothStateRow[]> {
	return applyToothStateMutationsBatch(
		organizationId,
		patientId,
		actorUserId,
		[data],
		{ skipBroadcast },
		externalTx,
	);
}
