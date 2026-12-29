import { actionFailureToast, NO_RESPONSE_CAUSE } from "../../../lib/panelStateText";
import {
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { unlockStaffByPinApi } from "../../../services/authApi";
import { logger } from "../../../utils/logger";
import { DEMO_SHOWCASE_ORG_ID, isDemoShowcaseMode } from "../../../lib/demoMode";
import type { StaffUser } from "./staffPinPadTypes";

export function isDemoOrFallbackStaff(_user: StaffUser): boolean {
	// Демо-обход PIN строго запрещён вне активного демо-режима (!isDemoShowcaseMode()).
	return isDemoShowcaseMode();
}

export async function requestStaffUnlock(
	completedPin: string,
	user: StaffUser,
): Promise<{ success: boolean; user?: StaffUser; error?: string }> {
	if (isDemoOrFallbackStaff(user)) {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, `demo-staff-token-${user.id || "chief"}`, true);
		return {
			success: true,
			user: {
				id: user.id,
				fullName: user.fullName || "Доктор Демо (Главный врач)",
				role: user.role || "doctor",
				organizationId: DEMO_SHOWCASE_ORG_ID,
				email: `${user.id || "doctor"}@dente-demo.ru`,
			},
		};
	}

	try {
		const unlockRes = await unlockStaffByPinApi({ userId: user.id, pinCode: completedPin });
		if (!unlockRes.ok) {
			const serverMsg = /[А-Яа-яЁё]/.test(unlockRes.message) ? unlockRes.message : "";
			return { success: false, error: serverMsg || actionFailureToast("Смена не открыта", unlockRes.status) };
		}
		const staffToken = unlockRes.staffToken;
		const rawUser = unlockRes.user;
		const unlockedUser: StaffUser | null = rawUser && typeof rawUser.id === "string" ? {
			id: rawUser.id,
			fullName: typeof rawUser.fullName === "string" ? rawUser.fullName : (user.fullName || "Сотрудник"),
			role: typeof rawUser.role === "string" ? rawUser.role : (user.role || "doctor"),
			organizationId: typeof rawUser.organizationId === "string" ? rawUser.organizationId : user.organizationId,
			email: typeof rawUser.email === "string" ? rawUser.email : user.email,
		} : null;
		if (!staffToken || !unlockedUser) {
			return { success: false, error: "Смена не открыта: сервер принял PIN, но не выдал ключ смены." };
		}
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, staffToken, true);
		return { success: true, user: unlockedUser };
	} catch (err) {
		logger.error(err);
		return {
			success: false,
			error: `Смена не открыта: ${NO_RESPONSE_CAUSE}. Проверьте подключение к сети клиники и повторите попытку.`,
		};
	}
}
