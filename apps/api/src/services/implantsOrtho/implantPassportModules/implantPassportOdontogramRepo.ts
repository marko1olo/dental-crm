import { and, asc, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { toothStateHistory, toothStates } from "../../../db/schema.js";
import { buildToothImplantMerge } from "./implantPassport.pure.js";

export async function upsertToothImplantStateInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		patientId: string;
		toothNumber: number;
		visitId: string | null | undefined;
		actorUserId: string | null;
		systemName: string | null | undefined;
		resolvedLot: string;
		resolvedSerial: string | null;
		now: Date;
	},
): Promise<void> {
	const [existingTooth] = await tx
		.select()
		.from(toothStates)
		.where(
			and(
				eq(toothStates.organizationId, params.organizationId),
				eq(toothStates.patientId, params.patientId),
				eq(toothStates.toothNumber, params.toothNumber),
			),
		)
		.orderBy(asc(toothStates.id))
		.for("update")
		.limit(1);

	const { mergedSurfaces, mergedNotes } = buildToothImplantMerge({
		existingSurfaces: existingTooth?.surfaces,
		existingNotes: existingTooth?.notes,
		systemName: params.systemName,
		resolvedLot: params.resolvedLot,
		resolvedSerial: params.resolvedSerial,
	});

	if (existingTooth) {
		await tx
			.update(toothStates)
			.set({
				state: "Implant",
				surfaces: mergedSurfaces,
				notes: mergedNotes,
				updatedAt: params.now,
			})
			.where(
				and(
					eq(toothStates.organizationId, params.organizationId),
					eq(toothStates.patientId, params.patientId),
					eq(toothStates.toothNumber, params.toothNumber),
				),
			);
	} else {
		await tx.insert(toothStates).values({
			organizationId: params.organizationId,
			patientId: params.patientId,
			toothNumber: params.toothNumber,
			state: "Implant",
			surfaces: mergedSurfaces,
			notes: mergedNotes,
		});
	}

	await tx.insert(toothStateHistory).values({
		organizationId: params.organizationId,
		patientId: params.patientId,
		toothNumber: params.toothNumber,
		previousState: existingTooth?.state ?? null,
		newState: "Implant",
		changedByUserId: params.actorUserId,
		visitId: params.visitId ?? null,
	});
}
