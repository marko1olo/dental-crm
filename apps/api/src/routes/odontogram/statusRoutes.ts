import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineStreamRoute,
	type TenantTxRunner,
	type VerifiedPrincipal,
} from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { toothStates } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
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
	allowClinicTokenWithoutStaff: true,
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

function normalizeSurfacesList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	return value.filter((item): item is string => typeof item === "string");
}

export function registerStatusRoutes(app: FastifyInstance) {
	const getToothStatesHandler = async (
		principal: VerifiedPrincipal | null,
		organizationId: string,
		runReadTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const patientId = readPatientIdParam(request);
		if (!UUID_SHAPE.test(patientId)) {
			return reply.code(400).send({ error: "InvalidPatientId" });
		}

		// 152-ФЗ / 323-ФЗ ст. 13: Доступ к зубной формуле и диагнозам разрешен ТОЛЬКО клиническому персоналу
		const staffRole = principal?.role ?? readUserRole(request);

		if (!staffRole) {
			const exists = await runReadTx((tx) =>
				ensurePatientInOrganization(patientId, organizationId, tx),
			);
			if (!exists) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			await auditMedicalAccessFromRequest(request, {
				organizationId,
				patientId,
				action: "ACCESS_DENIED_ODONTOGRAM",
				diagnosis:
					"Попытка анонимного доступа к зубной формуле без токена медработника (152-ФЗ)",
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
		});

		if (!evalAccess.hasClinicalAccess) {
			const exists = await runReadTx((tx) =>
				ensurePatientInOrganization(patientId, organizationId, tx),
			);
			if (!exists) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}
			await auditMedicalAccessFromRequest(request, {
				organizationId,
				patientId,
				action: "ACCESS_DENIED_ODONTOGRAM",
				diagnosis: "Попытка несанкционированного доступа к зубной формуле (152-ФЗ)",
			});
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.read",
				role: staffRole,
				message: `Отказ в доступе к зубной формуле и диагнозам (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
			});
		}

		const rawStates = await runReadTx(async (tx) => {
			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				return null;
			}
			return tx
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
		});
		if (!rawStates) {
			return reply.code(404).send({ error: "PatientNotFound" });
		}

		await auditMedicalAccessFromRequest(request, {
			organizationId,
			patientId,
			action: "VIEW_ODONTOGRAM",
			diagnosis: "Зубная формула и одонтограмма (32 зуба)",
		});

		const states = rawStates.map(formatToothStateRow);
		return reply.send({ success: true, states });
	};

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runReadTx, request, reply }) =>
			getToothStatesHandler(principal, organizationId, runReadTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/patients/:patientId/odontogram",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runReadTx, request, reply }) =>
			getToothStatesHandler(principal, organizationId, runReadTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/odontogram/patient/:patientId",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runReadTx, request, reply }) =>
			getToothStatesHandler(principal, organizationId, runReadTx, request, reply),
	});

	const postToothStateMutationHandler = async (
		principal: VerifiedPrincipal | null,
		organizationId: string,
		runWriteTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
			});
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

		const inserted = await runWriteTx(async (tx) => {
			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				return null;
			}
			return applyToothStateMutation(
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
		});
		if (!inserted) {
			return reply.code(404).send({ error: "PatientNotFound" });
		}

		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		return reply.send({
			success: true,
			states: inserted,
			status: inserted[0]?.state ?? parsed.data.state,
		});
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/odontogram/status",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) =>
			postToothStateMutationHandler(principal, organizationId, runWriteTx, request, reply),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/odontogram/tooth-state",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) =>
			postToothStateMutationHandler(principal, organizationId, runWriteTx, request, reply),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/patients/:patientId/odontogram/status",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				});
			}

			const patientId = readPatientIdParam(request);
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

			const inserted = await runWriteTx(async (tx) => {
				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					return null;
				}
				return applyToothStateMutation(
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
			});
			if (!inserted) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			return reply.send({
				success: true,
				states: inserted,
				status: inserted[0]?.state ?? parsed.data.state,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/patients/:patientId/tooth-states/batch",
		permission: "clinical.write",
		authOptions: ODONTOGRAM_STATUS_AUTH,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				});
			}

			const patientId = readPatientIdParam(request);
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
				const allInserted = await runWriteTx(async (tx) => {
					if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
						return null;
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
					return collected;
				});
				if (!allInserted) {
					return reply.code(404).send({ error: "PatientNotFound" });
				}
				if (idempotencyKey) {
					reply.header("Idempotency-Key", idempotencyKey);
				}
				return reply.send({ success: true, states: allInserted });
			}

			const toothNumbers =
				parsed.data.toothNumbers && parsed.data.toothNumbers.length > 0
					? parsed.data.toothNumbers
					: parsed.data.toothNumber !== undefined
						? [parsed.data.toothNumber]
						: [];

			const inserted = await runWriteTx(async (tx) => {
				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					return null;
				}
				return applyToothStateMutation(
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
			});
			if (!inserted) {
				return reply.code(404).send({ error: "PatientNotFound" });
			}

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			return reply.send({ success: true, states: inserted });
		},
	});
}
