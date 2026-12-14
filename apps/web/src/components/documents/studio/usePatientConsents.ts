/**
 * apps/web/src/components/documents/studio/usePatientConsents.ts
 *
 * Хук реактивной синхронизации согласий пациента из PostgreSQL 18 через Fastify API (Мандаты 8e, 8n).
 */

import { useState, useEffect, useCallback } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchPatientConsents } from "../services/documentsApiClient";

export function usePatientConsents(isOpen: boolean, patientId?: string) {
	const [patientConsentsMap, setPatientConsentsMap] = useState<Record<string, { grantedAt: string }>>({});

	useEffect(() => {
		if (!isOpen || !patientId) return;
		let isMounted = true;
		const controller = new AbortController();

		void (async () => {
			try {
				const data = await fetchPatientConsents(patientId, controller.signal);
				if (!isMounted || !data.consents) return;
				const map: Record<string, { grantedAt: string }> = {};
				for (const item of data.consents) {
					if (isPlainRecord(item) && typeof item.kind === "string" && typeof item.grantedAt === "string") {
						map[item.kind] = { grantedAt: item.grantedAt };
					}
				}
				setPatientConsentsMap(map);
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") return;
				clientLogger.warn("[usePatientConsents] Failed to load patient consents", err, {
					module: "Documents",
				});
			}
		})();

		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [isOpen, patientId]);

	const recordConsentLocally = useCallback((key: string, grantedAtIso: string) => {
		setPatientConsentsMap((prev) => ({
			...prev,
			[key]: { grantedAt: grantedAtIso },
		}));
	}, []);

	return { patientConsentsMap, recordConsentLocally };
}
