import { maskDlpPhoneNumber, type DlpPolicyResponse } from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { getEffectiveDlpPolicy, isRoleExemptFromDlpMasking } from "./dlpPolicyService.js";

export { maskDlpPhoneNumber as maskPhoneNumber };

export type MaskedPhoneItem<T extends { phone?: string | null | undefined }> = Omit<
	T,
	"phone"
> & {
	phoneMasked: string | null;
	phoneRevealed: false;
};

export type MaskedAppointmentPhoneItem<
	T extends { patientPhone?: string | null | undefined },
> = Omit<T, "patientPhone"> & {
	phoneMasked: string | null;
	phoneRevealed: false;
};

export function shouldMaskPhonesForActor(
	resolved: DlpPolicyResponse,
	principal: Pick<VerifiedPrincipal, "authMode" | "role"> | null | undefined,
): boolean {
	if (!resolved.effective.shieldActive || !resolved.policy.maskPhonesInLists) {
		return false;
	}
	if (
		!principal ||
		(principal.authMode !== "staff_token" && principal.authMode !== "demo_showcase")
	) {
		return true;
	}
	if (isRoleExemptFromDlpMasking(principal.role, resolved.policy)) {
		return false;
	}
	return true;
}

export async function resolveListPhoneMasking(
	organizationId: string,
	principal: Pick<VerifiedPrincipal, "authMode" | "role"> | null | undefined,
	tx: TenantDb,
): Promise<boolean> {
	const resolved = await getEffectiveDlpPolicy(organizationId, tx);
	return shouldMaskPhonesForActor(resolved, principal);
}

/**
 * Strips raw `phone` from serialized JSON list items and exposes `phoneMasked` + `phoneRevealed: false`
 * when server-side DLP masking is active for the caller.
 */
export function applyDlpPhoneMaskingToListItems<
	T extends { phone?: string | null | undefined },
>(
	items: readonly T[],
	maskActive: boolean,
): Array<T | MaskedPhoneItem<T>> {
	if (!maskActive) {
		return items.map((item) => item);
	}
	return items.map((item) => {
		const { phone, ...rest } = item;
		return {
			...rest,
			phoneMasked: maskDlpPhoneNumber(phone ?? null),
			phoneRevealed: false as const,
		};
	});
}

/**
 * Same masking transform for appointment/waitlist DTOs that use `patientPhone` instead of `phone`.
 */
export function applyDlpMaskingToPatientPhoneItems<
	T extends { patientPhone?: string | null | undefined },
>(
	items: readonly T[],
	maskActive: boolean,
): Array<T | MaskedAppointmentPhoneItem<T>> {
	if (!maskActive) {
		return items.map((item) => item);
	}
	return items.map((item) => {
		const { patientPhone, ...rest } = item;
		return {
			...rest,
			phoneMasked: maskDlpPhoneNumber(patientPhone ?? null),
			phoneRevealed: false as const,
		};
	});
}
