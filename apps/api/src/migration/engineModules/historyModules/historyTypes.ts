import type { MigrationEntityKind } from "@dental/shared";
import type { migrationRuns } from "../../../db/schema.js";
import type { RollbackOutcome } from "../types.js";

export type MigrationRunRow = typeof migrationRuns.$inferSelect;

export interface HistoryEntityLinkRow {
	id: string;
	entityKind: MigrationEntityKind;
	sourceEntityId: string;
	targetEntityId: string;
}

export interface UnknownRollbackGroups {
	imaging: string[];
	inventory: string[];
	invoice: string[];
	familyGroup: string[];
	clinic: string[];
	other: string[];
}

export interface GroupedRollbackLinks {
	byKind: Map<MigrationEntityKind, string[]>;
	unknownGroups: UnknownRollbackGroups;
}

export interface RollbackRunInput {
	organizationId: string;
	runId: string;
	actorUserId?: string | null;
}

export interface RollbackRunResult {
	outcomes: RollbackOutcome[];
	status: "rolled_back";
	retainedPatientsCount: number;
	message: string;
}
