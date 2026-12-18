import {
	createPatientSchema,
	patientSchema,
	updatePatientSchema,
	evaluatePatientFieldRequirements,
} from "@dental/shared";
import { fetchPatientFieldRequirementsFromDb } from "../marketingModules/marketingCampaignCrudHandlers.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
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
import {
	applyDlpPhoneMaskingToListItems,
	evaluateForeignPatientAccess,
	evaluateKeysetPatientsScrape,
	persistIncidentAndNotifyOwnerAsync,
	resolveListPhoneMasking,
} from "../../services/sec6/index.js";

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

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, req, reply, afterRead }) => {
		const rawSearch = readQueryField(req.query, "search");
		const rawQ = readQueryField(req.query, "q");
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

		const queryLimitVal = readQueryField(req.query, "limit");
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
		const cursorUpdatedAtVal = readQueryField(req.query, "cursorUpdatedAt");
		const cursorIdVal = readQueryField(req.query, "cursorId");
		let updatedAtCursor: { updatedAt: Date; id: string } | undefined;
		if (cursorUpdatedAtVal !== undefined || cursorIdVal !== undefined) {
			if (
				typeof cursorUpdatedAtVal !== "string" ||
				typeof cursorIdVal !== "string" ||
				!PATIENT_ID_UUID_PATTERN.test(cursorIdVal.trim())
			) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Для курсорной пагинации требуются валидные cursorUpdatedAt и cursorId.",
				});
			}
			const parsedUpdatedAt = new Date(cursorUpdatedAtVal);
			if (Number.isNaN(parsedUpdatedAt.getTime())) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат даты в параметре cursorUpdatedAt.",
				});
			}
			updatedAtCursor = {
				updatedAt: parsedUpdatedAt,
				id: cursorIdVal.trim(),
			};
		}

		const sortByVal = readQueryField(req.query, "sortBy");
		const envelopeVal = readQueryField(req.query, "envelope");
		const paginatedVal = readQueryField(req.query, "paginated");
		const wantsEnvelope =
			envelopeVal === true ||
			envelopeVal === "true" ||
			paginatedVal === true ||
			paginatedVal === "true";
		const sortBy =
			sortByVal === "updatedAt" || Boolean(updatedAtCursor) || wantsEnvelope
				? "updatedAt"
				: undefined;

		const queryCursorVal = readQueryField(req.query, "cursor");
		const parsedCursor =
			typeof queryCursorVal === "string"
				? decodeTimestampIdCursor(queryCursorVal)
				: null;
		const cursor = parsedCursor
			? { createdAt: parsedCursor.ts, id: parsedCursor.id }
			: undefined;
		const includeMergedVal = readQueryField(req.query, "includeMerged");
		const fetchLimit = limit !== undefined ? limit + 1 : undefined;

		try {
			const hasCursor = Boolean(updatedAtCursor || parsedCursor);
			const hasSearchFilter = Boolean(searchRaw);
			const scrapeCheck = await evaluateKeysetPatientsScrape({
				organizationId: orgId,
				principal,
				hasCursor,
				hasSearchFilter,
				requestedLimit: limit,
				ipAddress: req.ip ?? null,
				userAgent: readHeaderString(req.headers, "user-agent"),
				tx,
			});
			if (!scrapeCheck.allowed) {
				if (scrapeCheck.incidentToPersist) {
					const pendingIncident = scrapeCheck.incidentToPersist;
					afterRead(async () => {
						await persistIncidentAndNotifyOwnerAsync(pendingIncident);
					});
				}
				return reply.code(429).send({
					error: scrapeCheck.errorCode,
					message: scrapeCheck.message,
				});
			}

			let dbPatients = await getPatientsFromDb(
				orgId,
				{
					includeMerged:
						includeMergedVal === true || includeMergedVal === "true",
					search: searchRaw || undefined,
					limit: fetchLimit,
					cursor,
					updatedAtCursor,
					sortBy,
				},
				tx,
			);

			if (searchRaw) {
				dbPatients = filterPatientsBySearchQuery(dbPatients, searchRaw);
			}

			const hasMore = limit !== undefined && dbPatients.length > limit;
			const pagePatients = limit !== undefined ? dbPatients.slice(0, limit) : dbPatients;
			const lastPatient = pagePatients[pagePatients.length - 1];
			const nextCursorUpdatedAt = hasMore && lastPatient ? lastPatient.updatedAt : null;
			const nextCursorId = hasMore && lastPatient ? lastPatient.id : null;

			if (limit !== undefined) {
				reply.header("X-Has-More", String(hasMore));
				if (nextCursorUpdatedAt && nextCursorId) {
					reply.header("X-Next-Cursor-Updated-At", nextCursorUpdatedAt);
					reply.header("X-Next-Cursor-Id", nextCursorId);
				}
			}

			const maskPhones = await resolveListPhoneMasking(orgId, principal, tx);

			if (shouldStripMedicalData(req)) {
				const stripped = stripDiagnosisPayload(pagePatients);
				const items = applyDlpPhoneMaskingToListItems(
					stripped.map((patient) => patientSchema.parse(patient)),
					maskPhones,
				);
				return wantsEnvelope
					? { ok: true, items, hasMore, nextCursorUpdatedAt, nextCursorId }
					: items;
			}

			const auditedCount = pagePatients.length;
			afterRead(async () => {
				await auditMedicalAccessFromRequest(req, {
					organizationId: orgId,
					action: "VIEW_PATIENT_LIST",
					diagnosis: "Реестр пациентов клиники (152-ФЗ)",
					metadata: { count: auditedCount },
				});
			});

			const items = applyDlpPhoneMaskingToListItems(
				pagePatients.map((patient) => patientSchema.parse(patient)),
				maskPhones,
			);
			return wantsEnvelope
				? { ok: true, items, hasMore, nextCursorUpdatedAt, nextCursorId }
				: items;
		} catch (e) {
			req.log.error({ err: e }, "[Patients] Error fetching from DB");
			return reply.code(500).send({
				error: "DatabaseError",
				message:
					"Сервер клиники не смог прочитать список пациентов. Не считайте, что картотека пуста — повторите через минуту, а если повторится, сообщите администратору.",
			});
		}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, req, reply, afterRead }) => {
		const rawPatientId = readPatientRouteParam(req.params, "patientId");
		if (
			!rawPatientId ||
			!PATIENT_ID_UUID_PATTERN.test(rawPatientId.trim())
		) {
			return sendPatientRouteValidationError(reply);
		}
		const patientId = rawPatientId.trim();

		try {
			const patient = await getPatientByIdFromDb(orgId, patientId, tx);
			if (!patient) {
				return sendPatientNotFound(reply);
			}

			const guardResult = await evaluateForeignPatientAccess({
				organizationId: orgId,
				principal,
				patientId,
				ipAddress: req.ip ?? null,
				userAgent: readHeaderString(req.headers, "user-agent"),
				tx,
				source: "patient_card",
			});
			if (!guardResult.allowed) {
				if (guardResult.incidentToPersist) {
					const pendingIncident = guardResult.incidentToPersist;
					afterRead(async () => {
						await persistIncidentAndNotifyOwnerAsync(pendingIncident);
					});
				}
				return reply.code(429).send({
					error: guardResult.errorCode,
					message: guardResult.message,
					ownScheduleUnaffected: true,
				});
			}

			// 152-ФЗ / 323-ФЗ ст. 13: Аудит доступа к медицинской карте
			const authenticatedRole =
				principal?.authMode === "staff_token" ? principal.role : null;
			const isSuperAdmin =
				authenticatedRole === "super_admin" ||
				authenticatedRole === "system" ||
				authenticatedRole === "owner" ||
				authenticatedRole === "admin";
			const headerUserRole = readHeaderString(req.headers, "x-user-role");
			const headerStaffRole = readHeaderString(req.headers, "x-staff-role");
			const headerClinicalRole = readHeaderString(req.headers, "x-clinical-role");
			const staffRole = (isSuperAdmin ? (headerUserRole ?? headerStaffRole) : null) ?? authenticatedRole;

			if (staffRole) {
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole:
						principal?.clinicalRole ??
						(isSuperAdmin ? headerClinicalRole : null),
					canSignMedicalRecords:
						principal?.canSignMedicalRecords ??
						(isSuperAdmin && req.headers["x-can-sign-medical-records"] === "true"),
				});

				if (evalAccess.hasClinicalAccess) {
					afterRead(async () => {
						await auditMedicalAccessFromRequest(req, {
							organizationId: orgId,
							patientId,
							action: "VIEW_PATIENT_MEDICAL_RECORD",
						});
					});
				} else {
					afterRead(async () => {
						await auditMedicalAccessFromRequest(req, {
							organizationId: orgId,
							patientId,
							action: "DIAGNOSIS_ACCESS_STRIPPED",
							diagnosis: "Врачебная тайна скрыта согласно 152-ФЗ",
						});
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
								(isSuperAdmin && req.headers["x-can-sign-medical-records"] === "true"),
						})
					: { hasClinicalAccess: false, reason: "Анонимный запрос без роли медработника" };

				if (!evalAccess.hasClinicalAccess) {
					afterRead(async () => {
						await auditMedicalAccessFromRequest(req, {
							organizationId: orgId,
							patientId,
							action: "ACCESS_DENIED_ARCHIVED_PATIENT",
							diagnosis: "Попытка извлечения медицинской карты архивированного пациента неклиническим персоналом (152-ФЗ / 323-ФЗ ст. 13)",
						});
					});
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "patients.archived.read",
						role: staffRole,
						message: `Отказ в доступе к медицинской карте архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение данных архивированных пациентов неклиническим персоналом («${staffRole ?? "unauthorized"}») запрещено.`,
					});
				}
			}

			if (shouldStripMedicalData(req)) {
				const stripped = stripDiagnosisPayload(patient);
				return reply.send(patientSchema.parse(stripped));
			}

			return reply.send(patientSchema.parse(patient));
		} catch (e) {
			req.log.error({ err: e }, "[Patients] Error fetching patient by ID");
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

		// R34 FR-1: серверное применение настроек обязательности полей пациента.
		// Тумблеры админа (requireSnils/requireBirthDate/...) теперь применяются
		// при СОЗДАНИИ карточки: незаполненное обязательное поле = 422 с перечнем.
		// Обновление (PUT/PATCH) сознательно не enforce'ится: у легитимных старых
		// записей обязательного поля может не быть — редактирование не должно
		// требовать его дозаполнения (иначе DDoS по существующей картотеке).
		// Исключения зеркалят клиентскую валидацию (SSOT — evaluatePatientFieldRequirements):
		// анонимные карты и экстренный приём (МАНДАТ 8e/8n) не блокируются.
		const adminProfile = input.administrativeProfile ?? null;
		const requirementsEvaluation = evaluatePatientFieldRequirements(
			{
				fullName: input.fullName,
				phone: input.phone,
				advertisingSource:
					typeof adminProfile?.advertisingSource === "string"
						? adminProfile.advertisingSource
						: (typeof adminProfile?.leadSource === "string" ? adminProfile.leadSource : null),
				snils: input.snils ?? adminProfile?.snils ?? null,
				birthDate: input.birthDate ?? null,
				identityDocument: adminProfile?.identityDocument ?? null,
				isAnonymous: input.isAnonymous || adminProfile?.isAnonymous === true,
				isEmergencyOrPrimary: input.isEmergencyOrPrimary === true,
			},
			await fetchPatientFieldRequirementsFromDb(orgId),
		);
		if (!requirementsEvaluation.satisfied) {
			const labels = requirementsEvaluation.violations.map((v) => `«${v.label}»`);
			return reply.code(422).send({
				error: "PatientFieldRequirementsViolation",
				message: `Не заполнены обязательные поля карточки пациента: ${labels.join(", ")}. Заполните их или измените настройки обязательности полей.`,
				missingRequired: requirementsEvaluation.violations.map((v) => ({
					field: v.requirementKey,
					label: v.label,
					message: v.message,
				})),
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

	const handlePatientUpdate = async ({
		organizationId: orgId,
		tx,
		request,
		reply,
	}: {
		organizationId: string;
		tx: TenantDb;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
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

		const expectedUpdatedAtRaw =
			input.expectedUpdatedAt ??
			readHeaderString(request.headers, "if-unmodified-since")?.trim() ??
			undefined;
		let expectedUpdatedAtMs: number | null = null;
		if (expectedUpdatedAtRaw !== undefined && expectedUpdatedAtRaw.length > 0) {
			const parsedMs = Date.parse(expectedUpdatedAtRaw);
			if (Number.isNaN(parsedMs)) {
				return reply.code(400).send({
					error: "PatientValidationError",
					message: "Некорректная отметка времени expectedUpdatedAt.",
				});
			}
			expectedUpdatedAtMs = parsedMs;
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

			let txResult:
				| { kind: "conflict"; serverEntity: ReturnType<typeof patientSchema.parse>; serverUpdatedAt: string }
				| { kind: "duplicate"; duplicate: PatientDuplicateResult }
				| { kind: "not_found" }
				| { kind: "ok"; patient: NonNullable<Awaited<ReturnType<typeof updatePatientInDb>>> };

			if (expectedUpdatedAtMs !== null) {
				const currentPatient = await getPatientByIdFromDb(
					orgId,
					targetPatientId,
					tx,
				);
				if (!currentPatient) {
					txResult = { kind: "not_found" };
				} else {
					const currentMs = Date.parse(currentPatient.updatedAt);
					if (Number.isFinite(currentMs) && currentMs !== expectedUpdatedAtMs) {
						txResult = {
							kind: "conflict",
							serverEntity: patientSchema.parse(currentPatient),
							serverUpdatedAt: currentPatient.updatedAt,
						};
					} else {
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
							txResult = { kind: "duplicate", duplicate };
						} else {
							const patient = await updatePatientInDb(orgId, targetPatientId, input, tx);
							txResult = patient ? { kind: "ok", patient } : { kind: "not_found" };
						}
					}
				}
			} else {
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
					txResult = { kind: "duplicate", duplicate };
				} else {
					const patient = await updatePatientInDb(orgId, targetPatientId, input, tx);
					txResult = patient ? { kind: "ok", patient } : { kind: "not_found" };
				}
			}

			if (txResult.kind === "conflict") {
				return reply.code(409).send({
					ok: false,
					code: "CONFLICT",
					error: "CONFLICT",
					message:
						"Карточка пациента была изменена другим пользователем. Обновите данные перед сохранением.",
					serverEntity: txResult.serverEntity,
					serverUpdatedAt: txResult.serverUpdatedAt,
				});
			}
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
	};

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/patients/:patientId",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, req, reply }) =>
			handlePatientUpdate({ organizationId: orgId ?? "", tx, request: req, reply }),
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/patients/:patientId",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, req, reply }) =>
			handlePatientUpdate({ organizationId: orgId ?? "", tx, request: req, reply }),
	});
}
