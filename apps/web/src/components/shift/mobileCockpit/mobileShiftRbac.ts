import { hasPermission, type WorldCurrencyCode } from "@dental/shared";
import { isDoctorEarningsRoleVisible } from "../cashSection/DoctorShiftEarningsCard";

/**
 * Roles that see clinic cash drawer channel totals (cash/card/SBP/deposit) on mobile shift.
 * Excludes doctor/solo_doctor/head_doctor/owner per Mandate 8n / F13 DoctorShift separation.
 */
const DOCTOR_SHIFT_EXCLUDED_CASH_DRAWER_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"solo_doctor",
	"head_doctor",
	"doctor",
]);

export function canViewMobileShiftCashDrawer(userRole?: string | undefined): boolean {
	const normalized = (userRole ?? "").trim().toLowerCase();
	if (!normalized || DOCTOR_SHIFT_EXCLUDED_CASH_DRAWER_ROLES.has(normalized)) {
		return false;
	}
	if (normalized === "cashier" || normalized === "admin") {
		return true;
	}
	return hasPermission(normalized, "finance.cashier_operations", "full");
}

/**
 * Roles allowed to see the "Оплата" queue tab and checkout shortcut on mobile shift.
 */
export function canUseMobileShiftPaymentTab(
	userRole?: string | undefined,
	clinicMode?: string | null | undefined,
): boolean {
	const normalized = (userRole ?? "").trim().toLowerCase();
	const isSolo = clinicMode === "solo_doctor" || normalized === "solo_doctor";
	if (isSolo) return true;
	if (!normalized) return false;
	if (normalized === "cashier" || normalized === "admin") {
		return true;
	}
	return hasPermission(normalized, "finance.cashier_operations", "full", {
		isSoloDoctor: isSolo,
	});
}

export { isDoctorEarningsRoleVisible };

const CASH_IN_QUICK_PRESETS_BY_CURRENCY: Readonly<Partial<Record<WorldCurrencyCode, readonly number[]>>> = {
	RUB: [1000, 3000, 5000, 10000],
	KZT: [5000, 10000, 20000, 50000],
	UZS: [100000, 200000, 500000, 1000000],
	BYN: [50, 100, 200, 500],
	AMD: [5000, 10000, 20000, 50000],
	KGS: [1000, 2000, 5000, 10000],
	USD: [20, 50, 100, 200],
	EUR: [20, 50, 100, 200],
	GBP: [20, 50, 100, 200],
	AED: [100, 200, 500, 1000],
	KWD: [5, 10, 20, 50],
	BHD: [5, 10, 20, 50],
	OMR: [5, 10, 20, 50],
	JPY: [1000, 3000, 5000, 10000],
	KRW: [10000, 30000, 50000, 100000],
};

/**
 * Currency-configured quick cash-in preset amounts (empty array when unconfigured so UI uses manual input).
 */
export function getCashInQuickPresets(currencyCode: WorldCurrencyCode): readonly number[] {
	return CASH_IN_QUICK_PRESETS_BY_CURRENCY[currencyCode] ?? [];
}
