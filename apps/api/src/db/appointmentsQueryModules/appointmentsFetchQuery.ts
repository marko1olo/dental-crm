import { and, asc, eq } from "drizzle-orm";
import type { DbClientOrTransaction } from "../../routes/appointments/types.js";
import { appointments as inMemoryAppointments } from "../../sampleData.js";
import { db } from "../client.js";
import * as schema from "../schema.js";
import { useInMemory } from "./emergencyBookingCheck.js";

export async function getAppointmentByIdInDb(
	organizationId: string,
	id: string,
	tx: DbClientOrTransaction = db,
	options?: { forUpdate?: boolean | undefined },
) {
	if (useInMemory()) {
		return inMemoryAppointments.find((a) => a.id === id) ?? null;
	}
	const baseQuery = tx
		.select()
		.from(schema.appointments)
		.where(
			and(
				eq(schema.appointments.organizationId, organizationId),
				eq(schema.appointments.id, id),
			),
		);
	const [res] = options?.forUpdate
		? await baseQuery.orderBy(asc(schema.appointments.id)).for("update").limit(1)
		: await baseQuery.limit(1);
	return res || null;
}
