import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClinicalTaskCallType, RecallReport } from "@dental/shared";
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
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";

function optionalString(rec: Record<string, unknown>, key: string): string | null | undefined {
	const v = rec[key];
	return typeof v === "string" ? v : v === null ? null : undefined;
}

function optionalNumber(rec: Record<string, unknown>, key: string): number | null | undefined {
	const v = rec[key];
	return typeof v === "number" ? v : v === null ? null : undefined;
}

function mapRawRecallCandidate(rawItem: unknown): PatientRecallRecord | null {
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
	});
}

export function useRecallHubState(
	isOpen: boolean,
	initialCandidates?: readonly PatientRecallRecord[] | undefined,
	/** @deprecated pass nothing — headers are resolved internally via auth context */
	_legacyHeaders?: Record<string, string> | undefined,
) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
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

	const loadCandidates = useCallback(async () => {
		if (initialCandidates && initialCandidates.length > 0) {
			setCandidates(initialCandidates);
			return;
		}
		setIsLoading(true);
		setFetchError(null);
		try {
			const denteClinicalReadHeaders = auth ? auth.denteClinicalReadHeaders() : {};
			const res = await fetch("/api/recalls/candidates?minMonths=1&limit=200", {
				headers: { ...denteClinicalReadHeaders, Accept: "application/json" },
			});
			if (!res.ok) throw new Error(`Сервер ответил ${res.status}`);
			const raw: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(raw);
			const rawList = isPlainRecord(unwrapped) && Array.isArray(unwrapped.candidates)
				? unwrapped.candidates
				: [];
			setCandidates(
				rawList
					.map(mapRawRecallCandidate)
					.filter((item): item is PatientRecallRecord => item !== null),
			);
		} catch (err) {
			setCandidates([]);
			setFetchError(err instanceof Error ? err.message : "Не удалось загрузить пациентов.");
		} finally {
			setIsLoading(false);
		}
	}, [auth, initialCandidates]);

	useEffect(() => {
		if (isOpen) void loadCandidates();
	}, [isOpen, loadCandidates]);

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
		});
	}, [candidates, selectedCycle, selectedDoctorId, selectedPeriod, selectedWorkflowStatus, searchQuery]);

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
		filteredCandidates,
		loadCandidates,
	};
}
