import {
	canEditManagementNotes,
	canManageStaffAuthority,
	checkStaffDuplicates,
	kopecksToRubles,
	rublesToKopecks,
	type StaffMemberSearchCandidate,
	updateStaffProfileExtendedSchema,
	validateMedicalBook,
	validateStaffInn,
	validateStaffSnils,
} from "@dental/shared";
import { and, asc, desc, eq, ne, or, type SQL, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	type TenantMutationContext,
} from "../../core/routeFactories.js";
import { recordAuditWithMetaInTx } from "../../db/auditQuery.js";
import {
	getStaffOffboardingSummaryInTx,
	STAFF_AUDIT_ACTION_DEACTIVATED,
	type StaffOffboardingSummary,
} from "../../db/settings/staffOffboardingSummary.js";
import { onTenantTxCommit } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { setDoctorCommissionRateInDb } from "../../db/settings/staffQueries.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { CLINICAL_STAFF_ROLES } from "../../security/medicalSecrecyWarden.js";
import { revokeStaffTelegramChatLinksInTx } from "../../telegram/chatLinks.js";
import { normalizePortalPhoneToE164 } from "../portal/portalAuthStore.js";
import { asPlainRecord, assembleStaffProfile, extractHrProfile } from "./staffHelpers.js";
import type { ExtendedHrProfileStorage } from "./types.js";

const staffIdParamsSchema = z.object({
	staffId: z.string().trim().uuid(),
});

function readStaffIdParam(params: unknown): string | undefined {
	if (
		typeof params === "object" &&
		params !== null &&
		"staffId" in params &&
		typeof params.staffId === "string"
	) {
		return params.staffId;
	}
	return undefined;
}

export async function registerStaffMutationRoutes(app: FastifyInstance) {
	/**
	 * PUT /api/staff/:staffId/profile — Сохранение полной расширенной карточки сотрудника
	 */
	const updateStaffProfileHandler = async (
		ctx: TenantMutationContext<typeof staffIdParamsSchema, undefined, undefined>,
	) => {
		const { tx, principal, organizationId, params, request, reply } = ctx;
		const callerUserId = principal.userId;
		if (!callerUserId) {
			reply.code(401);
			return {
				error: "StaffAuthRequired",
				message:
					"Изменение карточек сотрудников выполняется от конкретного лица: войдите в кабинет под своей учётной записью.",
			};
		}

		const parsed = updateStaffProfileExtendedSchema.safeParse(request.body);
		if (!parsed.success) {
			reply.code(400);
			return {
				error: "ValidationError",
				message: "Некорректные данные карточки сотрудника.",
				details: parsed.error.format(),
			};
		}

		const data = parsed.data;

		// 1. Валидация и автоформатирование СНИЛС (Мандат 8e: ошибки не блокируют сохранение)
		let snilsToSave = data.snils ?? null;
		if (data.snils) {
			const snilsValidation = validateStaffSnils(data.snils);
			if (snilsValidation.isValid && snilsValidation.formatted) {
				snilsToSave = snilsValidation.formatted;
			} else {
				request.log.warn(
					{ staffId: params.staffId, error: snilsValidation.error || "контрольная сумма не совпадает" },
					"Staff SNILS saved with warning",
				);
			}
		}

		// 2. Валидация и автоформатирование ИНН (Мандат 8e: ошибки не блокируют сохранение)
		let innToSave = data.inn ?? null;
		if (data.inn) {
			const innValidation = validateStaffInn(data.inn);
			if (innValidation.isValid && innValidation.formatted) {
				innToSave = innValidation.formatted;
			} else {
				request.log.warn(
					{ staffId: params.staffId, error: innValidation.error || "неверный формат" },
					"Staff INN saved with warning",
				);
			}
		}

		// 3. Валидация медкнижки и аккредитации (если переданы)
		if (data.medicalBookNumber) {
			const medBookCheck = validateMedicalBook(
				data.medicalBookNumber,
				data.medicalBookCheckupDate,
			);
			if (medBookCheck.status === "expired") {
				request.log.warn(
					{ staffId: params.staffId },
					"Staff medical book expired",
				);
			}
		}

		// 4. Сериализация операций смены владельца/активности (против гонки 2 владельцев -> 0 активных)
		if (data.active === false || data.role !== undefined) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${organizationId}::text, 'owner_lifecycle')))`,
			);
		}

		// 4.1. Загрузка и блокировка редактируемой записи сотрудника
		const [existingUser] = await tx
			.select()
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, params.staffId),
					eq(schema.users.organizationId, organizationId),
				),
			)
			.orderBy(asc(schema.users.id))
			.for("no key update")
			.limit(1);

		if (!existingUser) {
			reply.code(404);
			return {
				error: "StaffNotFound",
				message: "Сотрудник не найден в этой клинике.",
			};
		}

		// 4.2. Проверка прав доступа до выдачи любых данных о дубликатах (anti-enumeration)
		const existingUiPrefs = asPlainRecord(existingUser.uiPreferences);
		const existingHr = extractHrProfile(existingUiPrefs);

		const callerRole = principal.role;
		const isSelf = callerUserId === params.staffId;
		const hasStaffAuthority = canManageStaffAuthority(callerRole) || callerRole === "owner";

		if (!isSelf && !hasStaffAuthority) {
			reply.code(403);
			return {
				error: "Forbidden",
				message: "Редактирование карточек других сотрудников доступно только Руководству клиники.",
			};
		}

		// 4.3. Проверка дубликатов по всей организации через SQL WHERE (без .limit(500))
		const candSnilsDigits = (data.snils ?? "").replace(/\D/g, "");
		const candInnDigits = (data.inn ?? "").replace(/\D/g, "");
		const candEmailNorm = (data.email ?? "").trim().toLowerCase();
		const candPhoneRaw = (data.phone ?? "").trim();
		const candPhoneDigits = candPhoneRaw.replace(/\D/g, "");
		const [orgCountryRow] = candPhoneDigits.length >= 7
			? await tx
					.select({ countryCode: schema.organizations.countryCode })
					.from(schema.organizations)
					.where(eq(schema.organizations.id, organizationId))
					.limit(1)
			: [undefined];
		const orgCountryCode = orgCountryRow?.countryCode?.trim() || "RU";
		const candPhoneE164 = candPhoneRaw
			? normalizePortalPhoneToE164(candPhoneRaw, orgCountryCode)
			: null;
		const candE164Digits = candPhoneE164 ? candPhoneE164.replace(/\D/g, "") : candPhoneDigits;
		const candIsRuOrKzE164 =
			Boolean(candPhoneE164 && candPhoneE164.startsWith("+7") && candE164Digits.length === 11);

		const duplicateClauses: SQL[] = [];
		if (candSnilsDigits.length === 11) {
			duplicateClauses.push(
				sql`regexp_replace(COALESCE(${schema.users.snils}, ''), '\\D', '', 'g') = ${candSnilsDigits}`,
			);
		}
		if (candInnDigits.length === 10 || candInnDigits.length === 12) {
			duplicateClauses.push(
				sql`regexp_replace(COALESCE(${schema.users.uiPreferences}->'hrProfile'->>'inn', ''), '\\D', '', 'g') = ${candInnDigits}`,
			);
		}
		if (candEmailNorm.length > 3) {
			duplicateClauses.push(
				sql`lower(btrim(COALESCE(${schema.users.email}, ''))) = ${candEmailNorm}`,
			);
		}
		if (candE164Digits.length >= 7) {
			if (candIsRuOrKzE164) {
				const tail10 = candE164Digits.slice(-10);
				duplicateClauses.push(
					sql`(regexp_replace(COALESCE(${schema.users.phone}, ''), '\\D', '', 'g') = ${candE164Digits} OR ((COALESCE(btrim(${schema.users.phone}), '') NOT LIKE '+%' OR COALESCE(btrim(${schema.users.phone}), '') LIKE '+7%') AND right(regexp_replace(COALESCE(${schema.users.phone}, ''), '\\D', '', 'g'), 10) = ${tail10}))`,
				);
			} else {
				duplicateClauses.push(
					sql`regexp_replace(COALESCE(${schema.users.phone}, ''), '\\D', '', 'g') = ${candE164Digits}`,
				);
			}
		}

		const matchingStaff =
			duplicateClauses.length > 0
				? await tx
						.select({
							id: schema.users.id,
							fullName: schema.users.fullName,
							snils: schema.users.snils,
							email: schema.users.email,
							phone: schema.users.phone,
							uiPreferences: schema.users.uiPreferences,
						})
						.from(schema.users)
						.where(
							and(
								eq(schema.users.organizationId, organizationId),
								ne(schema.users.id, params.staffId),
								or(...duplicateClauses),
							),
						)
				: [];

		const staffCandidates: StaffMemberSearchCandidate[] = matchingStaff.map((u) => {
			const hr = extractHrProfile(u.uiPreferences);
			return {
				id: u.id,
				fullName: u.fullName,
				snils: u.snils,
				inn: hr.inn || null,
				email: u.email,
				phone: u.phone,
			};
		});

		const duplicateConflict = checkStaffDuplicates(
			staffCandidates,
			{
				id: params.staffId,
				fullName: data.fullName || "",
				...(data.snils !== undefined ? { snils: data.snils } : {}),
				...(data.inn !== undefined ? { inn: data.inn } : {}),
				...(data.email !== undefined ? { email: data.email } : {}),
				...(data.phone !== undefined ? { phone: data.phone } : {}),
			},
			orgCountryCode,
		);

		if (duplicateConflict) {
			reply.code(409);
			return {
				error: "StaffDuplicateConflict",
				message: duplicateConflict.message,
				conflict: duplicateConflict,
			};
		}

		// Защита от несанкционированной смены роли (Мандат 8e, 8n)
		if (data.role !== undefined && data.role !== existingUser.role) {
			if (!hasStaffAuthority) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Назначение и изменение должностей доступно только Главному врачу и Владельцу клиники.",
				};
			}
		}

		// Защита от повышения неклинического сотрудника (вкл. legacy role="admin") до клинического доступа через self-edit specialties
		const cannotEditSpecialties =
			!hasStaffAuthority ||
			(isSelf && callerRole !== "owner" && principal.isMedicalWorker === false);
		if (data.specialties !== undefined && cannotEditSpecialties) {
			const normalizeSpecs = (raw: unknown): string[] =>
				Array.isArray(raw)
					? raw
							.filter((item): item is string => typeof item === "string")
							.map((s) => s.trim().toLowerCase())
							.sort()
					: [];
			const nextSpecs = normalizeSpecs(data.specialties);
			const prevSpecs = normalizeSpecs(existingUser.specialties);
			const specsChanged =
				nextSpecs.length !== prevSpecs.length ||
				nextSpecs.some((val, idx) => val !== prevSpecs[idx]);
			if (specsChanged) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Изменение клинических специальностей доступно только Руководству клиники.",
				};
			}
		}

		// Защита административных полномочий и прав подписи
		if (
			(data.canSignMedicalRecords !== undefined &&
				Boolean(data.canSignMedicalRecords) !== Boolean(existingUser.canSignMedicalRecords)) ||
			(data.canManageMoney !== undefined &&
				Boolean(data.canManageMoney) !== Boolean(existingUser.canManageMoney)) ||
			(data.canManageImports !== undefined &&
				Boolean(data.canManageImports) !== Boolean(existingUser.canManageImports))
		) {
			if (!hasStaffAuthority) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Изменение административных полномочий и прав подписи доступно только Руководству клиники.",
				};
			}
		}

		// Защита ставок и окладов (Управление ФОТ): доступно только владельцу или бухгалтеру
		const isBaseSalaryRubChanged =
			data.baseSalaryRub !== undefined &&
			data.baseSalaryRub !== (existingHr.baseSalaryRub || 0);
		const isBaseSalaryKopecksChanged =
			data.baseSalaryKopecks !== undefined &&
			data.baseSalaryKopecks !==
				(existingHr.baseSalaryKopecks ??
					rublesToKopecks(existingHr.baseSalaryRub || 0));

		if (
			isBaseSalaryRubChanged ||
			isBaseSalaryKopecksChanged ||
			data.commissionPct !== undefined ||
			data.materialCostDeductionPct !== undefined ||
			data.labCostDeductionPct !== undefined
		) {
			if (!hasStaffAuthority && callerRole !== "accountant") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Управление окладами и процентными ставками сотрудников доступно только Владельцу и Бухгалтеру.",
				};
			}
		}

		let nextManagementNotes = existingHr.managementNotes || null;
		if (data.managementNotes !== undefined) {
			if (canEditManagementNotes(callerRole)) {
				nextManagementNotes = data.managementNotes;
			} else if (data.managementNotes !== existingHr.managementNotes) {
				reply.code(403);
				return {
					error: "Forbidden",
					message:
						"Редактирование внутренних заметок руководства доступно только Главному врачу и Директору.",
				};
			}
		}

		// 7. Сборка обновленного хранилища HR
		const updatedHrProfile: ExtendedHrProfileStorage = {
			...existingHr,
			inn: data.inn !== undefined ? innToSave : (existingHr.inn || null),
			medicalBookNumber:
				data.medicalBookNumber !== undefined
					? data.medicalBookNumber
					: (existingHr.medicalBookNumber || null),
			medicalBookCheckupDate:
				data.medicalBookCheckupDate !== undefined
					? data.medicalBookCheckupDate
					: (existingHr.medicalBookCheckupDate || null),
			minzdravAccreditationDate:
				data.minzdravAccreditationDate !== undefined
					? data.minzdravAccreditationDate
					: (existingHr.minzdravAccreditationDate || null),
			minzdravAccreditationSpecialty:
				data.minzdravAccreditationSpecialty !== undefined
					? data.minzdravAccreditationSpecialty
					: (existingHr.minzdravAccreditationSpecialty || null),
			clinicalNotes:
				data.clinicalNotes !== undefined
					? data.clinicalNotes
					: (existingHr.clinicalNotes || null),
			managementNotes: nextManagementNotes,
			assignedBranches:
				data.assignedBranches !== undefined
					? data.assignedBranches
					: (existingHr.assignedBranches || []),
			assignedCabinetRooms:
				data.assignedCabinetRooms !== undefined
					? data.assignedCabinetRooms
					: (existingHr.assignedCabinetRooms || []),
			assignedChairIds:
				data.assignedChairIds !== undefined
					? data.assignedChairIds
					: (existingHr.assignedChairIds || []),
			priceCategory:
				data.priceCategory !== undefined
					? data.priceCategory
					: (existingHr.priceCategory || "standard"),
			baseSalaryRub:
				data.baseSalaryRub !== undefined
					? data.baseSalaryRub
					: data.baseSalaryKopecks !== undefined
						? kopecksToRubles(data.baseSalaryKopecks)
						: (existingHr.baseSalaryRub || 0),
			baseSalaryKopecks:
				data.baseSalaryKopecks !== undefined
					? data.baseSalaryKopecks
					: data.baseSalaryRub !== undefined
						? rublesToKopecks(data.baseSalaryRub)
						: (existingHr.baseSalaryKopecks || rublesToKopecks(existingHr.baseSalaryRub || 0)),
			passwordEntropyBits:
				data.passwordEntropyBits !== undefined
					? data.passwordEntropyBits
					: existingHr.passwordEntropyBits,
		};

		// 8. Обновление таблицы `users`
		const userUpdates: Partial<typeof schema.users.$inferInsert> = {
			uiPreferences: {
				...existingUiPrefs,
				hrProfile: updatedHrProfile,
			},
		};

		const isDeactivating = data.active === false && existingUser.isActive !== false;
		const isDemotingOwner =
			existingUser.role === "owner" &&
			data.role !== undefined &&
			data.role !== "owner";
		if (isDeactivating && isSelf) {
			reply.code(403);
			return {
				error: "Forbidden",
				message: "Нельзя деактивировать собственную учётную запись.",
			};
		}
		if (isDeactivating && existingUser.role === "owner" && callerRole !== "owner") {
			reply.code(403);
			return {
				error: "Forbidden",
				message: "Деактивация учётной записи владельца клиники доступна только владельцу.",
			};
		}
		if (existingUser.role === "owner" && (isDeactivating || isDemotingOwner)) {
			const otherActiveOwners = await tx
				.select({ id: schema.users.id })
				.from(schema.users)
				.where(
					and(
						eq(schema.users.organizationId, organizationId),
						eq(schema.users.role, "owner"),
						eq(schema.users.isActive, true),
						ne(schema.users.id, params.staffId),
					),
				)
				.orderBy(asc(schema.users.id))
				.for("no key update")
				.limit(1);
			if (otherActiveOwners.length === 0) {
				reply.code(409);
				return {
					error: "LastOwnerProtected",
					message: "В клинике должен оставаться хотя бы один активный владелец.",
				};
			}
		}
		const isRoleChanged = data.role !== undefined && data.role !== existingUser.role;
		const isActiveChanged = data.active !== undefined && data.active !== existingUser.isActive;
		const isAuthorityChanged =
			(data.canSignMedicalRecords !== undefined && Boolean(data.canSignMedicalRecords) !== Boolean(existingUser.canSignMedicalRecords)) ||
			(data.canManageMoney !== undefined && Boolean(data.canManageMoney) !== Boolean(existingUser.canManageMoney)) ||
			(data.canManageImports !== undefined && Boolean(data.canManageImports) !== Boolean(existingUser.canManageImports));

		// Предварительная загрузка активной ставки врача и проверка перед любыми записями в users
		const [existingComm] = await tx
			.select()
			.from(schema.doctorCommissions)
			.where(
				and(
					eq(schema.doctorCommissions.organizationId, organizationId),
					or(
						eq(schema.doctorCommissions.userId, params.staffId),
						eq(schema.doctorCommissions.doctorId, params.staffId),
					),
					eq(schema.doctorCommissions.isActive, true),
				),
			)
			.orderBy(
				desc(schema.doctorCommissions.effectiveFrom),
				desc(schema.doctorCommissions.createdAt),
			)
			.limit(1);

		const hasCommissionMutationInput =
			data.commissionPct !== undefined ||
			data.materialCostDeductionPct !== undefined ||
			data.labCostDeductionPct !== undefined;
		let nextCommissionRatePctToPersist: number | null = null;
		if (hasCommissionMutationInput) {
			if (!existingComm && data.commissionPct === undefined) {
				reply.code(400);
				return {
					error: "CommissionRateRequired",
					message:
						"Сначала укажите процент комиссии врача, прежде чем задавать вычет материалов или лаборатории.",
				};
			}
			const rawExistingPct =
				existingComm?.commissionPct ?? existingComm?.commissionPercent ?? null;
			const parsedExistingPct =
				rawExistingPct !== null && String(rawExistingPct).trim().length > 0
					? Number(rawExistingPct)
					: Number.NaN;
			const resolvedPct =
				data.commissionPct !== undefined ? data.commissionPct : parsedExistingPct;
			if (!Number.isFinite(resolvedPct)) {
				reply.code(400);
				return {
					error: "CommissionRateRequired",
					message:
						"Действующая ставка врача некорректна — укажите процент комиссии явно.",
				};
			}
			nextCommissionRatePctToPersist = resolvedPct;
		}

		if (data.fullName !== undefined) userUpdates.fullName = data.fullName;
		if (data.role !== undefined) {
			userUpdates.role = data.role;
			const normalizedNewRole = data.role.trim().toLowerCase();
			if (normalizedNewRole !== "owner" && isRoleChanged) {
				userUpdates.isMedicalWorker = CLINICAL_STAFF_ROLES.has(normalizedNewRole);
			}
		}
		if (data.phone !== undefined) userUpdates.phone = data.phone;
		if (data.email !== undefined) userUpdates.email = data.email;
		if (data.active !== undefined) userUpdates.isActive = data.active;
		if (isDeactivating || isRoleChanged || isAuthorityChanged) {
			userUpdates.currentSessionId = null;
		}
		if (data.snils !== undefined) userUpdates.snils = snilsToSave;
		if (data.specialties !== undefined) userUpdates.specialties = data.specialties;
		if (data.canSignMedicalRecords !== undefined)
			userUpdates.canSignMedicalRecords = data.canSignMedicalRecords;
		if (data.canManageMoney !== undefined)
			userUpdates.canManageMoney = data.canManageMoney;
		if (data.canManageImports !== undefined)
			userUpdates.canManageImports = data.canManageImports;

		await tx
			.update(schema.users)
			.set(userUpdates)
			.where(
				and(
					eq(schema.users.id, params.staffId),
					eq(schema.users.organizationId, organizationId),
				),
			);

		// 9. Обновление комиссии врача через единый SSOT setDoctorCommissionRateInDb (сохраняет историю закрытых периодов)
		const isCommissionFieldChanged =
			(data.commissionPct !== undefined &&
				(existingComm?.commissionPct == null ||
					Number(existingComm.commissionPct) !== Number(data.commissionPct))) ||
			(data.materialCostDeductionPct !== undefined &&
				(existingComm?.materialCostDeductionPct == null ||
					Number(existingComm.materialCostDeductionPct) !==
						Number(data.materialCostDeductionPct))) ||
			(data.labCostDeductionPct !== undefined &&
				(existingComm?.labCostDeductionPct == null ||
					Number(existingComm.labCostDeductionPct) !==
						Number(data.labCostDeductionPct)));

		if (
			hasCommissionMutationInput &&
			nextCommissionRatePctToPersist !== null &&
			(!existingComm || isCommissionFieldChanged)
		) {
			await setDoctorCommissionRateInDb(
				organizationId,
				params.staffId,
				nextCommissionRatePctToPersist,
				{
					...(data.materialCostDeductionPct !== undefined
						? { materialCostDeductionPct: data.materialCostDeductionPct }
						: {}),
					...(data.labCostDeductionPct !== undefined
						? { labCostDeductionPct: data.labCostDeductionPct }
						: {}),
				},
				tx,
			);
		}

		// 9.1. Обязательная запись в неизменяемый журнал audit_events [SEC-07]
		const isSalaryOrCommissionChanged =
			isBaseSalaryRubChanged ||
			isBaseSalaryKopecksChanged ||
			isCommissionFieldChanged;

		if (isRoleChanged) {
			await recordAuditWithMetaInTx(tx, organizationId, {
				entityType: "user",
				entityId: params.staffId,
				action: "STAFF_ROLE_CHANGE",
				actorUserId: callerUserId,
				ipAddress: request.ip ?? null,
				reason: JSON.stringify({
					field: "role",
					oldValue: existingUser.role,
					newValue: data.role,
					targetStaffId: params.staffId,
					ip: request.ip,
					timestamp: new Date().toISOString(),
				}),
				meta: {
					field: "role",
					oldState: { role: existingUser.role },
					newState: { role: data.role },
				},
			});
		}

		if (isDeactivating) {
			await recordAuditWithMetaInTx(tx, organizationId, {
				entityType: "user",
				entityId: params.staffId,
				action: STAFF_AUDIT_ACTION_DEACTIVATED,
				actorUserId: callerUserId,
				ipAddress: request.ip ?? null,
				reason: `Деактивация сотрудника ${existingUser.fullName} (${existingUser.role}) через профиль`,
				meta: {
					oldState: {
						isActive: existingUser.isActive,
						role: existingUser.role,
					},
					newState: {
						isActive: false,
						role: existingUser.role,
					},
				},
			});
		}

		if (isSalaryOrCommissionChanged) {
			const oldSalaryState = {
				baseSalaryRub: existingHr.baseSalaryRub || 0,
				baseSalaryKopecks:
					existingHr.baseSalaryKopecks ??
					rublesToKopecks(existingHr.baseSalaryRub || 0),
				commissionPct: existingComm?.commissionPct ?? null,
				materialCostDeductionPct: existingComm?.materialCostDeductionPct ?? null,
				labCostDeductionPct: existingComm?.labCostDeductionPct ?? null,
			};
			const newSalaryState = {
				baseSalaryRub:
					data.baseSalaryRub !== undefined
						? data.baseSalaryRub
						: data.baseSalaryKopecks !== undefined
							? kopecksToRubles(data.baseSalaryKopecks)
							: (existingHr.baseSalaryRub || 0),
				baseSalaryKopecks:
					data.baseSalaryKopecks !== undefined
						? data.baseSalaryKopecks
						: data.baseSalaryRub !== undefined
							? rublesToKopecks(data.baseSalaryRub)
							: (existingHr.baseSalaryKopecks ??
								rublesToKopecks(existingHr.baseSalaryRub || 0)),
				commissionPct:
					data.commissionPct !== undefined
						? data.commissionPct
						: (existingComm?.commissionPct ?? null),
				materialCostDeductionPct:
					data.materialCostDeductionPct !== undefined
						? data.materialCostDeductionPct
						: (existingComm?.materialCostDeductionPct ?? null),
				labCostDeductionPct:
					data.labCostDeductionPct !== undefined
						? data.labCostDeductionPct
						: (existingComm?.labCostDeductionPct ?? null),
			};
			await recordAuditWithMetaInTx(tx, organizationId, {
				entityType: "user",
				entityId: params.staffId,
				action: "STAFF_SALARY_CHANGE",
				actorUserId: callerUserId,
				ipAddress: request.ip ?? null,
				reason: JSON.stringify({
					field: "salary_and_rates",
					oldValues: oldSalaryState,
					newValues: newSalaryState,
					targetStaffId: params.staffId,
					ip: request.ip,
					timestamp: new Date().toISOString(),
				}),
				meta: {
					field: "salary_and_rates",
					oldState: oldSalaryState,
					newState: newSalaryState,
				},
			});
		}

		if (isAuthorityChanged) {
			const oldAuthState = {
				canSignMedicalRecords: existingUser.canSignMedicalRecords,
				canManageMoney: existingUser.canManageMoney,
				canManageImports: existingUser.canManageImports,
			};
			const newAuthState = {
				canSignMedicalRecords:
					data.canSignMedicalRecords !== undefined
						? data.canSignMedicalRecords
						: existingUser.canSignMedicalRecords,
				canManageMoney:
					data.canManageMoney !== undefined
						? data.canManageMoney
						: existingUser.canManageMoney,
				canManageImports:
					data.canManageImports !== undefined
						? data.canManageImports
						: existingUser.canManageImports,
			};
			await recordAuditWithMetaInTx(tx, organizationId, {
				entityType: "user",
				entityId: params.staffId,
				action: "STAFF_AUTHORITY_CHANGE",
				actorUserId: callerUserId,
				ipAddress: request.ip ?? null,
				reason: JSON.stringify({
					field: "authorities",
					oldValues: oldAuthState,
					newValues: newAuthState,
					targetStaffId: params.staffId,
					ip: request.ip,
					timestamp: new Date().toISOString(),
				}),
				meta: {
					field: "authorities",
					oldState: oldAuthState,
					newState: newAuthState,
				},
			});
		}

		// Мгновенная инвалидация кэша и отзыв активных сессий при смене роли, полномочий или деактивации
		let offboardingSummary: StaffOffboardingSummary | undefined;
		if (isRoleChanged || isActiveChanged || isAuthorityChanged) {
			const { revokeAllStaffSessionsForUser } = await import(
				"../../security/staffSessionService.js"
			);
			const revokeReason =
				isActiveChanged && data.active === false
					? "deactivated"
					: isRoleChanged
						? "role_changed"
						: "authority_changed";
			const revokedRes = await revokeAllStaffSessionsForUser({
				organizationId,
				userId: params.staffId,
				reason: revokeReason,
				actorUserId: callerUserId,
				tx,
			});
			if (isDeactivating) {
				const telegramUnlinkedCount = await revokeStaffTelegramChatLinksInTx(
					tx,
					organizationId,
					params.staffId,
				);
				offboardingSummary = await getStaffOffboardingSummaryInTx(
					tx,
					organizationId,
					params.staffId,
					{
						telegramUnlinkedCount,
						sessionsRevokedCount: revokedRes.revokedCount,
					},
				);
			}
			onTenantTxCommit(() => {
				invalidateStaffSessionCache(params.staffId, organizationId);
			});
		}

		// 10. Перечитывание и ответ
		const [freshUser] = await tx
			.select()
			.from(schema.users)
			.where(
				and(
					eq(schema.users.id, params.staffId),
					eq(schema.users.organizationId, organizationId),
				),
			)
			.limit(1);

		const [freshComm] = await tx
			.select()
			.from(schema.doctorCommissions)
			.where(
				and(
					eq(schema.doctorCommissions.organizationId, organizationId),
					or(
						eq(schema.doctorCommissions.userId, params.staffId),
						eq(schema.doctorCommissions.doctorId, params.staffId),
					),
					eq(schema.doctorCommissions.isActive, true),
				),
			)
			.orderBy(
				desc(schema.doctorCommissions.effectiveFrom),
				desc(schema.doctorCommissions.createdAt),
			)
			.limit(1);

		if (!freshUser) {
			reply.code(404);
			return {
				error: "StaffNotFound",
				message: "Сотрудник не найден после обновления.",
			};
		}

		const assembled = assembleStaffProfile(
			freshUser,
			freshComm,
			callerRole,
			callerUserId,
		);
		if (offboardingSummary) {
			return {
				...assembled,
				futureAppointmentsCount: offboardingSummary.futureAppointmentsCount,
				offboardingSummary,
			};
		}
		return assembled;
	};

	const staffProfilePermission = {
		customCheck: (
			principal: { userId: string | null; role: string },
			request: { params: unknown },
			reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } },
		) => {
			if (!principal.userId) {
				reply.code(401).send({
					error: "StaffAuthRequired",
					message:
						"Изменение карточек сотрудников выполняется от конкретного лица: войдите в кабинет под своей учётной записью.",
				});
				return false;
			}
			const targetStaffId = readStaffIdParam(request.params);
			const isSelf = Boolean(targetStaffId && principal.userId === targetStaffId);
			const hasStaffAuthority = canManageStaffAuthority(principal.role) || principal.role === "owner";
			return isSelf || hasStaffAuthority;
		},
	} as const;

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/staff/:staffId/profile",
		permission: staffProfilePermission,
		authOptions: {
			requireStaffToken: true,
			permissionDeniedCode: "Forbidden",
			permissionDeniedMessage:
				"Редактирование карточек других сотрудников доступно только Руководству клиники.",
		},
		paramsSchema: staffIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор сотрудника (ожидается UUID).",
		idempotency: "optional_header",
		handler: updateStaffProfileHandler,
	});

	/**
	 * POST /api/staff/:staffId/terminate-session — Принудительное завершение активной сессии
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff/:staffId/terminate-session",
		permission: {
			customCheck: (principal, request, reply) => {
				if (!principal.userId) {
					reply.code(401).send({
						error: "StaffAuthRequired",
						message:
							"Завершение сессии сотрудника выполняется от конкретного лица: войдите под своей учётной записью.",
					});
					return false;
				}
				const rawStaffId = readStaffIdParam(request.params);
				const isSelf = Boolean(rawStaffId && principal.userId === rawStaffId);
				return isSelf || canManageStaffAuthority(principal.role) || principal.role === "owner";
			},
		},
		authOptions: {
			requireStaffToken: true,
			permissionDeniedCode: "Forbidden",
			permissionDeniedMessage:
				"Завершать чужие сессии могут владелец клиники и руководство.",
		},
		paramsSchema: staffIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор сотрудника (ожидается UUID).",
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId, params, request, reply }) => {
			if (!principal.userId) {
				reply.code(401);
				return {
					error: "StaffAuthRequired",
					message:
						"Завершение сессии сотрудника выполняется от конкретного лица: войдите под своей учётной записью.",
				};
			}

			const [targetUser] = await tx
				.select({ id: schema.users.id, role: schema.users.role })
				.from(schema.users)
				.where(
					and(
						eq(schema.users.id, params.staffId),
						eq(schema.users.organizationId, organizationId),
					),
				)
				.limit(1);
			if (!targetUser) {
				reply.code(404);
				return {
					error: "StaffNotFound",
					message: "Сотрудник не найден в этой клинике.",
				};
			}
			const isSelfTarget = principal.userId === params.staffId;
			if (!isSelfTarget && targetUser.role === "owner" && principal.role !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Завершать сессию владельца клиники может только владелец.",
				};
			}

			const { revokeAllStaffSessionsForUser } = await import(
				"../../security/staffSessionService.js"
			);
			await revokeAllStaffSessionsForUser({
				organizationId,
				userId: params.staffId,
				reason: "session_terminated",
				actorUserId: principal.userId,
				tx,
			});

			await tx
				.delete(schema.singleSessionEnforcements)
				.where(
					and(
						eq(schema.singleSessionEnforcements.userId, params.staffId),
						eq(schema.singleSessionEnforcements.organizationId, organizationId),
					),
				);

			await recordAuditWithMetaInTx(tx, organizationId, {
				entityType: "user",
				entityId: params.staffId,
				action: "STAFF_SESSION_TERMINATE",
				actorUserId: principal.userId,
				ipAddress: request.ip ?? null,
				reason: `Принудительное завершение активной сессии сотрудника (IP: ${request.ip})`,
				meta: {
					oldState: { hasActiveSession: true },
					newState: { hasActiveSession: false, reason: "session_terminated" },
				},
			});

			onTenantTxCommit(() => {
				invalidateStaffSessionCache(params.staffId, organizationId);
			});

			return {
				ok: true,
				message: "Сессия сотрудника завершена.",
			};
		},
	});
}
