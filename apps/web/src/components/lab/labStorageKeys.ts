/**
 * SSOT storage key builders (org-scoped) and in-memory shade handoff bus for Dental Lab (ЗТЛ).
 * Replaces global un-scoped `dente_active_lab_shade_preset` localStorage leaks (ROT-041).
 */

import { buildOrgScopedStorageKey, resolveActiveOfflineOrgScope } from "../../lib/orgScope.js";

const PENDING_LAB_ORDER_DRAFT_BASE_KEY = "dente_pending_lab_order_draft";

export interface PendingLabShadePresetPayload {
	readonly shade?: string | undefined;
	readonly beforeShade?: string | undefined;
	readonly afterShade?: string | undefined;
	readonly shadeCode?: string | undefined;
	readonly color?: string | undefined;
	readonly comment?: string | undefined;
	readonly date: string;
}

let pendingLabShadePreset: PendingLabShadePresetPayload | null = null;

export function resolveDefaultLabNameStorageKey(organizationId?: string | null): string {
	return `dente_default_lab_name:${resolveActiveOfflineOrgScope(organizationId)}`;
}

export function resolveCustomLabNamesStorageKey(organizationId?: string | null): string {
	return `dente_custom_lab_names:${resolveActiveOfflineOrgScope(organizationId)}`;
}

export function buildPendingLabOrderDraftStorageKey(organizationId?: string | null): string {
	return buildOrgScopedStorageKey(PENDING_LAB_ORDER_DRAFT_BASE_KEY, organizationId);
}

export function setPendingLabShadePreset(payload: PendingLabShadePresetPayload): void {
	pendingLabShadePreset = payload;
}

export function consumePendingLabShadePreset(): PendingLabShadePresetPayload | null {
	const current = pendingLabShadePreset;
	pendingLabShadePreset = null;
	return current;
}

export function clearPendingLabShadePreset(): void {
	pendingLabShadePreset = null;
}
