import {
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "../auth.js";
import { appointments } from "../schedule/appointmentsTable.js";

/**
 * Короткие коды для ссылок «подтвердить» и «отменить» приём.
 */
export const appointmentActionCodes = pgTable(
	"appointment_action_codes",
	{
		code: text("code").primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		appointmentId: uuid("appointment_id")
			.notNull()
			// SAFE CASCADE: ephemeral one-time appointment action token
			.references(() => appointments.id, { onDelete: "cascade" }),
		action: text("action").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		usedAt: timestamp("used_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		appointmentActionUnique: unique(
			"appointment_action_codes_appointment_action_unique",
		).on(table.appointmentId, table.action),
	}),
);

export type AppointmentActionCodeRow = typeof appointmentActionCodes.$inferSelect;
export type NewAppointmentActionCodeRow = typeof appointmentActionCodes.$inferInsert;
