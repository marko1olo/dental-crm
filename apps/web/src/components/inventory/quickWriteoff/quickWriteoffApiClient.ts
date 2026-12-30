import { generateUuidV7 } from "@dental/shared";

export interface QuickWriteoffApiContext {
	organizationId: string;
	getHeaders: (extra?: Record<string, string>) => Record<string, string>;
}

function buildQuickWriteoffHeaders(ctx: QuickWriteoffApiContext): Record<string, string> {
	return {
		...ctx.getHeaders({ "Content-Type": "application/json" }),
		"Idempotency-Key": generateUuidV7(),
	};
}

export async function apiQuickWriteoffStandardKit(
	ctx: QuickWriteoffApiContext,
	options?: { visitId?: string; cabinetId?: string; chairId?: string; notes?: string },
) {
	return fetch(`/api/inventory/${ctx.organizationId}/quick-writeoff-standard-kit`, {
		method: "POST",
		headers: buildQuickWriteoffHeaders(ctx),
		body: JSON.stringify({
			...(options?.visitId !== undefined ? { visitId: options.visitId } : {}),
			...(options?.notes !== undefined ? { notes: options.notes } : {}),
		}),
	});
}

export async function apiQuickWriteoffCarpules(
	ctx: QuickWriteoffApiContext,
	options?: {
		carpulesCount?: number; drugName?: string; visitId?: string;
		cabinetId?: string; chairId?: string; disposalReason?: string;
		isBroken?: boolean; isPartial?: boolean; disinfectionMethod?: string; notes?: string;
	},
) {
	return fetch(`/api/inventory/${ctx.organizationId}/quick-writeoff-carpules`, {
		method: "POST",
		headers: buildQuickWriteoffHeaders(ctx),
		body: JSON.stringify({
			...(options?.carpulesCount !== undefined ? { carpulesCount: options.carpulesCount } : {}),
			...(options?.drugName !== undefined ? { drugName: options.drugName } : {}),
			...(options?.visitId !== undefined ? { visitId: options.visitId } : {}),
			...(options?.notes !== undefined ? { notes: options.notes } : {}),
		}),
	});
}

export async function apiQuickWriteoffPackage(
	ctx: QuickWriteoffApiContext,
	payload: {
		readonly packageId: string;
		readonly quantityMultiplier?: number | undefined;
		readonly visitId?: string | undefined;
		readonly notes?: string | undefined;
		readonly idempotencyKey?: string | undefined;
	},
	fetchFn: typeof fetch = fetch,
) {
	const headers = {
		...ctx.getHeaders({ "Content-Type": "application/json" }),
		"Idempotency-Key": payload.idempotencyKey ?? generateUuidV7(),
	};
	return fetchFn(`/api/inventory/${encodeURIComponent(ctx.organizationId)}/quick-writeoff-package`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			packageId: payload.packageId,
			...(payload.quantityMultiplier !== undefined ? { quantityMultiplier: payload.quantityMultiplier } : {}),
			...(payload.visitId !== undefined ? { visitId: payload.visitId } : {}),
			...(payload.notes !== undefined ? { notes: payload.notes } : {}),
		}),
	});
}

export async function apiQuickWriteoffSterilizationKit(
	ctx: QuickWriteoffApiContext,
	options?: { visitId?: string; cabinetId?: string; chairId?: string; notes?: string },
) {
	return apiQuickWriteoffPackage(ctx, {
		packageId: "sterilization_kit",
		...(options?.visitId !== undefined ? { visitId: options.visitId } : {}),
		notes: options?.notes ?? "Быстрое списание: Набор стерилизации: 1 лоток + перчатки",
	});
}

export async function apiQuickWriteoffShiftBundle(
	ctx: QuickWriteoffApiContext,
	bundleType: "therapy" | "orthopedics" | "surgery",
	options?: { visitId?: string; cabinetId?: string; chairId?: string; notes?: string },
) {
	return fetch(`/api/inventory/${ctx.organizationId}/quick-writeoff-shift-bundle`, {
		method: "POST",
		headers: buildQuickWriteoffHeaders(ctx),
		body: JSON.stringify({
			bundleType,
			...(options?.visitId !== undefined ? { visitId: options.visitId } : {}),
			...(options?.notes !== undefined ? { notes: options.notes } : {}),
		}),
	});
}

export type QuickWriteoffVisitBundleType =
	| "therapy"
	| "surgery"
	| "hygiene"
	| "orthopedics_prep"
	| "orthopedics_impression"
	| "orthopedics_temporary"
	| "orthopedics_cementation";

export async function apiQuickWriteoffVisitBundle(
	ctx: QuickWriteoffApiContext,
	visitType: QuickWriteoffVisitBundleType,
	options?: {
		visitId?: string | undefined;
		cabinetId?: string | undefined;
		chairId?: string | undefined;
		notes?: string | undefined;
		idempotencyKey?: string | undefined;
		allowOverdraft?: boolean | undefined;
		baseUrl?: string | undefined;
	},
) {
	const headers = {
		...ctx.getHeaders({ "Content-Type": "application/json" }),
		"Idempotency-Key": options?.idempotencyKey ?? generateUuidV7(),
	};
	const originPrefix = options?.baseUrl ? options.baseUrl.replace(/\/+$/, "") : "";
	const endpoint = `${originPrefix}/api/inventory/${encodeURIComponent(ctx.organizationId)}/quick-writeoff-visit-bundle`;
	return fetch(endpoint, {
		method: "POST",
		headers,
		body: JSON.stringify({
			visitType,
			...(options?.visitId !== undefined ? { visitId: options.visitId } : {}),
			...(options?.notes !== undefined ? { notes: options.notes } : {}),
			// Backend always applies Soft Negative Stock in executeUnifiedStockDeduction; omit unknown keys from .strict() body.
		}),
	});
}
