/**
 * apps/api/src/routes/auth/loginModules/pin/staffPinSessionTokens.ts
 *
 * DENTE Dental CRM — Staff Session Tokens & Audit Logging.
 * Mandates: 8e (Doctor Autonomy, Chairside Fast Switch), 8wy (100% Real DB / Isolated Demo).
 */

import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { withTenantWriteCtx } from "../../../../db/rls.js";
import { auditEvents, users } from "../../../../db/schema.js";
import { CLINICAL_STAFF_ROLES } from "../../../../security/medicalSecrecyWarden.js";
import { signTokenWithKeyRing } from "../../../../security/keyRing.js";
import { issueStaffSession } from "../../../../security/staffSessionService.js";
import {
	DEMO_ADMIN_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_OWNER_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "../../../../services/demo/deepDemoSeeder.js";
import { demoLoginAllowed } from "../../tokenHelpers.js";

/**
 * Resolves explicit boolean `isMedicalWorker` from a DB user row when available,
 * otherwise derives it deterministically from the role (never `undefined`).
 */
export function resolveIsMedicalWorkerFlag(
	role: string | null | undefined,
	dbIsMedicalWorker?: boolean | null | undefined,
): boolean {
	if (typeof dbIsMedicalWorker === "boolean") {
		return dbIsMedicalWorker;
	}
	const normalized = (role ?? "").trim().toLowerCase();
	return CLINICAL_STAFF_ROLES.has(normalized);
}

export interface StaffAuthResponseUser {
	id: string;
	fullName: string;
	role: string;
	isMedicalWorker: boolean;
	phone?: string | null;
	email?: string | null;
	mustChangePassword?: boolean;
}

export interface StaffAuthSuccessResult {
	ok: true;
	staffToken: string;
	mustChangePassword?: boolean;
	user: StaffAuthResponseUser;
}

export interface StaffPinSessionDeps {
	issueStaffSession: typeof issueStaffSession;
}

export const defaultStaffPinSessionDeps: StaffPinSessionDeps = {
	issueStaffSession,
};

/**
 * Выпуск JWT токена рабочей смены врача (8 часов) и запись аудита сессии.
 * FAIL-CLOSED (AUTH-P0-1): при сбое записи в `staff_sessions` НЕ выпускаем orphan JWT.
 */
export async function issueStaffSessionToken(params: {
	orgId: string;
	user: typeof users.$inferSelect;
	request: FastifyRequest;
	actionType: "unlock" | "role_switch";
	isSwitchingToAnotherUser?: boolean | undefined;
	callerUserId?: string | null | undefined;
	deps?: StaffPinSessionDeps | undefined;
}): Promise<StaffAuthSuccessResult> {
	const {
		orgId,
		user,
		request,
		actionType,
		isSwitchingToAnotherUser,
		callerUserId,
		deps = defaultStaffPinSessionDeps,
	} = params;

	const issued = await withTenantWriteCtx(orgId, async (tx) => {
		const res = await deps.issueStaffSession({
			organizationId: orgId,
			user,
			request,
			tx,
		});
		if (actionType === "unlock") {
			await tx.insert(auditEvents).values({
				organizationId: orgId,
				actorUserId: user.id,
				entityType: "user",
				entityId: user.id,
				action: "staff_unlock_success",
				reason: `Сотрудник ${user.fullName} начал сессию.`,
			});
		} else {
			const dbRole = String(user.role ?? "").toLowerCase();
			await tx.insert(auditEvents).values({
				organizationId: orgId,
				actorUserId: callerUserId ?? user.id,
				entityType: "user",
				entityId: user.id,
				action: "staff_role_switch",
				reason: isSwitchingToAnotherUser
					? `Смена сотрудника у кресла: вход за «${user.fullName}» (роль ${dbRole}) подтверждён ПИН-кодом.`
					: `Сотрудник ${user.fullName} продлил сессию в роли: ${dbRole}`,
			});
		}
		return res;
	});

	const mustChangePassword = Boolean(user.mustChangePassword);
	const isMedicalWorker = resolveIsMedicalWorkerFlag(
		user.role,
		user.isMedicalWorker,
	);
	return {
		ok: true,
		staffToken: issued.staffToken,
		mustChangePassword,
		user: {
			id: user.id,
			fullName: user.fullName,
			role: user.role,
			isMedicalWorker,
			phone: user.phone,
			email: user.email,
			mustChangePassword,
		},
	};
}

/**
 * Мгновенная смена профиля в демо-контуре (для выставочного стенда и демо-показов)
 */
export function handleDemoRoleSwitch(params: {
	orgId: string;
	targetRole: string;
	targetUserId?: string | undefined;
	dbIsMedicalWorker?: boolean | null | undefined;
}): StaffAuthSuccessResult | null {
	const { orgId, targetRole, targetUserId, dbIsMedicalWorker } = params;

	if (!demoLoginAllowed() || orgId !== DEMO_SHOWCASE_ORG_ID) {
		return null;
	}

	let userId = targetUserId || DEMO_DOCTOR_1_ID;
	let fullName = "Д-р Соколов А. В.";

	if (targetRole === "owner") {
		userId = DEMO_OWNER_ID;
		fullName = "Доктор Романов И. В. (Владелец)";
	} else if (targetRole === "administrator" || targetRole === "receptionist") {
		userId = DEMO_ADMIN_ID;
		fullName = "Смирнова А. К. (Администратор)";
	} else if (targetRole === "doctor") {
		if (userId === DEMO_DOCTOR_ORTHOPEDIST_ID) {
			fullName = "Д-р Орлов А. В. (Ортопед)";
		} else if (userId === DEMO_DOCTOR_SURGEON_ID) {
			fullName = "Д-р Громов К. Д. (Хирург)";
		} else if (userId === DEMO_DOCTOR_2_ID) {
			fullName = "Д-р Морозова Е. И. (Ортодонт)";
		} else {
			userId = DEMO_DOCTOR_1_ID;
			fullName = "Д-р Соколов А. В. (Терапевт)";
		}
	}

	const isMedicalWorker =
		typeof dbIsMedicalWorker === "boolean"
			? dbIsMedicalWorker
			: targetRole === "owner" && userId === DEMO_OWNER_ID
				? true
				: resolveIsMedicalWorkerFlag(targetRole);

	const { token: newStaffToken } = signTokenWithKeyRing(
		{
			userId,
			fullName,
			role: targetRole,
			isMedicalWorker,
			organizationId: orgId,
			sessionId: crypto.randomUUID(),
		},
		60 * 60 * 8,
	);

	return {
		ok: true,
		staffToken: newStaffToken,
		user: {
			id: userId,
			fullName,
			role: targetRole,
			isMedicalWorker,
			email: "demo@dente.pro",
		},
	};
}
