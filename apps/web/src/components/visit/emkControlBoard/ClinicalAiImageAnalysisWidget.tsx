import React, { useEffect, useState } from "react";
import { Activity, AlertTriangle } from "lucide-react";
import { getApiCacheScope } from "../../../lib/apiCache/index";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { extractStaffTokenClaims } from "../../../lib/denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { fetchClinicalAiImagingReportsApi } from "../../../services/visitApi";
import { MemoryLruCache } from "../../../utils/lowSpecHdd/lruCache";
import { logger } from "../../../utils/logger";
import type { ClinicalAiReport } from "./types";

const AI_REPORTS_CACHE_MAX_ENTRIES = 50;
const AI_REPORTS_CACHE_TTL_MS = 25_000;
const AI_REPORTS_CACHE_MAX_BYTES = 2 * 1024 * 1024;

const aiReportsCache = new MemoryLruCache<string, ClinicalAiReport[]>({
	maxEntries: AI_REPORTS_CACHE_MAX_ENTRIES,
	defaultTtlMs: AI_REPORTS_CACHE_TTL_MS,
	maxBytes: AI_REPORTS_CACHE_MAX_BYTES,
});

const aiReportsInFlight = new Map<string, Promise<ClinicalAiReport[]>>();
let aiReportsCacheEpoch = 0;

function hashActorScope(raw: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < raw.length; i += 1) {
		const code = raw.charCodeAt(i);
		h1 ^= code;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= code + i;
		h2 = Math.imul(h2, 0x85ebca6b);
	}
	return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function buildAiReportsCacheKey(patientId: string): string {
	const staffToken = readDenteStaffToken() ?? "";
	const clinicToken = readDenteClinicToken() ?? "";
	const apiScope = getApiCacheScope() ?? "";
	const claims = extractStaffTokenClaims(staffToken || undefined);
	const actorFingerprint = hashActorScope(`${staffToken}\0${clinicToken}\0${apiScope}`);
	const actorKey = `${claims.userId ?? "anon"}:${claims.role ?? "none"}:${apiScope}:${actorFingerprint}`;
	return `${actorKey}:${patientId.trim().toLowerCase()}`;
}

function isSafeReportHref(url: string): boolean {
	if (url.startsWith("/") && !url.startsWith("//")) return true;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch (err: unknown) {
		logger.warn("Rejected malformed AI report URL", err);
		return false;
	}
}

export function normalizeClinicalAiReports(rawItems: readonly unknown[]): ClinicalAiReport[] {
	const normalized: ClinicalAiReport[] = [];
	for (const item of rawItems) {
		if (!isPlainRecord(item)) continue;
		const reportUrl = typeof item.reportUrl === "string" ? item.reportUrl.trim() : "";
		if (!reportUrl || !isSafeReportHref(reportUrl)) continue;
		const id = typeof item.id === "string" ? item.id : "";
		const createdAt = typeof item.createdAt === "string" ? item.createdAt : null;
		normalized.push({ id, reportUrl, createdAt });
	}
	return normalized;
}

export function clearClinicalAiReportsCache(): void {
	aiReportsCacheEpoch += 1;
	aiReportsCache.clear();
	aiReportsInFlight.clear();
}

onClinicEvent("auth:changed", clearClinicalAiReportsCache);
onClinicEvent("staff:switched", clearClinicalAiReportsCache);
onClinicEvent("branch:changed", clearClinicalAiReportsCache);

/**
 * Deduplicates concurrent report requests across multiple EmkVisitCard instances
 * for the same patient and caches successful responses for 25s per (actor/branch, patientId).
 * Errors are never cached so transient failures and permission changes always retry cleanly.
 * Shared in-flight requests intentionally do not bind a single card's AbortSignal.
 */
export async function fetchClinicalAiReportsCached(patientId: string): Promise<ClinicalAiReport[]> {
	const trimmedPatientId = patientId.trim();
	if (!trimmedPatientId) return [];

	const cacheKey = buildAiReportsCacheKey(trimmedPatientId);
	const cached = aiReportsCache.get(cacheKey);
	if (cached !== undefined) {
		return cached;
	}
	const inFlight = aiReportsInFlight.get(cacheKey);
	if (inFlight !== undefined) {
		return inFlight;
	}

	const requestEpoch = aiReportsCacheEpoch;
	const pending = fetchClinicalAiImagingReportsApi(trimmedPatientId)
		.then((loaded) => {
			const normalized = normalizeClinicalAiReports(loaded);
			if (aiReportsCacheEpoch === requestEpoch) {
				aiReportsCache.set(cacheKey, normalized);
			}
			return normalized;
		})
		.finally(() => {
			if (aiReportsInFlight.get(cacheKey) === pending) {
				aiReportsInFlight.delete(cacheKey);
			}
		});

	aiReportsInFlight.set(cacheKey, pending);
	return pending;
}

export function ClinicalAiImageAnalysisWidget({ patientId }: { patientId: string }) {
	const [reports, setReports] = useState<ClinicalAiReport[]>([]);
	const [loadError, setLoadError] = useState<string | null>(null);

	useEffect(() => {
		if (!patientId) {
			setReports([]);
			setLoadError(null);
			return;
		}
		let cancelled = false;
		setReports([]);
		setLoadError(null);
		fetchClinicalAiReportsCached(patientId)
			.then((loaded) => {
				if (cancelled) return;
				setReports(loaded);
				setLoadError(null);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				logger.error("Failed to load AI image analysis reports", err);
				setLoadError("Клинический ИИ-анализ снимков временно недоступен");
			});
		return () => {
			cancelled = true;
		};
	}, [patientId]);

	if (loadError) {
		return (
			<div
				style={{
					color: "var(--danger, #ef4444)",
					fontSize: 12,
					display: "flex",
					alignItems: "center",
					gap: 4,
				}}
				data-testid="ai-image-analysis-error"
			>
				<AlertTriangle size={13} /> {loadError}
			</div>
		);
	}

	if (reports.length === 0) return null;

	return (
		<div
			style={{
				marginTop: "8px",
				padding: "8px 12px",
				background: "rgba(13, 148, 136, 0.08)",
				border: "1px solid rgba(13, 148, 136, 0.2)",
				borderRadius: "8px",
				fontSize: "12px",
				color: "var(--primary-text, #0f766e)",
				display: "flex",
				alignItems: "center",
				gap: "8px",
			}}
			data-testid="clinical-ai-image-analysis-widget"
		>
			<Activity size={15} />
			<div>
				<strong>Клинический ИИ-анализ снимков:</strong> Найдено заключений ({reports.length})
			</div>
			<div style={{ marginLeft: "auto", display: "flex", gap: "6px" }}>
				{reports.map((r, reportIdx) => (
					<a
						key={r.id || r.reportUrl || `report-item-${r.createdAt || reportIdx}`}
						href={r.reportUrl}
						target="_blank"
						rel="noreferrer"
						style={{
							color: "var(--primary-text, #0f766e)",
							textDecoration: "underline",
							fontWeight: 500,
						}}
					>
						Заключение #{reportIdx + 1}
					</a>
				))}
			</div>
		</div>
	);
}

/** Алиас для обратной совместимости вызовов без коммерческого бренда */
export const DiagnocatReportWidget = ClinicalAiImageAnalysisWidget;
