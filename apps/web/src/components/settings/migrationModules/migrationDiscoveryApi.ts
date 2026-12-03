/**
 * apps/web/src/components/settings/migrationModules/migrationDiscoveryApi.ts
 *
 * Local desktop & HTTP auto-discovery bridge for Omni-Migrator 2.0.
 */

import { generateUuidV7 } from "@dental/shared";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
import type { DesktopDetectedLegacyCrm } from "../../../native/desktop/types";

export interface DetectedLocalCrmSummary {
	readonly id: string;
	readonly vendor: string;
	readonly titleRu: string;
	readonly detectedPath: string;
	readonly estimatedSizeMb: number;
	readonly imagingFileCount: number;
	readonly connectorKind: string;
}

export function readMigrationHttpError(rawText: string, status: number): string {
	try {
		const parsed: unknown = JSON.parse(rawText);
		const unwrapped = unwrapApiEnvelope(parsed);
		if (typeof unwrapped === "object" && unwrapped !== null) {
			if ("message" in unwrapped && typeof unwrapped.message === "string") {
				return unwrapped.message;
			}
			if ("error" in unwrapped && typeof unwrapped.error === "string") {
				return unwrapped.error;
			}
		}
	} catch (err: unknown) {
		console.warn("[MigrationWizard] Non-JSON error body:", err);
	}
	return `Сервер вернул ошибку (${status}). Попробуйте повторить действие.`;
}

function mapDesktopCrms(
	list: readonly DesktopDetectedLegacyCrm[],
): DetectedLocalCrmSummary[] {
	return list.map((item, idx) => ({
		id: item.id ?? `local-${idx}`,
		vendor: item.crmVendor ?? item.vendor,
		titleRu: item.titleRu ?? item.vendor,
		detectedPath: item.detectedPath,
		estimatedSizeMb: item.estimatedSizeMb,
		imagingFileCount: item.imagingFileCount ?? 0,
		connectorKind: item.connectorKind ?? "file_bundle",
	}));
}

function extractDetectedCrmsFromRecord(
	raw: Record<string, unknown>,
): DetectedLocalCrmSummary[] {
	const list = Array.isArray(raw.detected)
		? raw.detected
		: Array.isArray(raw.crms)
			? raw.crms
			: Array.isArray(raw.items)
				? raw.items
				: [];
	const out: DetectedLocalCrmSummary[] = [];
	for (let i = 0; i < list.length; i += 1) {
		const item: unknown = list[i];
		if (typeof item !== "object" || item === null) continue;
		const vendor =
			"crmVendor" in item && typeof item.crmVendor === "string"
				? item.crmVendor
				: "vendor" in item && typeof item.vendor === "string"
					? item.vendor
					: "Программа клиники";
		const titleRu =
			"titleRu" in item && typeof item.titleRu === "string"
				? item.titleRu
				: vendor;
		const detectedPath =
			"detectedPath" in item && typeof item.detectedPath === "string"
				? item.detectedPath
				: "";
		const estimatedSizeMb =
			"estimatedSizeMb" in item && typeof item.estimatedSizeMb === "number"
				? item.estimatedSizeMb
				: 0;
		const imagingFileCount =
			"imagingFileCount" in item && typeof item.imagingFileCount === "number"
				? item.imagingFileCount
				: 0;
		const connectorKind =
			"connectorKind" in item && typeof item.connectorKind === "string"
				? item.connectorKind
				: "file_bundle";
		out.push({
			id: `crm-${i}-${vendor}`,
			vendor,
			titleRu,
			detectedPath,
			estimatedSizeMb,
			imagingFileCount,
			connectorKind,
		});
	}
	return out;
}

export async function runLocalDiscoveryApi(): Promise<DetectedLocalCrmSummary[]> {
	const nativeBridge =
		typeof window !== "undefined" ? window.denteDesktopNative : undefined;
	if (nativeBridge?.migrationDiscoverLocalCrms) {
		const raw = await nativeBridge.migrationDiscoverLocalCrms({});
		return extractDetectedCrmsFromRecord(raw);
	}
	if (nativeBridge?.detectLocalLegacyCrms) {
		const rawList = await nativeBridge.detectLocalLegacyCrms({});
		return mapDesktopCrms(rawList);
	}

	const res = await fetch(resolveApiUrl("/api/migration/discover"), {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({}),
	});
	const txt = await res.text();
	if (!res.ok) {
		throw new Error(readMigrationHttpError(txt, res.status));
	}
	const parsed: unknown = txt.trim() ? JSON.parse(txt) : {};
	const unwrapped = unwrapApiEnvelope(parsed);
	if (typeof unwrapped === "object" && unwrapped !== null) {
		return extractDetectedCrmsFromRecord(
			Object.fromEntries(Object.entries(unwrapped)),
		);
	}
	return [];
}
