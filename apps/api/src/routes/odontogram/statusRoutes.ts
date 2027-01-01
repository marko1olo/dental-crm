import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantQueryContext,
	type VerifiedPrincipal,
} from "../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import { toothStates } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	applyToothStateMutation,
	formatToothStateRow,
	type FormattedToothStateRow,
} from "./odontogramMutationService.js";
import { ensurePatientInOrganization } from "./planHelpers.js";
import {
	UUID_SHAPE,
	batchToothStateSchema,
	odontogramStatusMutationSchema,
} from "./types.js";

const ODONTOGRAM_STATUS_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function readPatientIdParam(request: FastifyRequest): string {
	if (typeof request.params !== "object" || request.params === null) return "";
	const value = Reflect.get(request.params, "patientId");
	return typeof value === "string" ? value : "";
}

function readUserRole(request: FastifyRequest): string | null {
	if ("user" in request && typeof request.user === "object" && request.user !== null) {
		const role = Reflect.get(request.user, "role");
		return typeof role === "string" ? role : null;
	}
	return null;
}

async function assertClinicalWriteAccess(
	principal: VerifiedPrincipal | null,
	organizationId: string,
	patientId: string | null,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	const staffRole = principal?.role ?? readUserRole(request);
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (evalAccess.hasClinicalAccess) {
		return true;
	}
	if (patientId && UUID_SHAPE.test(patientId)) {
		const exists = await ensurePatientInOrganization(patientId, organizationId, tx);
		if (exists) {
			await auditMedicalAccessFromRequest(request, {
				organizationId,
				patientId,
				action: "ACCESS_DENIED_ODONTOGRAM_WRITE",
				diagnosis: "Попытка несанкционированного изменения зубной формулы (152-ФЗ)",
				tx,
			});
		}
	}
	void reply.code(403).send({
		error: "PermissionDenied",
		permission: "clinical.write",
		role: staffRole,
		message: `Отказ в изменении зубной формулы (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
	});
	return false;
}

function normalizeSurfacesList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	return value.filter((item): item is string => typeof item === "string");
}

export function registerStatusRoutes(app: FastifyInstance) {
	const getToothStatesHandler = async ({
		tx,
		principal,
		organizationId,
		request,
		reply,
		afterRead,
	}: TenantQueryContext) => {
		const patientId = readPatientIdParam(request);
		if (!UUID_SHAPE.test(patientId)) {
			return reply.code(400).send({ error: "InvalidPatientId" });
		}

		// 152-ФЗ / 323-ФЗ ст. 13: Доступ к зубной формуле и диагнозам разрешен ТОЛЬКО клиническому персоналу
		const staffRole = principal?.role ?? readUserRole(request);

		if (!staffRole) {
			const exists = await ensurePatientInOrganization(patientId, organizationId, tx);
			if (!exists) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId,
					patientId,
					action: "ACCESS_DENIED_ODONTOGRAM",
					diagnosis:
						"Попытка анонимного доступа к зубной формуле без токена медработника (152-ФЗ)",
				});
			});
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.read",
				role: null,
				message:
					"Отказ в доступе к зубной формуле и диагнозам (152-ФЗ / 323-ФЗ ст. 13): требуется авторизованный токен медработника",
			});
		}

		const evalAccess = evaluateClinicalAccess(staffRole, {
			clinicalRole: principal?.clinicalRole ?? null,
			canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
			isMedicalWorker: principal?.isMedicalWorker,
		});

		if (!evalAccess.hasClinicalAccess) {
			const exists = await ensurePatientInOrganization(patientId, organizationId, tx);
			if (!exists) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId,
					patientId,
					action: "ACCESS_DENIED_ODONTOGRAM",
					diagnosis: "Попытка несанкционированного доступа к зубной формуле (152-ФЗ)",
				});
			});
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.read",
				role: staffRole,
				message: `Отказ в доступе к зубной формуле и диагнозам (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
			});
		}

		if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
			return reply.code(404).send({ error: "PatientNotFound" });
		}
		const rawStates = await tx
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
				),
			);

		afterRead(async () => {
			await auditMedicalAccessFromRequest(request, {
				organizationId,
				patientId,
				action: "VIEW_ODONTOGRAM",
				diagnosis: "Зубная формула и одонтограмма (32 зуба)",
			});
		});

		const states = rawStates.map(formatToothStateRow);
		return reply.send({ success: true, states });
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: getToothStatesHandler,
	});

	const postToothStateMutationHandler = async (
		principal: VerifiedPrincipal | null,
		organizationId: string,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		if (!(await assertClinicalWriteAccess(principal, organizationId, null, tx, request, reply))) {
			return reply;
		}
		const parsed = odontogramStatusMutationSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ToothStateValidationError",
				message: "Ошибка валидации зубной формулы. Проверьте номер зуба и статус.",
				details: parsed.error.format(),
			});
		}

		const patientId = parsed.data.patientId;
		if (!patientId || !UUID_SHAPE.test(patientId)) {
			return reply.code(400).send({
				error: "InvalidPatientId",
				message: "Требуется корректный идентификатор пациента (patientId UUID)",
			});
		}

		const toothNumbers =
			parsed.data.toothNumbers ??
			(parsed.data.toothNumber !== undefined ? [parsed.data.toothNumber] : []);
		const actorUserId = principal?.userId ?? null;

		if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
			return reply.code(404).send({ error: "PatientNotFound" });
		}
		const inserted = await applyToothStateMutation(
			organizationId,
			patientId,
			actorUserId,
			{
				...parsed.data,
				toothNumbers,
				surfaces: normalizeSurfacesList(parsed.data.surfaces),
			},
			false,
			tx,
		);

		return reply.send({
			success: true,
			states: inserted,
			status: inserted[0]?.state ?? parsed.data.state,
		});
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/odontogram/status",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) =>
			postToothStateMutationHandler(principal, organizationId, tx, request, reply),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/odontogram/status",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const patientId = readPatientIdParam(request);
			if (!(await assertClinicalWriteAccess(principal, organizationId, patientId, tx, request, reply))) {
				return reply;
			}
			if (!UUID_SHAPE.test(patientId)) {
				return reply.code(400).send({ error: "InvalidPatientId" });
			}

			const bodyObj =
				typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
					? request.body
					: {};
			const parsed = odontogramStatusMutationSchema.safeParse({
				...bodyObj,
				patientId,
			});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ToothStateValidationError",
					message: "Ошибка валидации зубной формулы.",
					details: parsed.error.format(),
				});
			}

			const toothNumbers =
				parsed.data.toothNumbers ??
				(parsed.data.toothNumber !== undefined ? [parsed.data.toothNumber] : []);
			const actorUserId = principal?.userId ?? null;

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			const inserted = await applyToothStateMutation(
				organizationId,
				patientId,
				actorUserId,
				{
					...parsed.data,
					toothNumbers,
					surfaces: normalizeSurfacesList(parsed.data.surfaces),
				},
				false,
				tx,
			);

			return reply.send({
				success: true,
				states: inserted,
				status: inserted[0]?.state ?? parsed.data.state,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/tooth-states/batch",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const patientId = readPatientIdParam(request);
			if (!(await assertClinicalWriteAccess(principal, organizationId, patientId, tx, request, reply))) {
				return reply;
			}
			if (!UUID_SHAPE.test(patientId)) {
				return reply.code(400).send({ error: "InvalidPatientId" });
			}

			const parsed = batchToothStateSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ToothStateValidationError",
					message:
						"Ошибка валидации зубной формулы. Проверьте номера зубов и статус.",
					details: parsed.error.format(),
				});
			}

			const actorUserId = principal?.userId ?? null;
			const updates = parsed.data.updates;
			if (updates && updates.length > 0) {
				const sortedUpdates = [...updates].sort(
					(a, b) => a.toothNumber - b.toothNumber,
				);
				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					return reply.code(404).send({ error: "PatientNotFound" });
				}
				const collected: FormattedToothStateRow[] = [];
				for (const u of sortedUpdates) {
					const res = await applyToothStateMutation(
						organizationId,
						patientId,
						actorUserId,
						{
							toothNumbers: [u.toothNumber],
							state: u.state ?? "Healthy",
							surfaces: u.surfaces,
							resorptionStage: u.resorptionStage,
							mobility: u.mobility ?? u.mobilityDegree,
							mobilityDegree: u.mobilityDegree ?? u.mobility,
							isPrimaryPediatric:
								u.isPrimaryPediatric ??
								(u.toothNumber >= 51 && u.toothNumber <= 85),
							notes: u.notes,
							visitId: parsed.data.visitId,
							updatedAt: parsed.data.updatedAt,
							reason:
								parsed.data.reason ||
								"Резорбция корней / подвижность молочного зуба",
						},
						true,
						tx,
					);
					collected.push(...res);
				}
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "UPDATE_ODONTOGRAM",
						payload: { patientId, states: collected },
					});
				});
				return reply.send({ success: true, states: collected });
			}

			const toothNumbers =
				parsed.data.toothNumbers && parsed.data.toothNumbers.length > 0
					? parsed.data.toothNumbers
					: parsed.data.toothNumber !== undefined
						? [parsed.data.toothNumber]
						: [];

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			const inserted = await applyToothStateMutation(
				organizationId,
				patientId,
				actorUserId,
				{
					...parsed.data,
					toothNumbers,
					surfaces: normalizeSurfacesList(parsed.data.surfaces),
				},
				false,
				tx,
			);

			return reply.send({ success: true, states: inserted });
		},
	});
}
