import { and, asc, eq } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import { medflexDoctorMappings, users } from "../../../../db/schema.js";
import { UUID_RE } from "./slotCoordinatorHelpers.js";

export async function resolveDoctorForWebhookInTx(
	tx: TenantDb,
	organizationId: string,
	rawDoctorId: string | undefined,
): Promise<{ ok: true; doctorId: string } | { ok: false; statusCode: number; error: string; message: string }> {
	if (rawDoctorId) {
		const [mapping] = await tx
			.select({ staffId: medflexDoctorMappings.staffId })
			.from(medflexDoctorMappings)
			.where(
				and(
					eq(medflexDoctorMappings.organizationId, organizationId),
					eq(medflexDoctorMappings.externalDoctorId, rawDoctorId),
					eq(medflexDoctorMappings.isSyncEnabled, true),
				),
			)
			.limit(1);
		if (mapping) {
			return { ok: true, doctorId: mapping.staffId };
		}

		if (UUID_RE.test(rawDoctorId)) {
			const [doc] = await tx
				.select({ id: users.id })
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						eq(users.id, rawDoctorId),
						eq(users.isActive, true),
					),
				)
				.limit(1);
			if (doc) {
				return { ok: true, doctorId: doc.id };
			}
		}

		return {
			ok: false,
			statusCode: 404,
			error: "DoctorNotFound",
			message: `Врач с идентификатором '${rawDoctorId}' не найден в клинике.`,
		};
	}

	// Соло-врач без явного doctorId допустим строго если в клинике ровно 1 активный врач
	const doctors = await tx
		.select({ id: users.id })
		.from(users)
		.where(
			and(
				eq(users.organizationId, organizationId),
				eq(users.isActive, true),
				eq(users.role, "doctor"),
			),
		)
		.orderBy(asc(users.id))
		.limit(2);

	if (doctors.length === 1 && doctors[0]) {
		return { ok: true, doctorId: doctors[0].id };
	}

	return {
		ok: false,
		statusCode: 400,
		error: "MissingDoctorId",
		message: "В запросе на бронирование необходимо указать doctorId.",
	};
}
