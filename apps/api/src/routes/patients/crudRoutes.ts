import {
	createPatientSchema,
	patientSchema,
	updatePatientSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	createPatientSafeInDb,
	getPatientByIdFromDb,
	getPatientsFromDb,
	queryPatientDuplicateCandidates,
	updatePatientInDb,
} from "../../db/patientsQuery.js";
import { decodeTimestampIdCursor } from "../../db/keysetPagination.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import {
	evaluateClinicalAccess,
	isClinicalSearchQuery,
	shouldStripMedicalData,
	stripDiagnosisPayload,
} from "../../security/medicalSecrecyWarden.js";
import {
	canonicalizeHomoglyphs,
	findPatientDuplicate,
	type PatientDuplicateInput,
	type PatientDuplicateResult,
} from "../../services/patients/duplicateDetection.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	parsePatientPayload,
	patientCreateValidationMessage,
	patientUpdateValidationMessage,
	readPatientRouteParam,
	sendPatientDuplicate,
	sendPatientNameOnlyDuplicate,
	sendPatientNotFound,
	sendPatientRouteValidationError,
} from "./helpers.js";
import { filterPatientsBySearchQuery } from "./patientSearchFilter.js";
import { registerPatientRecordsRoutes } from "./patientRecordsRoutes.js";

function readQueryField(query: unknown, key: string): unknown {
	if (typeof query !== "object" || query === null) return undefined;
	return Reflect.get(query, key);
}

function readHeaderString(headers: Record<string, unknown>, name: string): string | null {
	const raw = headers[name];
	return typeof raw === "string" ? raw : null;
}

export function registerPatientCrudRoutes(app: FastifyInstance) {
	// Регистрация суб-маршрутов клинических записей медицинской карты приёма
	registerPatientRecordsRoutes(app);

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/patients",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, runReadTx, request, reply }) => {
		const rawSearch = readQueryField(request.query, "search");
		const rawQ = readQueryField(request.query, "q");
		const searchRaw = (
			typeof rawSearch === "string"
				? rawSearch
				: typeof rawQ === "string"
					? rawQ
					: ""
		).trim();

		// 152-ФЗ / 323-ФЗ ст. 13: Защита от inference-атак (выявления больных через поиск по МКБ-10 и диагнозам)
		if (searchRaw) {
			const isMedicalSearch = isClinicalSearchQuery(searchRaw);
			if (isMedicalSearch) {
				const staffRole =
					principal?.authMode === "staff_token" ? principal.role : null;
				const evalAccess = evaluateClinicalAccess(staffRole);
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "MedicalSearchForbidden",
						permission: "patients.search.clinical",
						role: staffRole,
						message:
							"Поиск пациентов по клиническим диагнозам и кодам МКБ-10 для неклинического персонала запрещен (152-ФЗ / 323-ФЗ ст. 13).",
					});
				}
			}
		}

		const queryLimitVal = readQueryField(request.query, "limit");
		const rawLimit =
			queryLimitVal !== undefined
				? Number.parseInt(String(queryLimitVal), 10)
				: undefined;
		const limit =
			rawLimit !== undefined && Number.isFinite(rawLimit) && rawLimit > 0
				? Math.min(rawLimit, 500)
				: searchRaw
					? 50
					: undefined;
		const queryCursorVal = readQueryField(request.query, "cursor");
		const parsedCursor =
			typeof queryCursorVal === "string"
				? decodeTimestampIdCursor(queryCursorVal)
				: null;
		const cursor = parsedCursor
			? { createdAt: parsedCursor.ts, id: parsedCursor.id }
			: undefined;
		const includeMergedVal = readQueryField(request.query, "includeMerged");

		try {
			let dbPatients = await runReadTx((tx) =>
				getPatientsFromDb(
					orgId,
					{
						includeMerged:
							includeMergedVal === true || includeMergedVal === "true",
						search: searchRaw || undefined,
						limit,
						cursor,
					},
					tx,
				),
			);

			if (searchRaw) {
				dbPatients = filterPatientsBySearchQuery(dbPatients, searchRaw);
			}

			if (shouldStripMedicalData(request)) {
				const stripped = stripDiagnosisPayload(dbPatients);
				return stripped.map((patient) => patientSchema.parse(patient));
			}

			await auditMedicalAccessFromRequest(request, {
				organizationId: orgId,
				action: "VIEW_PATIENT_LIST",
				diagnosis: "Реестр пациентов клиники (152-ФЗ)",
				metadata: { count: dbPatients.length },
			});

			return dbPatients.map((patient) => patientSchema.parse(patient));
		} catch (e) {
			request.log.error({ err: e }, "[Patients] Error fetching from DB");
			return reply.code(500).send({
				error: "DatabaseError",
				message:
					"Сервер клиники не смог прочитать список пациентов. Не считайте, что картотека пуста — повторите через минуту, а если повторится, сообщите администратору.",
			});
		}
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/patients/:patientId",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, runReadTx, request, reply }) => {
		const rawPatientId = readPatientRouteParam(request.params, "patientId");
		if (
			!rawPatientId ||
			!PATIENT_ID_UUID_PATTERN.test(rawPatientId.trim())
		) {
			return sendPatientRouteValidationError(reply);
		}
		const patientId = rawPatientId.trim();

		try {
			const patient = await runReadTx((tx) =>
				getPatientByIdFromDb(orgId, patientId, tx),
			);
			if (!patient) {
				return sendPatientNotFound(reply);
			}

			// 152-ФЗ / 323-ФЗ ст. 13: Аудит доступа к медицинской карте
			const authenticatedRole =
				principal?.authMode === "staff_token" ? principal.role : null;
			const isSuperAdmin =
				authenticatedRole === "super_admin" ||
				authenticatedRole === "system" ||
				authenticatedRole === "owner" ||
				authenticatedRole === "admin";
			const headerUserRole = readHeaderString(request.headers, "x-user-role");
			const headerStaffRole = readHeaderString(request.headers, "x-staff-role");
			const headerClinicalRole = readHeaderString(request.headers, "x-clinical-role");
			const staffRole = (isSuperAdmin ? (headerUserRole ?? headerStaffRole) : null) ?? authenticatedRole;

			if (staffRole) {
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole:
						principal?.clinicalRole ??
						(isSuperAdmin ? headerClinicalRole : null),
					canSignMedicalRecords:
						principal?.canSignMedicalRecords ??
						(isSuperAdmin && request.headers["x-can-sign-medical-records"] === "true"),
				});

				if (evalAccess.hasClinicalAccess) {
					await auditMedicalAccessFromRequest(request, {
						organizationId: orgId,
						patientId,
						action: "VIEW_PATIENT_MEDICAL_RECORD",
					});
				} else {
					await auditMedicalAccessFromRequest(request, {
						organizationId: orgId,
						patientId,
						action: "DIAGNOSIS_ACCESS_STRIPPED",
						diagnosis: "Врачебная тайна скрыта согласно 152-ФЗ",
					});
				}
			}

			if (patient.status === "archived") {
				const evalAccess = staffRole
					? evaluateClinicalAccess(staffRole, {
							clinicalRole:
								principal?.clinicalRole ??
								(isSuperAdmin ? headerClinicalRole : null),
							canSignMedicalRecords:
								principal?.canSignMedicalRecords ??
								(isSuperAdmin && request.headers["x-can-sign-medical-records"] === "true"),
						})
					: { hasClinicalAccess: false, reason: "Анонимный запрос без роли медработника" };

				if (!evalAccess.hasClinicalAccess) {
					await auditMedicalAccessFromRequest(request, {
						organizationId: orgId,
						patientId,
						action: "ACCESS_DENIED_ARCHIVED_PATIENT",
						diagnosis: "Попытка извлечения медицинской карты архивированного пациента неклиническим персоналом (152-ФЗ / 323-ФЗ ст. 13)",
					});
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "patients.archived.read",
						role: staffRole,
						message: `Отказ в доступе к медицинской карте архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение данных архивированных пациентов неклиническим персоналом («${staffRole ?? "unauthorized"}») запрещено.`,
					});
				}
			}

			if (shouldStripMedicalData(request)) {
				const stripped = stripDiagnosisPayload(patient);
				return reply.send(patientSchema.parse(stripped));
			}

			return reply.send(patientSchema.parse(patient));
		} catch (e) {
			request.log.error({ err: e }, "[Patients] Error fetching patient by ID");
			return reply.code(500).send({
				error: "DatabaseError",
				message: "Не удалось загрузить данные карточки пациента.",
			});
		}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/patients",
		permission: "patients.write",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, runReadTx, request, reply }) => {
		const input = parsePatientPayload(createPatientSchema, request.body);
		if (!input) {
			return reply.code(400).send({
				error: "PatientValidationError",
				message: patientCreateValidationMessage,
			});
		}

		const isAnonCreate =
			Boolean(input.isAnonymous) ||
			Boolean(input.administrativeProfile?.isAnonymous) ||
			Boolean(input.fullName?.startsWith("UUID_ANON")) ||
			Boolean(input.fullName?.toLowerCase().includes("аноним"));
		const policyCreate =
			typeof input.administrativeProfile?.insurancePolicyNumber === "string"
				? input.administrativeProfile.insurancePolicyNumber.trim()
				: "";
		if (isAnonCreate && policyCreate.length > 0) {
			return reply.code(422).send({
				error: "PatientValidationError",
				message:
					"Привязка полиса ОМС к анонимной карте не допускается. Для использования полиса ОМС требуется деанонимизация пациента с указанием паспортных данных и СНИЛС.",
			});
		}
		const inputWithSnils = {
			...input,
			snils: input.snils ?? input.administrativeProfile?.snils ?? null,
		};
		try {
			const allowDuplicate = input.allowDuplicate === true;
			const safeResult = await createPatientSafeInDb(
				orgId,
				inputWithSnils,
				(patients, inp) => {
					return findPatientDuplicate(patients, inp, undefined, {
						requireDistinguishingData: true,
					});
				},
				{ allowDuplicate },
			);

			if (safeResult.type === "duplicate") {
				const dup = safeResult.duplicate;
				if (dup?.isNameOnlyDuplicate) {
					return sendPatientNameOnlyDuplicate(reply, dup.candidate);
				}
				return sendPatientDuplicate(reply, dup ?? undefined);
			}

			return reply.code(201).send(patientSchema.parse(safeResult.patient));
		} catch (e: unknown) {
			request.log.error({ err: e }, "[Patients] Create error");
			const errObj = typeof e === "object" && e !== null ? e : null;
			const errCauseRaw = errObj ? Reflect.get(errObj, "cause") : null;
			const errCause = typeof errCauseRaw === "object" && errCauseRaw !== null ? errCauseRaw : null;
			const code = String((errObj ? Reflect.get(errObj, "code") : undefined) ?? "");
			const causeCode = String((errCause ? Reflect.get(errCause, "code") : undefined) ?? "");
			const errMsg = e instanceof Error ? e.message : String(e ?? "");
			const isUniqueViolation =
				code === "23505" ||
				causeCode === "23505" ||
				errMsg.includes("unique constraint") ||
				errMsg.includes("duplicate key value");

			if (isUniqueViolation) {
				try {
					const candidatePatients = await runReadTx((tx) =>
						queryPatientDuplicateCandidates(orgId, inputWithSnils, tx),
					);
					const duplicate = findPatientDuplicate(candidatePatients, inputWithSnils, undefined, {
						requireDistinguishingData: false,
					});
					if (duplicate) {
						return sendPatientDuplicate(reply, duplicate);
					}
				} catch (subErr) {
					request.log.error({ err: subErr }, "[Patients] Error looking up duplicate on 23505");
				}
				return reply.code(409).send({
					error: "PatientDuplicateError",
					message:
						"Пациент с таким номером телефона или данными уже существует в базе данных клиники.",
				});
			}

			return reply.code(500).send({
				error: "DatabaseError",
				message:
					"Сервер клиники не подтвердил запись — пациент мог не сохраниться. Найдите его в списке перед повторным созданием, иначе на одного человека появятся две карты.",
			});
		}
		},
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/patients/:patientId",
		permission: "patients.write",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
		const targetPatientId = readPatientRouteParam(request.params, "patientId").trim();
		if (
			!targetPatientId ||
			!PATIENT_ID_UUID_PATTERN.test(targetPatientId)
		) {
			return sendPatientRouteValidationError(reply);
		}
		const input = parsePatientPayload(updatePatientSchema, request.body);
		if (!input) {
			return reply.code(400).send({
				error: "PatientValidationError",
				message: patientUpdateValidationMessage,
			});
		}

		const isAnonUpdate =
			Boolean(input.isAnonymous) ||
			Boolean(input.administrativeProfile?.isAnonymous) ||
			Boolean(input.fullName?.startsWith("UUID_ANON")) ||
			Boolean(input.fullName?.toLowerCase().includes("аноним"));
		const policyUpdate =
			typeof input.administrativeProfile?.insurancePolicyNumber === "string"
				? input.administrativeProfile.insurancePolicyNumber.trim()
				: "";
		if (isAnonUpdate && policyUpdate.length > 0) {
			return reply.code(422).send({
				error: "PatientValidationError",
				message:
					"Привязка полиса ОМС к анонимной карте не допускается. Для использования полиса ОМС требуется деанонимизация пациента с указанием паспортных данных и СНИЛС.",
			});
		}

		try {
			const inputWithSnils: PatientDuplicateInput = {
				fullName: input.fullName,
				birthDate: input.birthDate,
				phone: input.phone,
				snils: input.snils ?? input.administrativeProfile?.snils ?? null,
				administrativeProfile:
					input.administrativeProfile && typeof input.administrativeProfile === "object"
						? input.administrativeProfile
						: null,
			};

			const txResult = await runWriteTx(async (tx) => {
				const phoneDigits = (input.phone ?? "").replace(/\D/g, "");
				const phoneKey = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : "";
				const snilsDigits = String(inputWithSnils.snils ?? "").replace(/\D/g, "");
				const normalizedName = canonicalizeHomoglyphs(input.fullName ?? "")
					.toLowerCase()
					.replace(/ё/g, "е")
					.replace(/-/g, " ")
					.replace(/[^\p{L}\s]/gu, "")
					.split(/\s+/)
					.filter(Boolean)
					.sort()
					.join(" ");

				// Гранулярная блокировка в том же порядке (phone -> snils -> name -> patientId),
				// что и в createPatientSafeInDb: исключает org-wide lock и AB-BA дедлоки.
				if (phoneKey) {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${orgId}::text, 'phone', ${phoneKey}::text)))`,
					);
				}
				if (snilsDigits.length >= 11) {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${orgId}::text, 'snils', ${snilsDigits}::text)))`,
					);
				}
				if (normalizedName) {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${orgId}::text, 'name', ${normalizedName}::text)))`,
					);
				}
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${orgId}::text, 'patient', ${targetPatientId}::text)))`,
				);

				const candidatePatients = await queryPatientDuplicateCandidates(
					orgId,
					inputWithSnils,
					tx,
					targetPatientId,
				);
				const duplicate = findPatientDuplicate(
					candidatePatients,
					inputWithSnils,
					targetPatientId,
				);
				if (duplicate) {
					return { kind: "duplicate" as const, duplicate };
				}

				const patient = await updatePatientInDb(orgId, targetPatientId, input, tx);
				if (!patient) {
					return { kind: "not_found" as const };
				}
				return { kind: "ok" as const, patient };
			});

			if (txResult.kind === "duplicate") {
				return sendPatientDuplicate(reply, txResult.duplicate);
			}
			if (txResult.kind === "not_found") {
				return sendPatientNotFound(reply);
			}
			return patientSchema.parse(txResult.patient);
		} catch (e) {
			const msg = e instanceof Error ? e.message : "";
			if (
				msg.includes("семейная группа не найдена") ||
				msg.includes("уже состоит в другой семейной группе")
			) {
				return reply.code(400).send({
					error: "PatientValidationError",
					message: msg,
				});
			}

			request.log.error({ err: e }, "[Patients] Ошибка обновления пациента");
			return reply.code(500).send({
				error: "PatientUpdateFailed",
				message:
					"Не удалось сохранить изменения. Данные могли быть записаны — обновите карточку перед повторным вводом.",
			});
		}
		},
	});
}
