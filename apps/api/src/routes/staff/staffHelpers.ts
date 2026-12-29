import {
	canAccessFullPatientPii,
	canViewAllDoctorPayrolls,
	canViewManagementNotes,
	canViewOwnPayroll,
	formatStaffSnils,
	maskRussianPhone,
	maskRussianSnils,
	rublesToKopecks,
	staffRoleSchema,
	type StaffProfileExtended,
	validateStaffInn,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getRequestIdentity, verifyActiveStaffSession } from "../../security/identity.js";
import { createApiLogger } from "../../observability/logger.js";
import { repairMojibakeDeep } from "../../text/repairMojibake.js";
import type { doctorCommissions, users } from "../../db/schema.js";
import type { ExtendedHrProfileStorage, StaffAuthContext } from "./types.js";

const staffHelpersLogger = createApiLogger("staffHelpers");

export type StaffUserRow = typeof users.$inferSelect;
export type StaffCommissionRow =
	| Partial<typeof doctorCommissions.$inferSelect>
	| null
	| undefined;

export async function resolveOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<StaffAuthContext | null> {
	/*
	 * ЧТО БЫЛО. Три ветки, из которых две открывали кадровые данные без входа:
	 *   1. подписанный токен: роль по умолчанию «owner», если в токене нет
	 *      личности (кабинетный токен) — зарплаты и ПДн коллег раскрывались
	 *      любой стойке с токеном кабинета;
	 *   2. неподписанная организация: та же роль «owner» по умолчанию;
	 *   3. ВООБЩЕ БЕЗ ТОКЕНА: первая организация из базы + callerRole «owner»
	 *      (комментарий обещал «Fallback for development», но проверки режима
	 *      не было никакой). Запрос без единого заголовка получал список всех
	 *      сотрудников с окладами и мог менять чужие карточки, роли и ставки —
	 *      тот же безгардный паттерн, что был закрыт в diary/shifts.
	 *
	 * ЧТО ЗДЕСЬ. Организация — ТОЛЬКО из identity (подписанный токен либо
	 * dev-заголовок, который security/identity.ts сам ограничивает по режиму и
	 * методу запроса). Роль передаётся как есть: null означает «человека нет»,
	 * и все проверки прав ниже на null закрываются (fail closed).
	 */
	const identity = getRequestIdentity(request);
	if (identity.organizationId) {
		const isReadOnlyMethod =
			request.method === "GET" ||
			request.method === "HEAD" ||
			request.method === "OPTIONS";
		if (!isReadOnlyMethod && !identity.verified) {
			reply.code(401).send({
				error: "UnverifiedOrganizationCannotMutate",
				message:
					"Заголовок x-organization-id не подтверждён подписанным токеном клиники.",
			});
			return null;
		}
		if (identity.userId) {
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				identity.organizationId,
				identity.userId,
				identity.sessionId,
			);
			if (!sessionOk) return null;
		}
		return {
			orgId: identity.organizationId,
			callerRole: identity.role,
			callerUserId: identity.userId,
		};
	}

	reply.code(401);
	reply.send({
		error: "Unauthorized",
		message:
			"Не удалось определить организацию клиники: поддельный или отсутствующий токен.",
	});
	return null;
}

export function asPlainRecord(value: unknown): Record<string, unknown> {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const out: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value)) {
			out[key] = entry;
		}
		return out;
	}
	return {};
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
	const value = record[key];
	return typeof value === "string" ? value : undefined;
}

function readOptionalNullableString(
	record: Record<string, unknown>,
	key: string,
): string | null | undefined {
	const value = record[key];
	if (value === null || typeof value === "string") return value;
	return undefined;
}

function readOptionalStringArray(
	record: Record<string, unknown>,
	key: string,
): string[] | undefined {
	const value = record[key];
	return Array.isArray(value) && value.every((item): item is string => typeof item === "string")
		? value
		: undefined;
}

function readOptionalNumber(record: Record<string, unknown>, key: string): number | undefined {
	const value = record[key];
	return typeof value === "number" ? value : undefined;
}

export function extractHrProfile(uiPreferences: unknown): ExtendedHrProfileStorage {
	const ui = asPlainRecord(uiPreferences);
	const hr = asPlainRecord(ui.hrProfile);
	return {
		inn: readOptionalNullableString(hr, "inn"),
		medicalBookNumber: readOptionalNullableString(hr, "medicalBookNumber"),
		medicalBookCheckupDate: readOptionalNullableString(hr, "medicalBookCheckupDate"),
		minzdravAccreditationDate: readOptionalNullableString(hr, "minzdravAccreditationDate"),
		minzdravAccreditationSpecialty: readOptionalNullableString(hr, "minzdravAccreditationSpecialty"),
		clinicalNotes: readOptionalNullableString(hr, "clinicalNotes"),
		managementNotes: readOptionalNullableString(hr, "managementNotes"),
		assignedBranches: readOptionalStringArray(hr, "assignedBranches"),
		assignedCabinetRooms: readOptionalStringArray(hr, "assignedCabinetRooms"),
		assignedChairIds: readOptionalStringArray(hr, "assignedChairIds"),
		priceCategory: readOptionalString(hr, "priceCategory"),
		baseSalaryRub: readOptionalNumber(hr, "baseSalaryRub"),
		baseSalaryKopecks: readOptionalNumber(hr, "baseSalaryKopecks"),
		passwordEntropyBits: readOptionalNumber(hr, "passwordEntropyBits"),
	};
}

export type AssembledStaffProfile = Omit<StaffProfileExtended, "role"> & {
	role: StaffProfileExtended["role"] | "unknown";
};

export function assembleStaffProfile(
	user: StaffUserRow,
	commissionRow: StaffCommissionRow,
	callerRole: string | null,
	callerUserId?: string | null,
): AssembledStaffProfile {
	const hr = extractHrProfile(user.uiPreferences);

	const isSelf = Boolean(callerUserId && callerUserId === user.id);
	const allowManagementNotes = canViewManagementNotes(callerRole);
	const allowPayrolls = canViewAllDoctorPayrolls(callerRole) || (isSelf && canViewOwnPayroll(callerRole));
	const allowFullPii = canAccessFullPatientPii(callerRole) || isSelf;

	const rawCommissionPct =
		commissionRow?.commissionPct !== undefined && commissionRow.commissionPct !== null
			? Number(commissionRow.commissionPct)
			: commissionRow?.commissionPercent !== undefined && commissionRow.commissionPercent !== null
				? Number(commissionRow.commissionPercent)
				: 0;
	const rawMaterialCostDeductionPct = commissionRow?.materialCostDeductionPct
		? Number(commissionRow.materialCostDeductionPct)
		: 0;
	const rawLabCostDeductionPct = commissionRow?.labCostDeductionPct
		? Number(commissionRow.labCostDeductionPct)
		: 0;

	// Финансовая изоляция (Мандаты 8e, 8n): ставки и оклады скрыты для рядового персонала
	const commissionPct = allowPayrolls ? rawCommissionPct : 0;
	const materialCostDeductionPct = allowPayrolls ? rawMaterialCostDeductionPct : 0;
	const labCostDeductionPct = allowPayrolls ? rawLabCostDeductionPct : 0;
	const baseSalaryRub = allowPayrolls ? (hr.baseSalaryRub || 0) : 0;

	// 152-ФЗ: маскирование личных телефонов и СНИЛС коллег в списках для защиты от утечек
	const rawPhone = user.phone ? repairMojibakeDeep(user.phone) : null;
	const displayPhone = allowFullPii ? rawPhone : (rawPhone ? maskRussianPhone(rawPhone) : null);
	const rawSnils = user.snils ? formatStaffSnils(user.snils) : null;
	const displaySnils = allowFullPii ? rawSnils : (rawSnils ? maskRussianSnils(rawSnils) : null);
	const rawInn = hr.inn ? (validateStaffInn(hr.inn).formatted || hr.inn) : null;
	const displayInn = allowFullPii ? rawInn : (rawInn ? "••••••••••" + String(rawInn).slice(-2) : null);

	return {
		id: user.id,
		organizationId: user.organizationId,
		fullName: repairMojibakeDeep(user.fullName),
		role: (() => {
			const parsedRole = staffRoleSchema.safeParse(user.role);
			if (parsedRole.success) {
				return parsedRole.data;
			}
			staffHelpersLogger.warn(
				{ staffId: user.id, organizationId: user.organizationId, rawRole: user.role },
				"Invalid users.role encountered in assembleStaffProfile; returning fail-closed unknown",
			);
			return "unknown";
		})(),
		specialties: Array.isArray(user.specialties) ? user.specialties : ["universal"],
		phone: displayPhone,
		email: user.email ? repairMojibakeDeep(user.email) : null,
		active: user.isActive ?? true,
		color: "#3b82f6",
		avatarUrl: null,

		// Колонка 1: Реквизиты
		snils: displaySnils,
		inn: displayInn,
		medicalBookNumber: hr.medicalBookNumber ? repairMojibakeDeep(hr.medicalBookNumber) : null,
		medicalBookCheckupDate: hr.medicalBookCheckupDate || null,
		minzdravAccreditationDate: hr.minzdravAccreditationDate || null,
		minzdravAccreditationSpecialty: hr.minzdravAccreditationSpecialty
			? repairMojibakeDeep(hr.minzdravAccreditationSpecialty)
			: null,
		clinicalNotes: hr.clinicalNotes ? repairMojibakeDeep(hr.clinicalNotes) : null,
		managementNotes: allowManagementNotes
			? hr.managementNotes
				? repairMojibakeDeep(hr.managementNotes)
				: null
			: null,

		// Колонка 2: Назначения и тарификация
		assignedBranches: Array.isArray(hr.assignedBranches) ? hr.assignedBranches : [],
		assignedCabinetRooms: Array.isArray(hr.assignedCabinetRooms) ? hr.assignedCabinetRooms : [],
		assignedChairIds: Array.isArray(hr.assignedChairIds) ? hr.assignedChairIds : [],
		priceCategory: hr.priceCategory || "standard",
		baseSalaryRub,
		baseSalaryKopecks: allowPayrolls ? (hr.baseSalaryKopecks !== undefined ? hr.baseSalaryKopecks : rublesToKopecks(baseSalaryRub)) : 0,
		commissionPct,
		materialCostDeductionPct,
		labCostDeductionPct,

		// Колонка 3: Безопасность
		canSignMedicalRecords: Boolean(user.canSignMedicalRecords),
		canManageMoney: Boolean(user.canManageMoney),
		canManageImports: Boolean(user.canManageImports),
		hasPinCode: Boolean(user.pinCodeHash),
		hasPassword: Boolean(user.passwordHash),
		passwordEntropyBits:
			hr.passwordEntropyBits !== undefined
				? hr.passwordEntropyBits
				: user.passwordHash
					? 64
					: 0,
		lastLoginAt: null,
		currentSessionIp: null,
		currentSessionUserAgent: null,
		isSessionActive: Boolean(user.currentSessionId),

		createdAt: user.createdAt?.toISOString
			? user.createdAt.toISOString()
			: new Date().toISOString(),
		updatedAt: user.createdAt?.toISOString
			? user.createdAt.toISOString()
			: new Date().toISOString(),
	};
}
