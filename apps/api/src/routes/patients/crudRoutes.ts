import {
	createPatientSchema,
	evaluatePatientFieldRequirements,
	patientSchema,
	updatePatientSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { eq, sql } from "drizzle-orm";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { fetchPatientFieldRequirementsFromDb } from "../marketingModules/marketingCampaignCrudHandlers.js";
import {
	createPatientSafeInDb,
	getPatientByIdFromDb,
	getPatientsPageFromDb,
	queryPatientDuplicateCandidates,
	updatePatientInDb,
} from "../../db/patientsQuery.js";
import {
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
	parseIsoTimestampCursor,
} from "../../db/keysetPagination.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import {
	evaluateClinicalAccess,
	isClinicalSearchQuery,
	shouldStripMedicalData,
	stripDiagnosisPayload,
} from "../../security/medicalSecrecyWarden.js";
import {
	findPatientDuplicate,
	type PatientDuplicateInput,
	type PatientDuplicateResult,
} from "../../services/patients/duplicateDetection.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	normalizePatientNameForDuplicate,
	normalizePatientPhoneForDuplicate,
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

export const DEFAULT_PATIENTS_LIST_LIMIT = 200;
export const DEFAULT_PATIENTS_SEARCH_LIMIT = 50;
export const MAX_PATIENTS_LIST_LIMIT = 500;
const PATIENTS_LIST_READ_ERROR_MESSAGE =
	"Сервер клиники не смог прочитать список пациентов. Не считайте, что картотека пуста — повторите через минуту, а если повторится, сообщите администратору.";

function readQueryField(query: unknown, key: string): unknown {
	if (typeof query !== "object" || query === null) return undefined;
	return Reflect.get(query, key);
}

function readHeaderString(headers: Record<string, unknown>, name: string): string | null {
	const raw = headers[name];
	return typeof raw === "string" ? raw : null;
}

export function parsePatientsListLimitQuery(rawValue: unknown):
	| { ok: true; explicitLimit: number | undefined }
	| { ok: false; message: string } {
	if (rawValue === undefined) {
		return { ok: true, explicitLimit: undefined };
	}
	if (typeof rawValue === "number") {
		if (Number.isInteger(rawValue) && rawValue > 0) {
			return { ok: true, explicitLimit: Math.min(rawValue, MAX_PATIENTS_LIST_LIMIT) };
		}
		return {
			ok: false,
			message: "Параметр limit должен быть целым положительным числом.",
		};
	}
	if (typeof rawValue === "string") {
		const trimmed = rawValue.trim();
		if (trimmed.length === 0) {
			return { ok: true, explicitLimit: undefined };
		}
		if (!/^\d+$/.test(trimmed)) {
			return {
				ok: false,
				message: "Параметр limit должен быть целым положительным числом.",
			};
		}
		const parsed = Number.parseInt(trimmed, 10);
		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			return {
				ok: false,
				message: "Параметр limit должен быть целым положительным числом.",
			};
		}
		return { ok: true, explicitLimit: Math.min(parsed, MAX_PATIENTS_LIST_LIMIT) };
	}
	return {
		ok: false,
		message: "Параметр limit должен быть целым положительным числом.",
	};
}

interface PatientCreateErrorContext {
	readonly orgId: string;
	readonly inputWithSnils: PatientDuplicateInput;
	readonly request: FastifyRequest;
}

const patientCreateCtxByReply = new WeakMap<FastifyReply, PatientCreateErrorContext>();

async function handlePatientCreateError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	const ctx = patientCreateCtxByReply.get(reply);
	patientCreateCtxByReply.delete(reply);

	const code = getPgErrorCode(err) ?? "";
	const errMsg = err instanceof Error ? err.message : String(err ?? "");
	const isUniqueViolation =
		code === "23505" ||
		errMsg.includes("unique constraint") ||
		errMsg.includes("duplicate key value");

	if (ctx) {
		ctx.request.log.error({ err }, "[Patients] Create error");
	}
	if (!isUniqueViolation) {
		return false;
	}

	if (ctx) {
		try {
			const { candidatePatients, orgCountryCode } = await withTenantReadCtx(ctx.orgId, async (readTx) => {
				const [orgRow] = await readTx
					.select({ countryCode: organizations.countryCode })
					.from(organizations)
					.where(eq(organizations.id, ctx.orgId))
					.limit(1);
				return {
					candidatePatients: await queryPatientDuplicateCandidates(ctx.orgId, ctx.inputWithSnils, readTx),
					orgCountryCode: orgRow?.countryCode?.trim().toUpperCase() || undefined,
				};
			});
			const duplicate = findPatientDuplicate(
				candidatePatients,
				ctx.inputWithSnils,
				undefined,
				{ requireDistinguishingData: false, defaultCountryCode: orgCountryCode },
			);
			if (duplicate) {
				sendPatientDuplicate(reply, duplicate);
				return true;
			}
		} catch (subErr) {
			ctx.request.log.error(
				{ err: subErr },
				"[Patients] Error looking up duplicate on 23505 after rollback",
			);
		}
	}

	reply.code(409).send({
		error: "PatientDuplicateError",
		message:
			"Пациент с таким номером телефона или данными уже существует в базе данных клиники.",
	});
	return true;
}

function handlePatientUpdateError(err: unknown, reply: FastifyReply): boolean {
	const msg = err instanceof Error ? err.message : "";
	if (
		msg.includes("семейная группа не найдена") ||
		msg.includes("уже состоит в другой семейной группе")
	) {
		reply.code(400).send({
			error: "PatientValidationError",
			message: msg,
		});
		return true;
	}
	return false;
}

export function registerPatientCrudRoutes(app: FastifyInstance) {
	// Регистрация суб-маршрутов клинических записей медицинской карты приёма
	registerPatientRecordsRoutes(app);

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: (err, reply, request) => {
			if (reply.sent) return false;
			request.log.error({ err }, "[Patients] Error opening read tx for patient list");
			reply.code(500).send({
				error: "DatabaseError",
				message: PATIENTS_LIST_READ_ERROR_MESSAGE,
			});
			return true;
		},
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
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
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
		const parsedLimitResult = parsePatientsListLimitQuery(queryLimitVal);
		if (!parsedLimitResult.ok) {
			return reply.code(400).send({
				error: "ValidationError",
				message: parsedLimitResult.message,
			});
		}
		const explicitLimit = parsedLimitResult.explicitLimit;
		const limit =
			explicitLimit ??
			(searchRaw ? DEFAULT_PATIENTS_SEARCH_LIMIT : DEFAULT_PATIENTS_LIST_LIMIT);
		const cursorUpdatedAtVal = readQueryField(req.query, "cursorUpdatedAt");
		const cursorIdVal = readQueryField(req.query, "cursorId");
		let updatedAtCursor: { updatedAt: Date; tsIsoUs: string; id: string } | undefined;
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
			const parsedUpdatedAt = parseIsoTimestampCursor(cursorUpdatedAtVal);
			if (!parsedUpdatedAt) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат даты в параметре cursorUpdatedAt.",
				});
			}
			updatedAtCursor = {
				updatedAt: parsedUpdatedAt.ts,
				tsIsoUs: parsedUpdatedAt.tsIsoUs,
				id: cursorIdVal.trim(),
			};
		}

		const sortByVal = readQueryField(req.query, "sortBy");
		const envelopeVal = readQueryField(req.query, "envelope");
		const paginatedVal = readQueryField(req.query, "paginated");
		const wantsEnvelope =
			envelopeVal === true ||
			envelopeVal === "true" ||
			envelopeVal === "1" ||
			paginatedVal === true ||
			paginatedVal === "true" ||
			paginatedVal === "1";
		const sortBy =
			sortByVal === "updatedAt" || Boolean(updatedAtCursor) || wantsEnvelope
				? "updatedAt"
				: undefined;

		const queryCursorVal = readQueryField(req.query, "cursor");
		const rawCursorStr =
			typeof queryCursorVal === "string" ? queryCursorVal.trim() : "";
		const parsedCursor =
			rawCursorStr.length > 0 ? decodeTimestampIdCursor(rawCursorStr) : null;
		if (
			(queryCursorVal !== undefined && typeof queryCursorVal !== "string") ||
			(rawCursorStr.length > 0 &&
				(!parsedCursor || !PATIENT_ID_UUID_PATTERN.test(parsedCursor.id.trim())))
		) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат курсора пагинации.",
			});
		}
		const cursor = parsedCursor
			? {
					createdAt: parsedCursor.ts,
					tsIsoUs: parsedCursor.tsIsoUs,
					id: parsedCursor.id.trim(),
			  }
			: undefined;
		const includeMergedVal = readQueryField(req.query, "includeMerged");
		const includeArchivedVal = readQueryField(req.query, "includeArchived");
		const includeArchived =
			includeArchivedVal === true || includeArchivedVal === "true" || includeArchivedVal === "1"
				? true
				: includeArchivedVal === false || includeArchivedVal === "false" || includeArchivedVal === "0"
					? false
					: searchRaw
						? false
						: true;
		const fetchLimit = limit + 1;

		try {
			const hasCursor = Boolean(updatedAtCursor || parsedCursor);
			const hasSearchFilter = Boolean(searchRaw);
			const scrapeCheck = await evaluateKeysetPatientsScrape({
				organizationId: orgId,
				principal,
				hasCursor,
				hasSearchFilter,
				requestedLimit: explicitLimit,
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

			const patientsPage = await getPatientsPageFromDb(
				orgId,
				{
					includeMerged:
						includeMergedVal === true || includeMergedVal === "true",
					includeArchived,
					search: searchRaw || undefined,
					limit: fetchLimit,
					cursor,
					updatedAtCursor,
					sortBy,
				},
				tx,
			);
			let dbPatients = patientsPage.patients;

			if (searchRaw) {
				dbPatients = filterPatientsBySearchQuery(dbPatients, searchRaw);
			}

			const hasMore = dbPatients.length > limit;
			const pagePatients = dbPatients.slice(0, limit);
			const lastPatient = pagePatients[pagePatients.length - 1];
			const lastPatientCursors = lastPatient
				? patientsPage.cursorsById.get(lastPatient.id)
				: undefined;
			const nextCursorUpdatedAt =
				hasMore && lastPatient
					? (lastPatientCursors?.updatedAtUs ?? lastPatient.updatedAt)
					: null;
			const nextCursorId = hasMore && lastPatient ? lastPatient.id : null;
			const nextCursor =
				hasMore && lastPatient
					? encodeTimestampIdCursor(
							lastPatientCursors?.createdAtUs ?? lastPatient.createdAt,
							lastPatient.id,
						)
					: null;

			reply.header("X-Has-More", String(hasMore));
			reply.header("X-Limit-Applied", String(limit));
			if (nextCursor) {
				reply.header("X-Next-Cursor", nextCursor);
			}
			if (nextCursorUpdatedAt && nextCursorId) {
				reply.header("X-Next-Cursor-Updated-At", nextCursorUpdatedAt);
				reply.header("X-Next-Cursor-Id", nextCursorId);
			}

			const maskPhones = await resolveListPhoneMasking(orgId, principal, tx);

			if (shouldStripMedicalData(req)) {
				const stripped = stripDiagnosisPayload(pagePatients);
				const items = applyDlpPhoneMaskingToListItems(
					stripped.map((patient) => patientSchema.parse(patient)),
					maskPhones,
				);
				return wantsEnvelope
					? {
							ok: true,
							items,
							hasMore,
							limit,
							nextCursor,
							nextCursorUpdatedAt,
							nextCursorId,
						}
					: items;
			}

			const auditedCount = pagePatients.length;
			afterRead(async () => {
				await auditMedicalAccessFromRequest(req, {
					organizationId: orgId,
					action: "VIEW_PATIENT_LIST",
					diagnosis: "Открыт список пациентов",
					metadata: { count: auditedCount },
				});
			});

			const items = applyDlpPhoneMaskingToListItems(
				pagePatients.map((patient) => patientSchema.parse(patient)),
				maskPhones,
			);
			return wantsEnvelope
				? {
						ok: true,
						items,
						hasMore,
						limit,
						nextCursor,
						nextCursorUpdatedAt,
						nextCursorId,
					}
				: items;
		} catch (e) {
			req.log.error({ err: e }, "[Patients] Error fetching from DB");
			return reply.code(500).send({
				error: "DatabaseError",
				message: PATIENTS_LIST_READ_ERROR_MESSAGE,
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

			// 152-ФЗ / 323-ФЗ ст. 13: Аудит доступа к медицинской карте (роль строго из подписанного principal)
			const staffRole =
				principal?.authMode === "staff_token" ? principal.role : null;
			const reqIdentity = getRequestIdentity(req);

			if (staffRole) {
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					specialties: reqIdentity.specialties ?? null,
					isMedicalWorker: principal?.isMedicalWorker,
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
							clinicalRole: principal?.clinicalRole ?? null,
							canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
							specialties: reqIdentity.specialties ?? null,
							isMedicalWorker: principal?.isMedicalWorker,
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

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handlePatientCreateError,
		handler: async ({ organizationId: orgId, tx, req: request, reply }) => {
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

		// Enforce clinic-configured patientFieldRequirements only when explicitly saved in workspaceFeatureFlags
		// and never for solo_doctor / anonymous / emergency intakes (Mandates 8e / 8n).
		const [orgSettings] = await tx
			.select({
				clinicMode: organizations.clinicMode,
				flags: organizations.workspaceFeatureFlags,
				countryCode: organizations.countryCode,
			})
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const rawOrgFlags =
			orgSettings?.flags && typeof orgSettings.flags === "object" && !Array.isArray(orgSettings.flags)
				? orgSettings.flags
				: null;
		const hasExplicitFieldRequirements =
			rawOrgFlags !== null &&
			"patientFieldRequirements" in rawOrgFlags &&
			rawOrgFlags.patientFieldRequirements !== null &&
			rawOrgFlags.patientFieldRequirements !== undefined;
		const isSoloDoctor = orgSettings?.clinicMode === "solo_doctor";

		if (hasExplicitFieldRequirements && !isSoloDoctor) {
			const adminProfile = input.administrativeProfile ?? null;
			const advertisingSource =
				typeof adminProfile?.advertisingSource === "string"
					? adminProfile.advertisingSource
					: typeof adminProfile?.leadSource === "string"
						? adminProfile.leadSource
						: null;
			const configuredRequirements = await fetchPatientFieldRequirementsFromDb(orgId, tx);
			const requirementsEvaluation = evaluatePatientFieldRequirements(
				{
					fullName: input.fullName,
					phone: input.phone,
					advertisingSource,
					snils: input.snils ?? adminProfile?.snils ?? null,
					birthDate: input.birthDate ?? null,
					identityDocument: adminProfile?.identityDocument ?? null,
					isAnonymous: isAnonCreate,
					isEmergencyOrPrimary: input.isEmergencyOrPrimary === true,
				},
				configuredRequirements,
				{ isSoloDoctor },
			);
			if (!requirementsEvaluation.satisfied) {
				const labels = requirementsEvaluation.violations.map((v) => `«${v.label}»`);
				return reply.code(422).send({
					error: "PatientFieldRequirementsViolation",
					message: `Заполните обязательные поля карточки пациента: ${labels.join(", ")}. Их можно отключить в настройках клиники.`,
					missingRequired: requirementsEvaluation.violations.map((v) => ({
						field: v.requirementKey,
						label: v.label,
						message: v.message,
					})),
				});
			}
		}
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
		const allowDuplicate = input.allowDuplicate === true;
		patientCreateCtxByReply.set(reply, { orgId, inputWithSnils, request });
		const safeResult = await createPatientSafeInDb(
			orgId,
			inputWithSnils,
			(patients, inp) => {
				return findPatientDuplicate(patients, inp, undefined, {
					requireDistinguishingData: true,
					defaultCountryCode: orgSettings?.countryCode?.trim().toUpperCase() || undefined,
				});
			},
			{ allowDuplicate },
			tx,
		);
		patientCreateCtxByReply.delete(reply);

		if (safeResult.type === "duplicate") {
			const dup = safeResult.duplicate;
			if (dup?.isNameOnlyDuplicate) {
				return sendPatientNameOnlyDuplicate(reply, dup.candidate);
			}
			return sendPatientDuplicate(reply, dup ?? undefined);
		}

		return reply.code(201).send(patientSchema.parse(safeResult.patient));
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

		const [orgLocaleMeta] = await tx
			.select({
				countryCode: organizations.countryCode,
				defaultLocale: organizations.defaultLocale,
			})
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const normalizedCountry = orgLocaleMeta?.countryCode?.trim().toUpperCase();
		const normalizedPhone = normalizePatientPhoneForDuplicate(
			input.phone,
			normalizedCountry,
		);
		// Для РФ-номеров сохраняем совместимость advisory-lock ключа с createPatientSafeInDb (последние 10 цифр),
		// для международных E.164 (+998/+49/+971 и др.) используем полный E.164 ключ без межстрановых коллизий.
		const phoneKey =
			normalizedCountry === "RU" &&
			normalizedPhone.length === 11 &&
			normalizedPhone.startsWith("7")
				? normalizedPhone.slice(-10)
				: normalizedPhone.length >= 10
					? normalizedPhone
					: "";
		const snilsDigits = String(inputWithSnils.snils ?? "").replace(/\D/g, "");
		const normalizedName = normalizePatientNameForDuplicate(
			input.fullName,
			orgLocaleMeta?.defaultLocale,
		);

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
						{ defaultCountryCode: normalizedCountry || undefined },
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
				{ defaultCountryCode: normalizedCountry || undefined },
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
	};

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/patients/:patientId",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handlePatientUpdateError,
		handler: async ({ organizationId: orgId, tx, req, reply }) =>
			handlePatientUpdate({ organizationId: orgId ?? "", tx, request: req, reply }),
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/patients/:patientId",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handlePatientUpdateError,
		handler: async ({ organizationId: orgId, tx, req, reply }) =>
			handlePatientUpdate({ organizationId: orgId ?? "", tx, request: req, reply }),
	});
}
