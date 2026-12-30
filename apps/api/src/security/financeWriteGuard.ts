/**
 * financeWriteGuard.ts — SSOT wrapper combining CASHBOX_WRITE_PERMISSION with
 * `basePermission: "finance.write"` metadata so `DemoWriteForbidden` and scoped
 * Open API key checks (`finance:write`) stay enforced without modifying
 * `cashboxAccessGuard.ts` (pending Owner Decision on `one_chair`).
 */

import { CASHBOX_WRITE_PERMISSION } from "./cashboxAccessGuard.js";
import type { TenantPermissionRequirement } from "./unifiedAuthPerimeter.js";

export const FINANCE_CASHBOX_WRITE_PERMISSION: TenantPermissionRequirement = {
	basePermission: "finance.write",
	customCheck: CASHBOX_WRITE_PERMISSION.customCheck,
};
