import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7, type CuratorFunnelStage, type CuratorPatientQueueItem } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { isPlainRecord, parseJsonEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { normalizeToCuratorFunnelStage } from "../../treatment-plans/curatorStageMapping";

export function formatCuratorLoadError(status?: number): string {
	if (status === 403) {
		return "Очередь куратора недоступна для вашей роли. Если доступ нужен для работы, обратитесь к руководителю клиники.";
	}
	if (status === 401) {
		return "Сессия истекла — войдите заново, чтобы загрузить очередь пациентов.";
	}
	return "Не удалось загрузить очередь куратора — нет связи с сервером. Нажмите «Повторить».";
}

export type CuratorQueueFetchResult =
	| { readonly ok: true; readonly items: CuratorPatientQueueItem[] }
	| { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export async function fetchCuratorQueueFromServer(
	signal?: AbortSignal,
	fetchImpl: typeof fetch = fetch,
): Promise<CuratorQueueFetchResult> {
	try {
		const res = await fetchImpl("/api/analytics/curators", {
			headers: denteClinicalReadHeaders(),
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			clientLogger.warn(
				"Failed to fetch curator queue",
				{ status: res.status },
				{ module: "useCuratorDashboardData" },
			);
			return {
				ok: false,
				status: res.status,
				error: formatCuratorLoadError(res.status),
			};
		}
		const payload = await parseJsonEnvelope(
			res,
			isPlainRecord,
			"Не удалось разобрать очередь куратора",
		);
		const rawQueue = Array.isArray(payload.queue)
			? (payload.queue as readonly CuratorPatientQueueItem[])
			: [];
		return {
			ok: true,
			items: rawQueue.map((item) => ({
				...item,
				funnelStage: normalizeToCuratorFunnelStage(item.funnelStage),
			})),
		};
	} catch (err) {
		if (err instanceof Error && err.name === "AbortError") {
			throw err;
		}
		clientLogger.warn(
			"Failed to fetch curator queue from server",
			err,
			{ module: "useCuratorDashboardData" },
		);
		return { ok: false, error: formatCuratorLoadError() };
	}
}

export async function persistCuratorNoteToServer(
	params: {
		readonly patientId: string;
		readonly treatmentPlanId: string;
		readonly stage: CuratorFunnelStage;
		readonly notes: string;
	},
	fetchImpl: typeof fetch = fetch,
): Promise<{ readonly ok: boolean; readonly trimmedNotes: string }> {
	const trimmedNotes = params.notes.trim();
	try {
		const res = await fetchImpl("/api/analytics/curators/stage", {
			method: "PATCH",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
				...denteClinicalMutationHeaders(),
			},
			body: JSON.stringify({
				patientId: params.patientId,
				treatmentPlanId: params.treatmentPlanId,
				stage: params.stage,
				notes: trimmedNotes,
			}),
		});
		if (!res.ok) {
			throw new Error(`Note persistence rejected (${res.status})`);
		}
		return { ok: true, trimmedNotes };
	} catch (err) {
		clientLogger.error("Failed to persist curator note", err, {
			module: "useCuratorDashboardData",
		});
		return { ok: false, trimmedNotes };
	}
}

export function useCuratorDashboardData(initialError?: string | null) {
	const [queueItems, setQueueItems] = useState<CuratorPatientQueueItem[]>([]);
	const [isLoading, setIsLoading] = useState<boolean>(!initialError);
	const [error, setError] = useState<string | null>(initialError ?? null);
	const abortControllerRef = useRef<AbortController | null>(null);

	const loadCuratorsData = useCallback(async () => {
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setIsLoading(true);
		setError(null);
		try {
			const result = await fetchCuratorQueueFromServer(controller.signal);
			if (controller.signal.aborted) return;
			if (!result.ok) {
				setQueueItems([]);
				setError(result.error);
				return;
			}
			setQueueItems(result.items);
			setError(null);
		} catch (err) {
			if (err instanceof Error && err.name === "AbortError") {
				return;
			}
			if (!controller.signal.aborted) {
				setQueueItems([]);
				setError(formatCuratorLoadError());
			}
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		void loadCuratorsData();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [loadCuratorsData]);

	const advanceStage = useCallback(async (patientId: string, treatmentPlanId: string, nextStage: CuratorFunnelStage) => {
		try {
			const res = await fetch("/api/analytics/curators/stage", {
				method: "PATCH",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify({ patientId, treatmentPlanId, stage: nextStage }),
			});
			if (!res.ok) {
				const fallbackRes = await fetch(`/api/patients/${encodeURIComponent(patientId)}/administrative-profile`, {
					method: "PUT",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
						...denteClinicalMutationHeaders(),
					},
					body: JSON.stringify({ curatorFunnelStage: nextStage, treatmentPlanId }),
				});
				if (!fallbackRes.ok) {
					throw new Error(`Stage persistence rejected (${fallbackRes.status})`);
				}
			}
		} catch (err) {
			clientLogger.error("Failed to persist curator stage", err, { module: "useCuratorDashboardData" });
			showToast("Не удалось сохранить этап — проверьте связь и повторите", "warning");
			return;
		}

		setQueueItems((prev) =>
			prev.map((q) => (q.treatmentPlanId === treatmentPlanId ? { ...q, funnelStage: nextStage } : q)),
		);
	}, []);

	const saveNote = useCallback(
		async (
			patientId: string,
			treatmentPlanId: string,
			stage: CuratorFunnelStage,
			notes: string,
		): Promise<boolean> => {
			const result = await persistCuratorNoteToServer({
				patientId,
				treatmentPlanId,
				stage,
				notes,
			});
			if (!result.ok) {
				showToast("Не удалось сохранить заметку — повторите попытку", "warning");
				return false;
			}

			setQueueItems((prev) =>
				prev.map((q) =>
					q.treatmentPlanId === treatmentPlanId
						? { ...q, notes: result.trimmedNotes || null }
						: q,
				),
			);
			showToast(result.trimmedNotes ? "Заметка контакта сохранена" : "Заметка очищена", "success");
			return true;
		},
		[],
	);

	return {
		queueItems,
		setQueueItems,
		isLoading,
		error,
		advanceStage,
		saveNote,
		refresh: loadCuratorsData,
	};
}
