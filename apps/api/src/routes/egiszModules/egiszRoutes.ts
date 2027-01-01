import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { canonicalizeCdaXml, egiszRemdPackageSchema, type EgiszRemdPackage } from "../../services/cda/index.js";
import { isValidUuid } from "@dental/shared";
import { extractIdempotencyKey } from "../../utils/httpIdempotency.js";
import { generateDentalCdaXml } from "../../services/egiszCdaGenerator.js";
import { assembleVisitCdaParams } from "../egisz/visitCda/buildVisitCdaParams.js";
import { fetchDiaryRow, fetchVisitRow, resolveDoctorFromAppointmentOrDiary } from "../egisz/visitCda/fetchVisitCdaData.js";
import { EgiszOutboxDispatcher } from "../../services/egisz/EgiszOutboxDispatcher.js";
import { isTrainingSandboxRecordInTx } from "../../services/finance/trainingSandboxIsolation.js";
import { extractIcd10, readGatewayConfig, readGenderFromProfile, readSnilsFromProfile, splitFullName } from "../egisz/helpers.js";
import { registerN3HealthRoutes } from "../egisz/n3HealthRoutes.js";
import { resolveN3HealthConfig } from "../egisz/n3/n3Config.js";
import { registerEgiszOutboxRoutes } from "../egisz/outboxRoutes.js";
import { registerVisitCdaExportRoute } from "../egisz/visitCdaExport.js";
import {
	resolveEgiszIntegrationStatus,
	verifyDoctorFrmrProfile,
	verifyDoctorSnilsForFrmr,
} from "./egiszAuthService.js";
import {
	egiszBlankPermissionsPatchSchema,
	egiszLogsParamsSchema,
	egiszMultipleDiagnosesQuerySchema,
	egiszSendBodySchema,
	validateDoctorSnilsBodySchema,
} from "./egiszTypes.js";
import { dispatchPackageToVimis } from "./egiszVimisSender.js";
import { checkEgiszBlankPermissionsAndOptOut } from "../../services/egisz/egiszOptOutPolicy.js";
import { checkDoctorVisitOwnershipInTx, MEDLEGAL_PERMISSIONS } from "../medlegal/medlegalRbac.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

function normalizeBlankLabel(code: string, title: string): { formCode: string; fieldName: string } {
	if (code.includes("043") || title.includes("043") || title.toLowerCase().includes("медицинская карта")) {
		return { formCode: "Медицинская карта приёма", fieldName: "Анамнез, дневник приёма и зубная формула" };
	}
	if (code.includes("101") || title.toLowerCase().includes("консультац")) {
		return { formCode: "Протокол консультации и осмотра", fieldName: "Первичный и повторный осмотр врача-стоматолога" };
	}
	if (code.includes("108") || title.includes("КЛКТ") || title.toLowerCase().includes("исследован")) {
		return { formCode: "Протокол КЛКТ 3D и рентген-снимков", fieldName: "Описание КЛКТ 3D, панорамных и прицельных снимков" };
	}
	if (code.includes("ИДС") || title.toLowerCase().includes("согласие")) {
		return { formCode: "Информированное добровольное согласие (ИДС)", fieldName: "Согласие пациента на стоматологическое вмешательство" };
	}
	if (code.includes("1151156") || title.toLowerCase().includes("налогов") || title.toLowerCase().includes("справка")) {
		return { formCode: "Справка об оплате медицинских услуг для налогового вычета", fieldName: "Данные об оплаченных услугах для оформления вычета" };
	}
	return { formCode: code, fieldName: title };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Resolves the responsible medical worker for EGISZ attribution strictly from
 * explicit clinical ownership (diary doctor -> scheduled appointment doctor ->
 * medical locker -> authenticated medical worker). Never falls back to an
 * arbitrary `users LIMIT 1` row (152-FZ / 323-FZ).
 */
async function resolveEgiszDoctorIdInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly appointmentId: string | null | undefined;
		readonly diaryRow: Awaited<ReturnType<typeof fetchDiaryRow>>;
		readonly principal:
			| {
					readonly userId?: string | null | undefined;
					readonly role?: string | null | undefined;
					readonly clinicalRole?: string | null | undefined;
					readonly canSignMedicalRecords?: boolean | undefined;
					readonly isMedicalWorker?: boolean | undefined;
			  }
			| null
			| undefined;
	},
): Promise<string | null> {
	if (params.diaryRow?.doctorId) {
		return params.diaryRow.doctorId;
	}
	if (params.appointmentId) {
		const [appointment] = await tx
			.select({ doctorUserId: schema.appointments.doctorUserId })
			.from(schema.appointments)
			.where(
				and(
					eq(schema.appointments.id, params.appointmentId),
					eq(schema.appointments.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (appointment?.doctorUserId) {
			return appointment.doctorUserId;
		}
	}
	if (params.diaryRow?.lockedByUserId) {
		const [locker] = await tx
			.select({
				id: schema.users.id,
				role: schema.users.role,
				isMedicalWorker: schema.users.isMedicalWorker,
				canSignMedicalRecords: schema.users.canSignMedicalRecords,
				specialties: schema.users.specialties,
			})
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, params.diaryRow.lockedByUserId),
					eq(schema.users.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (
			locker &&
			locker.isMedicalWorker !== false &&
			evaluateClinicalAccess(locker.role, {
				canSignMedicalRecords: locker.canSignMedicalRecords,
				specialties: readStringSpecialties(locker.specialties),
				isMedicalWorker: locker.isMedicalWorker,
			}).hasClinicalAccess
		) {
			return locker.id;
		}
	}
	if (
		params.principal?.userId &&
		params.principal.isMedicalWorker !== false &&
		isValidUuid(params.principal.userId)
	) {
		const [actor] = await tx
			.select({
				id: schema.users.id,
				role: schema.users.role,
				isActive: schema.users.isActive,
				isMedicalWorker: schema.users.isMedicalWorker,
				canSignMedicalRecords: schema.users.canSignMedicalRecords,
				specialties: schema.users.specialties,
			})
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, params.principal.userId),
					eq(schema.users.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (
			actor &&
			actor.isActive &&
			actor.isMedicalWorker !== false &&
			evaluateClinicalAccess(actor.role, {
				clinicalRole: params.principal.clinicalRole,
				canSignMedicalRecords: actor.canSignMedicalRecords,
				specialties: readStringSpecialties(actor.specialties),
				isMedicalWorker: actor.isMedicalWorker,
			}).hasClinicalAccess
		) {
			return actor.id;
		}
	}
	return null;
}

function readStringSpecialties(raw: unknown): string[] | null {
	return Array.isArray(raw)
		? raw.filter((item): item is string => typeof item === "string")
		: null;
}

const BLANK_PERMISSION_DOCTOR_ROLES = ["head_doctor", "chief_doctor", "doctor", "owner"] as const;

const BLANK_PERMISSION_DOCTOR_ROLE_PRIORITY: Readonly<Record<string, number>> = {
	head_doctor: 0,
	chief_doctor: 0,
	doctor: 1,
	owner: 2,
};

/**
 * Resolves a deterministic active clinical doctor for seeding clinic-wide
 * EGISZ blank permissions. Rejects inactive, non-medical, and non-doctor staff
 * instead of selecting an arbitrary `users LIMIT 1` row.
 */
async function resolveDefaultBlankPermissionsDoctorIdInTx(
	tx: TenantDb,
	organizationId: string,
	principal:
		| {
				readonly userId?: string | null | undefined;
				readonly isMedicalWorker?: boolean | undefined;
		  }
		| null
		| undefined,
): Promise<string | null> {
	if (principal?.userId && isValidUuid(principal.userId)) {
		const [actor] = await tx
			.select({
				id: schema.users.id,
				role: schema.users.role,
				isActive: schema.users.isActive,
				isMedicalWorker: schema.users.isMedicalWorker,
				canSignMedicalRecords: schema.users.canSignMedicalRecords,
				specialties: schema.users.specialties,
			})
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, principal.userId),
					eq(schema.users.organizationId, organizationId),
				),
			)
			.limit(1);
		if (
			actor &&
			actor.isActive &&
			actor.isMedicalWorker === true &&
			Object.prototype.hasOwnProperty.call(BLANK_PERMISSION_DOCTOR_ROLE_PRIORITY, actor.role) &&
			evaluateClinicalAccess(actor.role, {
				canSignMedicalRecords: actor.canSignMedicalRecords,
				specialties: readStringSpecialties(actor.specialties),
				isMedicalWorker: actor.isMedicalWorker,
			}).hasClinicalAccess
		) {
			return actor.id;
		}
	}

	const candidates = await tx
		.select({
			id: schema.users.id,
			role: schema.users.role,
			isMedicalWorker: schema.users.isMedicalWorker,
			canSignMedicalRecords: schema.users.canSignMedicalRecords,
			specialties: schema.users.specialties,
			createdAt: schema.users.createdAt,
		})
		.from(schema.users)
		.where(
			and(
				eq(schema.users.organizationId, organizationId),
				eq(schema.users.isActive, true),
				eq(schema.users.isMedicalWorker, true),
				inArray(schema.users.role, [...BLANK_PERMISSION_DOCTOR_ROLES]),
			),
		)
		.orderBy(asc(schema.users.createdAt), asc(schema.users.id))
		.limit(50);

	const eligible = candidates
		.filter((u) => {
			if (!Object.prototype.hasOwnProperty.call(BLANK_PERMISSION_DOCTOR_ROLE_PRIORITY, u.role)) {
				return false;
			}
			return evaluateClinicalAccess(u.role, {
				canSignMedicalRecords: u.canSignMedicalRecords,
				specialties: readStringSpecialties(u.specialties),
				isMedicalWorker: u.isMedicalWorker,
			}).hasClinicalAccess;
		})
		.sort((a, b) => {
			const prioA = BLANK_PERMISSION_DOCTOR_ROLE_PRIORITY[a.role] ?? 99;
			const prioB = BLANK_PERMISSION_DOCTOR_ROLE_PRIORITY[b.role] ?? 99;
			if (prioA !== prioB) return prioA - prioB;
			const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
			if (timeDiff !== 0) return timeDiff;
			return a.id.localeCompare(b.id);
		});

	return eligible[0]?.id ?? null;
}

/**
 * Resolves clinic address and phone for a visit: prefers the branch clinic linked
 * to `appointment.chairId -> chairs.clinicId`, and falls back deterministically
 * to the earliest clinic in the organization.
 */
export async function resolveVisitClinicContactInTx(
	tx: TenantDb,
	organizationId: string,
	appointmentId: string | null | undefined,
): Promise<{ address: string | null; phone: string | null } | undefined> {
	if (appointmentId) {
		const [branchClinic] = await tx
			.select({ address: schema.clinics.address, phone: schema.clinics.phone })
			.from(schema.appointments)
			.innerJoin(
				schema.chairs,
				and(
					eq(schema.chairs.id, schema.appointments.chairId),
					eq(schema.chairs.organizationId, organizationId),
				),
			)
			.innerJoin(
				schema.clinics,
				and(
					eq(schema.clinics.id, schema.chairs.clinicId),
					eq(schema.clinics.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(schema.appointments.id, appointmentId),
					eq(schema.appointments.organizationId, organizationId),
				),
			)
			.limit(1);
		if (branchClinic) {
			return branchClinic;
		}
	}

	const [primaryClinic] = await tx
		.select({ address: schema.clinics.address, phone: schema.clinics.phone })
		.from(schema.clinics)
		.where(eq(schema.clinics.organizationId, organizationId))
		.orderBy(asc(schema.clinics.createdAt), asc(schema.clinics.id))
		.limit(1);
	return primaryClinic;
}

const EGISZ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const EGISZ_READ_PERMISSION = {
	anyOf: ["egisz.submit" as const],
};

const EGISZ_WRITE_PERMISSION = {
	anyOf: ["egisz.submit" as const],
};

const egiszBlankPermissionIdParamsSchema = z
	.object({
		id: z.string().trim().uuid(),
	})
	.strict();

const egiszPackagesQuerySchema = z
	.object({
		sync: z.enum(["true", "false"]).optional(),
	})
	.strict();

export async function registerEgiszModularRoutes(app: FastifyInstance) {
	await registerN3HealthRoutes(app);

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/egisz/integration-status",
		permission: MEDLEGAL_PERMISSIONS.egiszSettingsRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ reply }) => {
			return reply.status(200).send(resolveEgiszIntegrationStatus());
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/clinical/egisz/validate-doctor-snils",
		permission: EGISZ_READ_PERMISSION,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, tx, req, reply }) => {
			const parsed = validateDoctorSnilsBodySchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.status(400).send({ ok: false, error: "ValidationError", message: "Тело запроса должно быть JSON-объектом с полем snils или doctorId." });
			}
			const targetDoctorId = parsed.data.doctorId || (parsed.data.snils ? undefined : principal?.userId);

			// Если передан doctorId или проверяется текущий вошедший пользователь — делаем глубокую проверку в БД users
			if (targetDoctorId) {
				const verifyParams = {
					doctorId: targetDoctorId,
					snils: parsed.data.snils,
					organizationId,
				};
				const profileRes = await verifyDoctorFrmrProfile(tx, verifyParams);
				if (!profileRes.valid) {
					return reply.status(200).send({
						ok: false,
						status: profileRes.status,
						error: profileRes.error,
						message: profileRes.message,
						snilsFormatted: profileRes.snilsFormatted,
						validForFrmr: false,
					});
				}
				return reply.status(200).send({
					ok: true,
					status: profileRes.status,
					snilsFormatted: profileRes.snilsFormatted,
					validForFrmr: true,
					doctor: profileRes.doctor,
				});
			}

			// Быстрая проверка формата/контрольной суммы СНИЛС
			const res = verifyDoctorSnilsForFrmr(parsed.data.snils);
			if (!res.valid) {
				return reply.status(400).send({ ok: false, error: res.error, message: res.message });
			}
			return reply.status(200).send({ ok: true, snilsFormatted: res.snilsFormatted, validForFrmr: true });
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/integrations/egisz-blank-permissions",
		permission: MEDLEGAL_PERMISSIONS.egiszSettingsRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, reply }) => {
			let rows = await runReadTx((tx) =>
				tx
					.select()
					.from(schema.egiszBlankPermissions)
					.where(eq(schema.egiszBlankPermissions.organizationId, organizationId))
					.orderBy(asc(schema.egiszBlankPermissions.createdAt), asc(schema.egiszBlankPermissions.id)),
			);

			if (rows.length === 0) {
				rows = await runWriteTx(async (tx) => {
					const existing = await tx
						.select()
						.from(schema.egiszBlankPermissions)
						.where(eq(schema.egiszBlankPermissions.organizationId, organizationId))
						.orderBy(asc(schema.egiszBlankPermissions.createdAt), asc(schema.egiszBlankPermissions.id));
					if (existing.length > 0) return existing;

					const [org] = await tx
						.select({ id: schema.organizations.id })
						.from(schema.organizations)
						.where(eq(schema.organizations.id, organizationId))
						.limit(1);

					if (org) {
						const doctorId = await resolveDefaultBlankPermissionsDoctorIdInTx(
							tx,
							organizationId,
							principal,
						);
						if (doctorId) {
							const defaults = [
								{ organizationId, doctorId, blankCode: "Медицинская карта приёма", blankTitle: "Анамнез, дневник приёма и зубная формула", isAllowed: true, patientOptOutRespect: true },
								{ organizationId, doctorId, blankCode: "Протокол консультации и осмотра", blankTitle: "Первичный и повторный осмотр врача-стоматолога", isAllowed: true, patientOptOutRespect: true },
								{ organizationId, doctorId, blankCode: "Протокол КЛКТ 3D и рентген-снимков", blankTitle: "Описание КЛКТ 3D, панорамных и прицельных снимков", isAllowed: true, patientOptOutRespect: true },
								{ organizationId, doctorId, blankCode: "Информированное добровольное согласие (ИДС)", blankTitle: "Согласие пациента на стоматологическое вмешательство", isAllowed: true, patientOptOutRespect: true },
								{ organizationId, doctorId, blankCode: "Справка об оплате медицинских услуг для налогового вычета", blankTitle: "Данные об оплаченных услугах для оформления вычета", isAllowed: false, patientOptOutRespect: true },
							];

							await tx
								.insert(schema.egiszBlankPermissions)
								.values(defaults)
								.onConflictDoNothing();

							return tx
								.select()
								.from(schema.egiszBlankPermissions)
								.where(eq(schema.egiszBlankPermissions.organizationId, organizationId))
								.orderBy(asc(schema.egiszBlankPermissions.createdAt), asc(schema.egiszBlankPermissions.id));
						}
					}
					return existing;
				});
			}

			return reply.status(200).send(rows.map((r) => {
				const norm = normalizeBlankLabel(r.blankCode, r.blankTitle);
				return { id: r.id, formCode: norm.formCode, fieldName: norm.fieldName, isExportAllowed: r.isAllowed, patientOptOutRespect: r.patientOptOutRespect, requiredStaffRole: "Главврач / Врач / Админ" };
			}));
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/integrations/egisz-blank-permissions/:id",
		permission: MEDLEGAL_PERMISSIONS.egiszSettingsWrite,
		authOptions: EGISZ_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsedParams = egiszBlankPermissionIdParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Идентификатор правила выгрузки бланка должен быть валидным UUID.",
				};
			}
			const permissionId = parsedParams.data.id;

			const parsed = egiszBlankPermissionsPatchSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры обновления прав выгрузки бланка ЕГИСЗ.",
					details: parsed.error.issues,
				};
			}
			const body = parsed.data;
			const [existing] = await tx
				.select()
				.from(schema.egiszBlankPermissions)
				.where(and(eq(schema.egiszBlankPermissions.id, permissionId), eq(schema.egiszBlankPermissions.organizationId, organizationId)))
				.limit(1);
			if (!existing) {
				reply.code(404);
				return { error: "PermissionNotFound", message: "Правило выгрузки бланка ЕГИСЗ не найдено в вашей клинике." };
			}

			const [saved] = await tx
				.update(schema.egiszBlankPermissions)
				.set({
					...(typeof body.isExportAllowed === "boolean" && { isAllowed: body.isExportAllowed }),
					...(typeof body.patientOptOutRespect === "boolean" && { patientOptOutRespect: body.patientOptOutRespect }),
				})
				.where(and(eq(schema.egiszBlankPermissions.id, permissionId), eq(schema.egiszBlankPermissions.organizationId, organizationId)))
				.returning();
			if (!saved) {
				reply.code(500);
				return { error: "UpdateFailed", message: "Не удалось сохранить правило выгрузки бланка в ЕГИСЗ." };
			}
			reply.code(200);
			return {
				id: saved.id,
				formCode: saved.blankCode,
				fieldName: saved.blankTitle,
				isExportAllowed: saved.isAllowed,
				patientOptOutRespect: saved.patientOptOutRespect,
				requiredStaffRole: "Врач-стоматолог / Главный врач",
			};
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/egisz/multiple-diagnoses",
		permission: EGISZ_READ_PERMISSION,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsedQuery = egiszMultipleDiagnosesQuerySchema.safeParse(request.query);
			if (!parsedQuery.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Параметр patientId обязателен и должен быть валидным UUID.",
				};
			}

			// Запрещаем утечку врачебной тайны: строгая изоляция по organizationId и patientId
			return tx
				.select()
				.from(schema.egiszMultipleDiagnoses)
				.where(
					and(
						eq(schema.egiszMultipleDiagnoses.organizationId, organizationId),
						eq(schema.egiszMultipleDiagnoses.patientId, parsedQuery.data.patientId),
					),
				);
		},
	});

	registerVisitCdaExportRoute(app);

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/egisz/logs/:patientId",
		permission: EGISZ_READ_PERMISSION,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsed = egiszLogsParamsSchema.safeParse(request.params);
			if (!parsed.success) {
				reply.code(400);
				return { error: "ValidationError", message: "Идентификатор пациента в адресе должен быть UUID." };
			}

			const logs = await tx
				.select({
					id: schema.egiszLogs.id,
					visitId: schema.egiszLogs.visitId,
					status: schema.egiszLogs.status,
					errorDetails: schema.egiszLogs.errorDetails,
					createdAt: schema.egiszLogs.createdAt,
				})
				.from(schema.egiszLogs)
				.where(and(eq(schema.egiszLogs.patientId, parsed.data.patientId), eq(schema.egiszLogs.organizationId, organizationId)));
			return { logs };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/send",
		permission: EGISZ_WRITE_PERMISSION,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, runReadTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				});
			}

			const body = egiszSendBodySchema.parse(request.body);

			const reqPkgMeta =
				body.pkg && isPlainRecord(body.pkg.metadata)
					? body.pkg.metadata
					: null;
			const reqDocTypeCode =
				typeof reqPkgMeta?.docTypeNsiCode === "string" ? reqPkgMeta.docTypeNsiCode : "108";
			const actorUserId = principal?.userId ?? undefined;

			const preflight = await runReadTx(async (tx) => {
				const [patient] = await tx.select({ id: schema.patients.id }).from(schema.patients).where(and(eq(schema.patients.id, body.patientId), eq(schema.patients.organizationId, organizationId))).limit(1);
				if (!patient) return { kind: "err" as const, status: 404, payload: { error: "PatientNotFound", message: "Пациент не найден в текущей клинике." } };

				const row = await fetchVisitRow(body.visitId, organizationId, tx);
				if (!row) return { kind: "err" as const, status: 404, payload: { error: "VisitNotFound", message: "Приём не найден в текущей клинике." } };
				if (row.visit.patientId !== body.patientId) return { kind: "err" as const, status: 400, payload: { error: "VisitPatientMismatch", message: "Указанный приём принадлежит другому пациенту." } };
				if (await isTrainingSandboxRecordInTx(tx, organizationId, { patientId: body.patientId, visitId: body.visitId })) {
					return { kind: "err" as const, status: 403, payload: { error: "TrainingSandboxBlocked", message: "Учебная карточка песочницы не подлежит отправке в ЕГИСЗ." } };
				}

				const permissionCheck = await checkEgiszBlankPermissionsAndOptOut({
					orgId: organizationId,
					patientId: body.patientId,
					docTypeNsiCode: reqDocTypeCode,
					targetDb: tx,
				});
				if (!permissionCheck.allowed) {
					return { kind: "err" as const, status: permissionCheck.status, payload: { error: permissionCheck.error, message: permissionCheck.message } };
				}

				const diaryRow = await fetchDiaryRow(body.visitId, organizationId, tx);
				const ownership = await checkDoctorVisitOwnershipInTx(tx, {
					organizationId,
					principal,
					visitId: body.visitId,
					preloadedAppointmentId: row.visit.appointmentId,
					preloadedDiary: diaryRow,
				});
				if (ownership.kind === "forbidden") {
					return {
						kind: "err" as const,
						status: 403,
						payload: {
							error: "PermissionDenied",
							message: "Отправка чужого приёма в ЕГИСЗ ограничена лечащему врачу и руководству клиники.",
						},
					};
				}
				const doctorRes = await resolveDoctorFromAppointmentOrDiary(row.visit.appointmentId, diaryRow, organizationId, tx);
				const doctorId = await resolveEgiszDoctorIdInTx(tx, {
					organizationId,
					appointmentId: row.visit.appointmentId,
					diaryRow,
					principal,
				});
				if (!doctorId) {
					return {
						kind: "err" as const,
						status: 409,
						payload: {
							error: "DoctorRequired",
							message: "Не удалось определить лечащего врача для отправки документа в ЕГИСЗ. Укажите врача в дневнике приёма или расписании.",
						},
					};
				}

				const n3Res = body.pkg ? null : await resolveN3HealthConfig(organizationId, tx);
				const clinicRow = body.pkg
					? undefined
					: await resolveVisitClinicContactInTx(tx, organizationId, row.visit.appointmentId);

				return { kind: "ok" as const, row, diaryRow, doctorRes, doctorId, n3Res, clinicRow };
			});

			if (preflight.kind === "err") {
				return reply.status(preflight.status).send(preflight.payload);
			}

			const { row, diaryRow, doctorRes, doctorId, n3Res, clinicRow } = preflight;
			const dispatcher = new EgiszOutboxDispatcher();
			let pkg: EgiszRemdPackage;
			if (body.pkg) {
				const parsedPkg = egiszRemdPackageSchema.safeParse(body.pkg);
				if (!parsedPkg.success) {
					return reply.status(400).send({
						error: "ValidationError",
						message: "Некорректный формат пакета СЭМД РЭМД ЕГИСЗ (pkg)",
						issues: parsedPkg.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
					});
				}
				pkg = parsedPkg.data;
			} else {
				const birthStr = typeof row.patient.birthDate === "string" ? row.patient.birthDate.trim() : "";
				if (!birthStr) {
					return reply.status(422).send({
						error: "PatientBirthDateRequired",
						message: "Для формирования СЭМД РЭМД ЕГИСЗ необходима дата рождения пациента.",
					});
				}
				if (!diaryRow || !diaryRow.isLocked) {
					return reply.status(422).send({
						error: "SignedDiaryRequired",
						message: "СЭМД формируется только из подписанного дневника приёма. Подпишите дневник приёма и повторите отправку.",
					});
				}
				const clinicOid = n3Res?.config?.clinicOid || readGatewayConfig().clinicOid || "";
				const patientSnilsDigits = readSnilsFromProfile(row.patient.administrativeProfile);
				const diaryIcd = typeof diaryRow?.diagnosisIcd10 === "string" ? diaryRow.diagnosisIcd10.trim() : "";
				const visitDiag = typeof row.visit.diagnosis === "string" ? row.visit.diagnosis.trim() : "";
				const resolvedIcd10 = diaryIcd || extractIcd10(visitDiag) || "";
				if (!resolvedIcd10) {
					return reply.status(422).send({
						error: "DiagnosisIcd10Required",
						message: "Для формирования СЭМД РЭМД ЕГИСЗ необходимо указать код диагноза МКБ-10 в приёме или дневнике.",
					});
				}
				const effectiveDiagnosis = visitDiag || resolvedIcd10;
				const parsedGender = readGenderFromProfile(row.patient.administrativeProfile);
				const patientGender: "male" | "female" = parsedGender === "female" ? "female" : "male";
				const patientNameParts = splitFullName(typeof row.patient.fullName === "string" ? row.patient.fullName : "Пациент");
				const clinicName = typeof row.organization.name === "string" ? row.organization.name.trim() : "";
				if (!clinicName) {
					return reply.status(409).send({
						error: "ClinicNameRequired",
						message: "Для выгрузки в ЕГИСЗ у медицинской организации должно быть указано наименование.",
					});
				}

				const cdaParams = assembleVisitCdaParams({
					row,
					clinicRow,
					diaryRow,
					doctorName: doctorRes.doctorName,
					doctorContact: doctorRes.doctorContact,
					doctorPosition: doctorRes.doctorPosition,
					doctorPositionCode: doctorRes.doctorPositionCode,
					resolvedIcd10,
					effectiveDiagnosis,
					encounterDate: doctorRes.encounterDate || row.visit.createdAt,
					clinicOid,
					clinicName,
					patientNameParts,
					patientSnilsDigits,
					birthStr,
					patientGender,
					anamnesis: typeof diaryRow.anamnesis === "string" ? diaryRow.anamnesis.trim() : "",
					objectiveStatus: typeof diaryRow.statusLocalis === "string" ? diaryRow.statusLocalis.trim() : "",
					complications: typeof diaryRow.complications === "string" ? diaryRow.complications.trim() : undefined,
					comorbidities: typeof diaryRow.comorbidities === "string" ? diaryRow.comorbidities.trim() : undefined,
					instrumentTrayBarcode: typeof diaryRow.instrumentTrayBarcode === "string" ? diaryRow.instrumentTrayBarcode.trim() : undefined,
					diagnosisTooth: typeof diaryRow.diagnosisTooth === "string" ? diaryRow.diagnosisTooth.trim() : undefined,
					treatmentPlan: typeof diaryRow.treatmentDescription === "string" ? diaryRow.treatmentDescription.trim() : "",
				});
				const cdaRes = generateDentalCdaXml(cdaParams);
				if (!cdaRes.success) {
					return reply.status(422).send({ error: "CdaGenerationFailed", message: "Ошибка схемы CDA.", details: cdaRes.error.issues });
				}
				return reply.status(422).send({
					error: "MissingDoctorSignature",
					message: "Документ не подписан УКЭП врача. Отправка неподписанного СЭМД в ЕГИСЗ запрещена (63-ФЗ, 323-ФЗ).",
				});
			}

			const enqueueRes = await dispatcher.enqueueSignedPackage({
				organizationId,
				patientId: body.patientId,
				visitId: body.visitId,
				doctorId,
				documentId: pkg.documentId || body.visitId,
				pkg,
				actorUserId,
			});

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			return reply.status(200).send({
				success: true,
				logId: enqueueRes.logId,
				outboxId: enqueueRes.outboxId,
				status: enqueueRes.status,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/packages",
		permission: EGISZ_WRITE_PERMISSION,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, runReadTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				});
			}

			const rawInput = isPlainRecord(request.body) ? request.body : null;
			const preservedVisitId =
				rawInput && typeof rawInput.visitId === "string" ? rawInput.visitId : undefined;

			let bodyToParse: Record<string, unknown> | unknown = request.body;
			if (rawInput) {
				const metadata = isPlainRecord(rawInput.metadata) ? rawInput.metadata : {};
				const hasMetaClinicOid = typeof metadata.clinicOid === "string" && metadata.clinicOid.trim().length > 0;
				const hasRootClinicOid = typeof rawInput.clinicOid === "string" && rawInput.clinicOid.trim().length > 0;
				const needsDbClinicOid = !hasMetaClinicOid && !hasRootClinicOid;
				const isCanonicalShape = Boolean(rawInput.xmlCanonicalPayload && rawInput.documentId);

				if ((rawInput.cdaXml || rawInput.visitId) && !isCanonicalShape) {
					const dbClinicOid = needsDbClinicOid
						? await runReadTx(async (tx) => (await resolveN3HealthConfig(organizationId, tx)).config?.clinicOid)
						: undefined;
					bodyToParse = {
						documentId: rawInput.documentId || rawInput.visitId,
						documentVersion: typeof rawInput.documentVersion === "number" ? rawInput.documentVersion : 1,
						xmlCanonicalPayload: canonicalizeCdaXml(String(rawInput.xmlCanonicalPayload || rawInput.cdaXml || "")),
						doctorSignature: rawInput.doctorSignature,
						...(rawInput.moSignature || rawInput.clinicSignature ? { moSignature: rawInput.moSignature || rawInput.clinicSignature } : {}),
						metadata: {
							patientSnils: String(metadata.patientSnils || rawInput.patientSnils || "").replace(/\D/g, ""),
							clinicOid: String(metadata.clinicOid || rawInput.clinicOid || dbClinicOid || readGatewayConfig().clinicOid || ""),
							...(metadata.clinicOgrn || rawInput.clinicOgrn ? { clinicOgrn: String(metadata.clinicOgrn || rawInput.clinicOgrn) } : {}),
							docTypeNsiCode: String(metadata.docTypeNsiCode || rawInput.docType || "108"),
						},
					};
				} else if (isCanonicalShape) {
					const { visitId: _omittedVisitId, ...canonicalWithoutVisitId } = rawInput;
					if (needsDbClinicOid) {
						const dbClinicOid = await runReadTx(
							async (tx) => (await resolveN3HealthConfig(organizationId, tx)).config?.clinicOid,
						);
						const resolvedClinicOid = String(dbClinicOid || readGatewayConfig().clinicOid || "").trim();
						bodyToParse = resolvedClinicOid
							? {
									...canonicalWithoutVisitId,
									metadata: {
										...metadata,
										clinicOid: resolvedClinicOid,
									},
								}
							: canonicalWithoutVisitId;
					} else if (preservedVisitId !== undefined) {
						bodyToParse = canonicalWithoutVisitId;
					}
				}
			}

			const parsed = egiszRemdPackageSchema.safeParse(bodyToParse);
			if (!parsed.success) {
				return reply.status(400).send({ error: "ValidationError", message: "Некорректный формат пакета СЭМД РЭМД ЕГИСЗ", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
			}
			const pkg = parsed.data;

			const rawVisitId = preservedVisitId ?? pkg.documentId;
			const isVisitUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawVisitId);
			if (!isVisitUuid) {
				return reply.status(404).send({ error: "VisitNotFound", message: "Идентификатор приёма должен быть валидным UUID." });
			}

			const parsedQuery = egiszPackagesQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.status(400).send({ error: "ValidationError", message: "Некорректные параметры запроса sync." });
			}
			const isSync = parsedQuery.data.sync === "true";
			const actorUserId = principal?.userId ?? undefined;

			const pkgPreflight = await runReadTx(async (tx) => {
				const [visit] = await tx.select({ id: schema.visits.id, patientId: schema.visits.patientId, appointmentId: schema.visits.appointmentId }).from(schema.visits).where(and(eq(schema.visits.id, rawVisitId), eq(schema.visits.organizationId, organizationId))).limit(1);
				if (!visit) return { kind: "err" as const, status: 404, payload: { error: "VisitNotFound", message: "Приём не найден в текущей клинике." } };
				const ownership = await checkDoctorVisitOwnershipInTx(tx, {
					organizationId,
					principal,
					visitId: visit.id,
					preloadedAppointmentId: visit.appointmentId,
				});
				if (ownership.kind === "forbidden") {
					return {
						kind: "err" as const,
						status: 403,
						payload: {
							error: "PermissionDenied",
							message: "Отправка чужого приёма в ЕГИСЗ ограничена лечащему врачу и руководству клиники.",
						},
					};
				}
				if (await isTrainingSandboxRecordInTx(tx, organizationId, { patientId: visit.patientId, visitId: visit.id })) {
					return { kind: "err" as const, status: 403, payload: { error: "TrainingSandboxBlocked", message: "Учебная карточка песочницы не подлежит отправке в ЕГИСЗ." } };
				}

				const [document] = await tx
					.select({
						id: schema.generatedDocuments.id,
						patientId: schema.generatedDocuments.patientId,
						visitId: schema.generatedDocuments.visitId,
					})
					.from(schema.generatedDocuments)
					.where(
						and(
							eq(schema.generatedDocuments.id, pkg.documentId),
							eq(schema.generatedDocuments.organizationId, organizationId),
						),
					)
					.limit(1);
				if (!document) {
					return {
						kind: "err" as const,
						status: 404,
						payload: {
							error: "DocumentNotFound",
							message: "Указанный документ не найден в текущей клинике. Сформируйте и сохраните документ перед отправкой в ЕГИСЗ.",
						},
					};
				}
				if (document.patientId !== visit.patientId || (document.visitId !== null && document.visitId !== visit.id)) {
					return {
						kind: "err" as const,
						status: 400,
						payload: {
							error: "DocumentVisitMismatch",
							message: "Указанный документ относится к другому пациенту или приёму.",
						},
					};
				}

				const pkgPermissionCheck = await checkEgiszBlankPermissionsAndOptOut({
					orgId: organizationId,
					patientId: visit.patientId,
					docTypeNsiCode: pkg.metadata?.docTypeNsiCode || "108",
					targetDb: tx,
				});
				if (!pkgPermissionCheck.allowed) {
					return { kind: "err" as const, status: pkgPermissionCheck.status, payload: { error: pkgPermissionCheck.error, message: pkgPermissionCheck.message } };
				}

				const pkgDiaryRow = await fetchDiaryRow(visit.id, organizationId, tx);
				const resolvedDoctorId = await resolveEgiszDoctorIdInTx(tx, {
					organizationId,
					appointmentId: visit.appointmentId,
					diaryRow: pkgDiaryRow,
					principal,
				});
				if (!resolvedDoctorId) {
					return {
						kind: "err" as const,
						status: 409,
						payload: {
							error: "DoctorRequired",
							message: "Не удалось определить лечащего врача для регистрации отправки в ЕГИСЗ. Укажите врача в дневнике приёма или расписании.",
						},
					};
				}

				return { kind: "ok" as const, visit, resolvedDoctorId };
			});

			if (pkgPreflight.kind === "err") {
				return reply.status(pkgPreflight.status).send(pkgPreflight.payload);
			}

			const result = await dispatchPackageToVimis({
				organizationId,
				patientId: pkgPreflight.visit.patientId,
				visitId: pkgPreflight.visit.id,
				doctorId: pkgPreflight.resolvedDoctorId,
				pkg,
				actorUserId,
				isSync,
			});

			if (!result.success && result.status === "Rejected") {
				return reply.status(422).send({ error: "InvalidSnils", message: "Некорректный СНИЛС пациента в метаданных пакета ЕГИСЗ.", issues: result.flkErrors });
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			return reply.status(200).send(result);
		},
	});

	registerEgiszOutboxRoutes(app);
}
