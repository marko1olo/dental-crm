import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClinicalTaskCallType } from "@dental/shared";
import { mapRecallCandidateToRecord } from "./recallCandidateAdapter";
import {
	filterAndSortRecallCandidates,
	type PatientRecallRecord,
	type RecallContactStatus,
	type RecallCycleType,
	type RecallPeriodFilter,
} from "./patientRecallEngine";
import type { RecallHubActiveTab } from "./RecallHubHeader";
import type { QuickBookingSlotInfo } from "../schedule/QuickBookingDrawerTypes";
import { calculateRecallStatusCounts, extractUniqueDoctors } from "./useRecallHubSelectors";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { isAbortError } from "../../lib/abortError";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";

function optionalString(rec: Record<string, unknown>, key: string): string | null | undefined {
	const v = rec[key];
	return typeof v === "string" ? v : v === null ? null : undefined;
}

function optionalNumber(rec: Record<string, unknown>, key: string): number | null | undefined {
	const v = rec[key];
	return typeof v === "number" ? v : v === null ? null : undefined;
}

function mapRawRecallCandidate(
	rawItem: unknown,
	clinicTimezone?: string | null | undefined,
): PatientRecallRecord | null {
	if (!isPlainRecord(rawItem)) return null;
	const rawLastCompleted = rawItem.lastCompletedAt;
	const lastCompletedAt =
		typeof rawLastCompleted === "string" || rawLastCompleted instanceof Date
			? rawLastCompleted
			: rawLastCompleted === null
				? null
				: undefined;
	return mapRecallCandidateToRecord({
		patientId: optionalString(rawItem, "patientId"),
		id: optionalString(rawItem, "id"),
		fullName: optionalString(rawItem, "fullName"),
		phone: optionalString(rawItem, "phone"),
		email: optionalString(rawItem, "email"),
		lastCompletedAt,
		monthsSinceLastVisit: optionalNumber(rawItem, "monthsSinceLastVisit"),
		band: optionalString(rawItem, "band"),
		reason: optionalString(rawItem, "reason"),
		suggestedIntervalMonths: optionalNumber(rawItem, "suggestedIntervalMonths"),
		cohortType: optionalString(rawItem, "cohortType"),
		cycleType: optionalString(rawItem, "cycleType"),
		status: optionalString(rawItem, "status"),
		notes: optionalString(rawItem, "notes"),
		lastContactChannel: optionalString(rawItem, "lastContactChannel"),
		attendingDoctorId: optionalString(rawItem, "attendingDoctorId"),
		attendingDoctorName: optionalString(rawItem, "attendingDoctorName"),
		lastProcedureCategory: optionalString(rawItem, "lastProcedureCategory"),
		historicalRevenueRub: optionalNumber(rawItem, "historicalRevenueRub"),
		dueDate: optionalString(rawItem, "dueDate"),
		daysOverdue: optionalNumber(rawItem, "daysOverdue"),
	}, clinicTimezone);
}

export interface RecallCandidatesLoadParams {
	readonly scopeKey: string;
	readonly force?: boolean | undefined;
	readonly buildHeaders: () => Record<string, string>;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export type RecallCandidatesLoadResult =
	| { readonly status: "loaded"; readonly candidates: readonly PatientRecallRecord[] }
	| { readonly status: "skipped" }
	| { readonly status: "aborted" }
	| { readonly status: "error"; readonly errorMessage: string };

export interface RecallCandidatesLoader {
	load: (params: RecallCandidatesLoadParams) => Promise<RecallCandidatesLoadResult>;
	abortPending: () => void;
}

function humanizeRecallLoadError(status: number): string {
	if (status === 429) {
		return "Слишком много запросов к списку пациентов. Подождите несколько секунд и нажмите «Повторить».";
	}
	if (status === 401 || status === 403) {
		return "Нужно обновить вход в систему, чтобы открыть список пациентов. После входа нажмите «Повторить».";
	}
	return "Не удалось загрузить список пациентов. Карты пациентов в порядке — нажмите «Повторить».";
}

export function createRecallCandidatesLoader(): RecallCandidatesLoader {
	let activeController: AbortController | null = null;
	let inFlightScopeKey: string | null = null;
	let loadedScopeKey: string | null = null;
	let failedScopeKey: string | null = null;

	const abortPending = () => {
		if (activeController) {
			activeController.abort();
			activeController = null;
		}
		inFlightScopeKey = null;
	};

	const load = async (params: RecallCandidatesLoadParams): Promise<RecallCandidatesLoadResult> => {
		const { scopeKey, force = false, buildHeaders, fetchImpl = fetch, clinicTimezone } = params;
		if (!force && (scopeKey === inFlightScopeKey || scopeKey === loadedScopeKey || scopeKey === failedScopeKey)) {
			return { status: "skipped" };
		}

		abortPending();
		const controller = new AbortController();
		activeController = controller;
		inFlightScopeKey = scopeKey;

		try {
			const headers = buildHeaders();
			const res = await fetchImpl("/api/recalls/candidates?minMonths=1&limit=200", {
				headers: { ...headers, Accept: "application/json" },
				signal: controller.signal,
			});
			if (controller.signal.aborted) {
				return { status: "aborted" };
			}
			if (!res.ok) {
				failedScopeKey = scopeKey;
				loadedScopeKey = null;
				return {
					status: "error",
					errorMessage: humanizeRecallLoadError(res.status),
				};
			}
			const raw: unknown = await res.json();
			if (controller.signal.aborted) {
				return { status: "aborted" };
			}
			const unwrapped = unwrapApiEnvelope(raw);
			const rawList = isPlainRecord(unwrapped) && Array.isArray(unwrapped.candidates)
				? unwrapped.candidates
				: [];
			const candidates = rawList
				.map((item) => mapRawRecallCandidate(item, clinicTimezone))
				.filter((item): item is PatientRecallRecord => item !== null);
			loadedScopeKey = scopeKey;
			failedScopeKey = null;
			return { status: "loaded", candidates };
		} catch (err) {
			if (isAbortError(err, controller.signal)) {
				return { status: "aborted" };
			}
			failedScopeKey = scopeKey;
			loadedScopeKey = null;
			return {
				status: "error",
				errorMessage: "Не удалось связаться с сервером. Карты пациентов в порядке — проверьте сеть и нажмите «Повторить».",
			};
		} finally {
			if (activeController === controller) {
				activeController = null;
				inFlightScopeKey = null;
			}
		}
	};

	return { load, abortPending };
}

export function useRecallHubState(
	isOpen: boolean,
	initialCandidates?: readonly PatientRecallRecord[] | undefined,
	/** @deprecated pass nothing — headers are resolved internally via auth context */
	_legacyHeaders?: Record<string, string> | undefined,
) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const initialCandidatesRef = useRef(initialCandidates);
	initialCandidatesRef.current = initialCandidates;
	const hasInitialCandidates = Boolean(initialCandidates && initialCandidates.length > 0);
	const initialCandidatesKey = useMemo(
		() => (initialCandidates && initialCandidates.length > 0 ? initialCandidates.map((c) => c.id).join(",") : ""),
		[initialCandidates],
	);
	const loaderRef = useRef<RecallCandidatesLoader | null>(null);
	if (!loaderRef.current) {
		loaderRef.current = createRecallCandidatesLoader();
	}
	const orgScope = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const clinicTimezone = appLogic?.dashboard?.clinicSettings?.profile?.timezone ?? null;
	const clinicTimezoneRef = useRef<string | null>(clinicTimezone);
	clinicTimezoneRef.current = clinicTimezone;
	const headersBuilder = () => {
		const currentAuth = authRef.current;
		if (!currentAuth || typeof currentAuth.denteClinicalReadHeaders !== "function") {
			return {};
		}
		return currentAuth.denteClinicalReadHeaders();
	};
	const authHeaderPreview = (() => {
		const h = headersBuilder();
		return `${h.Authorization ?? ""}|${h["x-clinic-id"] ?? ""}`;
	})();
	const scopeKey = `${orgScope}|${authHeaderPreview}`;
	const [candidates, setCandidates] = useState<readonly PatientRecallRecord[]>(initialCandidates ?? []);
	const [isLoading, setIsLoading] = useState(false);
	const [fetchError, setFetchError] = useState<string | null>(null);
	const [statusNotice, setStatusNotice] = useState<string | null>(null);
	const [activeTab, setActiveTab] = useState<RecallHubActiveTab>("registry");
	const [selectedCycle, setSelectedCycle] = useState<RecallCycleType | "all">("all");
	const [selectedDoctorId, setSelectedDoctorId] = useState<string | "all">("all");
	const [selectedPeriod, setSelectedPeriod] = useState<RecallPeriodFilter>("all");
	const [selectedWorkflowStatus, setSelectedWorkflowStatus] = useState<RecallContactStatus | "all">("all");
	const [selectedTaskCallType, setSelectedTaskCallType] = useState<ClinicalTaskCallType | "all">("all");
	const [activeTaskCallScriptType, setActiveTaskCallScriptType] = useState<ClinicalTaskCallType | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [activeScriptCandidate, setActiveScriptCandidate] = useState<PatientRecallRecord | null>(null);
	const [activePreviewCandidate, setActivePreviewCandidate] = useState<PatientRecallRecord | null>(null);
	const [bookingSlot, setBookingSlot] = useState<QuickBookingSlotInfo | null>(null);

	const loadCandidates = useCallback(async (force = false) => {
		if (hasInitialCandidates) {
			setCandidates(initialCandidatesRef.current ?? []);
			return;
		}
		const loader = loaderRef.current;
		if (!loader) return;
		setIsLoading(true);
		setFetchError(null);
		const result = await loader.load({
			scopeKey,
			force,
			clinicTimezone: clinicTimezoneRef.current,
			buildHeaders: () => {
				const currentAuth = authRef.current;
				if (!currentAuth || typeof currentAuth.denteClinicalReadHeaders !== "function") {
					return {};
				}
				return currentAuth.denteClinicalReadHeaders();
			},
		});
		if (result.status === "aborted" || result.status === "skipped") {
			setIsLoading(false);
			return;
		}
		if (result.status === "loaded") {
			setCandidates(result.candidates);
			setFetchError(null);
		} else {
			setCandidates([]);
			setFetchError(result.errorMessage);
		}
		setIsLoading(false);
	}, [hasInitialCandidates, scopeKey]);

	useEffect(() => {
		if (!isOpen) {
			loaderRef.current?.abortPending();
			return;
		}
		if (hasInitialCandidates) {
			setCandidates(initialCandidatesRef.current ?? []);
			return;
		}
		void loadCandidates(false);
		return () => {
			loaderRef.current?.abortPending();
		};
	}, [isOpen, hasInitialCandidates, initialCandidatesKey, loadCandidates]);

	const uniqueDoctors = useMemo(() => extractUniqueDoctors(candidates), [candidates]);
	const statusCounts = useMemo(() => calculateRecallStatusCounts(candidates), [candidates]);

	const filteredCandidates = useMemo(() => {
		return filterAndSortRecallCandidates(candidates, {
			cycleType: selectedCycle,
			doctorId: selectedDoctorId,
			period: selectedPeriod,
			status: selectedWorkflowStatus === "all" ? undefined : selectedWorkflowStatus,
			searchQuery,
			sortBy: "daysOverdue",
			sortDirection: "desc",
			clinicTimezone,
		});
	}, [candidates, selectedCycle, selectedDoctorId, selectedPeriod, selectedWorkflowStatus, searchQuery, clinicTimezone]);

	return {
		candidates,
		setCandidates,
		isLoading,
		fetchError,
		statusNotice,
		setStatusNotice,
		activeTab,
		setActiveTab,
		selectedCycle,
		setSelectedCycle,
		selectedDoctorId,
		setSelectedDoctorId,
		selectedPeriod,
		setSelectedPeriod,
		selectedWorkflowStatus,
		setSelectedWorkflowStatus,
		selectedTaskCallType,
		setSelectedTaskCallType,
		activeTaskCallScriptType,
		setActiveTaskCallScriptType,
		statusCounts,
		searchQuery,
		setSearchQuery,
		activeScriptCandidate,
		setActiveScriptCandidate,
		activePreviewCandidate,
		setActivePreviewCandidate,
		bookingSlot,
		setBookingSlot,
		uniqueDoctors,
		clinicTimezone,
		filteredCandidates,
		loadCandidates,
	};
}
