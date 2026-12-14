import {
	index,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "../auth.js";
import { patients } from "./patientCore.js";

/**
 * Зафиксированные решения по парам потенциальных дублей карт пациентов.
 */
export const patientDuplicateDecisions = pgTable(
	"patient_duplicate_decisions",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		leftPatientId: uuid("left_patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		rightPatientId: uuid("right_patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		decision: text("decision").notNull(),
		decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
		decidedAt: timestamp("decided_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		reason: text("reason"),
		movedRowsJson: text("moved_rows_json"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		pairUnique: unique("patient_duplicate_decisions_pair_unique").on(
			table.organizationId,
			table.leftPatientId,
			table.rightPatientId,
		),
		orgIdx: index("patient_duplicate_decisions_org_idx").on(
			table.organizationId,
			table.decidedAt,
		),
	}),
);

export type PatientDuplicateDecisionRow =
	typeof patientDuplicateDecisions.$inferSelect;
export type NewPatientDuplicateDecisionRow =
	typeof patientDuplicateDecisions.$inferInsert;
