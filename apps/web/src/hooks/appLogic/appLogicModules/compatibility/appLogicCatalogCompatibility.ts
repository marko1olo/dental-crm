/**
 * DENTE CRM — App Logic Catalog Compatibility Adapter
 *
 * Dedicated sub-module for service catalog CRUD operations within legacy appLogic bag.
 */

import { generateUuidV7 } from "@dental/shared";
import { responseErrorMessage } from "../../../../AppHelpers";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { denteQueryClient } from "../../../../lib/queryClient";
import { invalidateClinicDomains } from "../../../../lib/query/index";
import { logger } from "../../../../utils/logger";

export interface ServiceCatalogCompatibilityHelpers {
	readonly createServiceCatalogItem: (data: unknown) => Promise<unknown>;
	readonly updateServiceCatalogItem: (serviceId: string, updates: unknown) => Promise<unknown>;
	readonly deleteServiceCatalogItem: (serviceId: string) => Promise<boolean>;
}

function readSettingsHeaders(
	auth: Record<string, unknown>,
	extra?: Record<string, string>,
): Record<string, string> {
	const fn = auth.settingsAccessHeaders;
	if (typeof fn !== "function") {
		return extra ? { ...extra } : {};
	}
	const raw: unknown = extra ? fn(extra) : fn();
	if (typeof raw !== "object" || raw === null) {
		return extra ? { ...extra } : {};
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}

function reportCatalogError(appStore: Record<string, unknown>, msg: string): void {
	const setError = appStore.setError;
	if (typeof setError === "function") {
		setError(msg);
	}
}

export function buildServiceCatalogCompatibility(
	auth: Record<string, unknown>,
	appStore: Record<string, unknown>,
	_loadDashboard?: ((options?: { adminSecret?: string }) => Promise<void>) | (() => Promise<void>) | undefined,
): ServiceCatalogCompatibilityHelpers {
	const createServiceCatalogItem = async (data: unknown) => {
		try {
			const baseHeaders = readSettingsHeaders(auth, { "Content-Type": "application/json" });
			const headers = { ...baseHeaders, "Idempotency-Key": generateUuidV7() };
			const response = await fetch("/api/settings/catalog", {
				method: "POST",
				headers,
				body: JSON.stringify(data),
			});
			if (!response.ok) {
				const errMsg = await responseErrorMessage(response, "Ошибка создания услуги");
				reportCatalogError(appStore, errMsg);
				return null;
			}
			const result: unknown = unwrapApiEnvelope(await response.json());
			await invalidateClinicDomains(denteQueryClient, ["catalogs", "billing", "staffSettings"]);
			return result;
		} catch (err: unknown) {
			logger.warn("[appLogicCatalogCompatibility] Failed to create service catalog item:", err);
			reportCatalogError(appStore, "Сбой сети при создании услуги");
			return null;
		}
	};

	const updateServiceCatalogItem = async (serviceId: string, updates: unknown) => {
		try {
			const baseHeaders = readSettingsHeaders(auth, { "Content-Type": "application/json" });
			const headers = { ...baseHeaders, "Idempotency-Key": generateUuidV7() };
			const response = await fetch(`/api/settings/catalog/${serviceId}`, {
				method: "PUT",
				headers,
				body: JSON.stringify(updates),
			});
			if (!response.ok) {
				const errMsg = await responseErrorMessage(response, "Ошибка обновления услуги");
				reportCatalogError(appStore, errMsg);
				return null;
			}
			const result: unknown = unwrapApiEnvelope(await response.json());
			await invalidateClinicDomains(denteQueryClient, ["catalogs", "billing", "staffSettings"]);
			return result;
		} catch (err: unknown) {
			logger.warn("[appLogicCatalogCompatibility] Failed to update service catalog item:", err);
			reportCatalogError(appStore, "Сбой сети при обновлении услуги");
			return null;
		}
	};

	const deleteServiceCatalogItem = async (serviceId: string) => {
		try {
			const baseHeaders = readSettingsHeaders(auth);
			const headers = { ...baseHeaders, "Idempotency-Key": generateUuidV7() };
			const response = await fetch(`/api/settings/catalog/${serviceId}`, {
				method: "DELETE",
				headers,
			});
			if (!response.ok) {
				const errMsg = await responseErrorMessage(response, "Ошибка удаления услуги");
				reportCatalogError(appStore, errMsg);
				return false;
			}
			await invalidateClinicDomains(denteQueryClient, ["catalogs", "billing", "staffSettings"]);
			return true;
		} catch (err: unknown) {
			logger.warn("[appLogicCatalogCompatibility] Failed to delete service catalog item:", err);
			reportCatalogError(appStore, "Сбой сети при удалении услуги");
			return false;
		}
	};

	return {
		createServiceCatalogItem,
		updateServiceCatalogItem,
		deleteServiceCatalogItem,
	};
}
