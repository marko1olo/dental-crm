import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { showToast } from "../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../components/ui/CopyableValue";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicMutation,
	useClinicQuery,
} from "../../../lib/query/index";
import type {
	PipelineCard,
	PipelineResponse,
	PipelineStage,
	PipelineStageFilter,
	PipelineViewMode,
} from "./types";

const pipelineStageSchema = z.enum([
	"requires_budget",
	"awaiting_decision",
	"no_appointment",
	"in_progress_abandoned",
	"completed",
]);

const pipelineCardSchema: z.ZodType<PipelineCard> = z.object({
	id: z.string(),
	name: z.string(),
	title: z.string(),
	status: z.string(),
	stage: pipelineStageSchema,
	patientId: z.string(),
	patientName: z.string(),
	patientPhone: z.string().nullable(),
	doctorId: z.string().nullable(),
	doctorName: z.string().nullable(),
	totalPriceRub: z.number(),
	discountRub: z.number(),
	netTotalRub: z.number(),
	totalPriceKopecks: z.number().optional(),
	discountKopecks: z.number().optional(),
	netTotalKopecks: z.number().optional(),
	itemsCount: z.number(),
	createdAt: z.string(),
	updatedAt: z.string(),
	lastActivityAt: z.string(),
	daysSinceLastActivity: z.number(),
	budgetToken: z.string().nullable().optional(),
	budgetStatus: z.string().nullable().optional(),
	hasFutureAppointment: z.boolean(),
	nextAppointmentDate: z.string().nullable().optional(),
	lastAppointmentDate: z.string().nullable().optional(),
	isDropoutRisk: z.boolean().optional(),
});

const pipelineStageTotalsSchema = z.object({
	requires_budget: z.number(),
	awaiting_decision: z.number(),
	no_appointment: z.number(),
	in_progress_abandoned: z.number(),
	completed: z.number(),
	total: z.number(),
});

const pipelineResponseSchema: z.ZodType<PipelineResponse> = z.object({
	pipeline: z.object({
		requires_budget: z.array(pipelineCardSchema),
		awaiting_decision: z.array(pipelineCardSchema),
		no_appointment: z.array(pipelineCardSchema),
		in_progress_abandoned: z.array(pipelineCardSchema),
		completed: z.array(pipelineCardSchema),
	}),
	summary: z.object({
		counts: pipelineStageTotalsSchema,
		totalsRub: pipelineStageTotalsSchema,
		totalsKopecks: pipelineStageTotalsSchema.optional(),
		analytics: z
			.object({
				acceptanceRatePercent: z.number(),
				averagePlanRub: z.number(),
				totalPipelineRub: z.number(),
				totalPlansCount: z.number(),
				dropoutRiskCount: z.number(),
			})
			.optional(),
	}),
});

const pipelineActionResponseSchema = z.record(z.string(), z.unknown());

export interface UseTreatmentPipelineStateReturn {
	data: PipelineResponse | null;
	isLoading: boolean;
	error: string | null;
	selectedStage: PipelineStageFilter;
	setSelectedStage: (stage: PipelineStageFilter) => void;
	viewMode: PipelineViewMode;
	setViewMode: (mode: PipelineViewMode) => void;
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	selectedDoctorId: string;
	setSelectedDoctorId: (doctorId: string) => void;
	activeMobileStage: PipelineStage;
	setActiveMobileStage: (stage: PipelineStage) => void;
	copiedToken: string | null;
	isGeneratingLink: string | null;
	selectedCardForPresenter: PipelineCard | null;
	setSelectedCardForPresenter: (card: PipelineCard | null) => void;
	isRunningDropout: boolean;
	dropoutMessage: string | null;
	setDropoutMessage: (msg: string | null) => void;
	accumulatedDoctors: Array<{ id: string; name: string }>;
	fetchPipeline: () => Promise<void>;
	handleTransitionStage: (card: PipelineCard, targetStage: PipelineStage) => Promise<void>;
	handleRunDropoutPrevention: () => Promise<void>;
	handleCreatePlanRecall: (card: PipelineCard) => Promise<void>;
	handleCopyOrGenerateLink: (card: PipelineCard) => Promise<void>;
}

const COPY_FEEDBACK_RESET_MS = 3000;
const ERROR_BANNER_RESET_MS = 6000;

export function useTreatmentPipelineState(): UseTreatmentPipelineStateReturn {
	const appLogic = useOptionalAppLogicContext();
	const [data, setData] = useState<PipelineResponse | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);

	// Filters and Modes
	const [selectedStage, setSelectedStage] = useState<PipelineStageFilter>("all");
	const [viewMode, setViewMode] = useState<PipelineViewMode>("horizontal");
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [debouncedSearch, setDebouncedSearch] = useState<string>("");
	const [selectedDoctorId, setSelectedDoctorId] = useState<string>("all");
	const [activeMobileStage, setActiveMobileStage] = useState<PipelineStage>("requires_budget");
	const [copiedToken, setCopiedToken] = useState<string | null>(null);
	const copiedTimerRef = useRef<number | null>(null);
	const dropoutTimerRef = useRef<number | null>(null);
	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
			if (dropoutTimerRef.current !== null) {
				window.clearTimeout(dropoutTimerRef.current);
				dropoutTimerRef.current = null;
			}
		};
	}, []);
	const [isGeneratingLink, setIsGeneratingLink] = useState<string | null>(null);
	const [selectedCardForPresenter, setSelectedCardForPresenter] = useState<PipelineCard | null>(null);

	// Anti-dropout state
	const [isRunningDropout, setIsRunningDropout] = useState<boolean>(false);
	const [dropoutMessage, setDropoutMessage] = useState<string | null>(null);

	// Accumulated doctor options so filtering by doctor doesn't collapse the dropdown (Red Team Trap 3)
	const [accumulatedDoctors, setAccumulatedDoctors] = useState<Array<{ id: string; name: string }>>([]);

	// Debounce search query to prevent aggressive API flooding while typing
	useEffect(() => {
		const timer = setTimeout(() => {
			setDebouncedSearch(searchQuery);
		}, 300);
		return () => clearTimeout(timer);
	}, [searchQuery]);

	const activeOrgId = resolveActiveClinicQueryOrgId();
	const pipelineEndpoint = useMemo(() => {
		const params = new URLSearchParams();
		if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
		if (selectedDoctorId !== "all") params.set("doctorId", selectedDoctorId);
		return `/api/v1/treatment-plans/pipeline?${params.toString()}`;
	}, [debouncedSearch, selectedDoctorId]);

	const pipelineQuery = useClinicQuery({
		queryKey: [
			...clinicQueryKeys.treatmentPlans.pipeline(activeOrgId),
			debouncedSearch,
			selectedDoctorId,
		],
		endpoint: pipelineEndpoint,
		responseSchema: pipelineResponseSchema,
		enabled: typeof window !== "undefined",
		staleTime: 20_000,
		errorTitle: "Не удалось загрузить воронку планов лечения",
	});

	useEffect(() => {
		setIsLoading(pipelineQuery.isLoading);
	}, [pipelineQuery.isLoading]);

	useEffect(() => {
		if (pipelineQuery.error) {
			setError(pipelineQuery.error.message || "Ошибка загрузки данных");
			return;
		}
		if (pipelineQuery.data) {
			setError(null);
			setData(pipelineQuery.data);
		}
	}, [pipelineQuery.data, pipelineQuery.error]);

	const refetchPipeline = pipelineQuery.refetch;
	const fetchPipeline = useCallback(async () => {
		await refetchPipeline();
	}, [refetchPipeline]);

	const transitionStageMutation = useClinicMutation<
		{ planId: string; targetStage: PipelineStage },
		z.infer<typeof pipelineActionResponseSchema>
	>({
		endpoint: (input) => `/api/v1/treatment-plans/${input.planId}/transition-stage`,
		method: "POST",
		responseSchema: pipelineActionResponseSchema,
		invalidates: () => [clinicQueryKeys.treatmentPlans.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: (input) => ({ targetStage: input.targetStage }),
	});

	const dropoutPreventionMutation = useClinicMutation<
		{ minDays: number },
		z.infer<typeof pipelineActionResponseSchema>
	>({
		endpoint: "/api/v1/treatment-plans/dropout-prevention/run",
		method: "POST",
		responseSchema: pipelineActionResponseSchema,
		invalidates: () => [clinicQueryKeys.treatmentPlans.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
	});

	const createPlanRecallMutation = useClinicMutation<
		{ planId: string; notes: string },
		z.infer<typeof pipelineActionResponseSchema>
	>({
		endpoint: (input) => `/api/v1/treatment-plans/${input.planId}/create-dropout-recall`,
		method: "POST",
		responseSchema: pipelineActionResponseSchema,
		invalidates: () => [clinicQueryKeys.treatmentPlans.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: (input) => ({ notes: input.notes }),
	});

	const createBudgetLinkMutation = useClinicMutation<
		{ planId: string },
		z.infer<typeof pipelineActionResponseSchema>
	>({
		endpoint: (input) => `/api/treatment-plans/${input.planId}/create-budget-link`,
		method: "POST",
		responseSchema: pipelineActionResponseSchema,
		invalidates: () => [clinicQueryKeys.treatmentPlans.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: () => ({}),
	});

	// Auto-refresh when window regains focus to keep pipeline hydrated with remote signs
	useEffect(() => {
		const handleFocus = () => {
			void fetchPipeline();
		};
		window.addEventListener("focus", handleFocus);
		return () => {
			window.removeEventListener("focus", handleFocus);
		};
	}, [fetchPipeline]);

	// Track stable doctor list without collapsing on filter
	useEffect(() => {
		if (!data) return;
		const docMap = new Map<string, string>();

		const rawStaff = Array.isArray(appLogic?.dashboard?.clinicSettings?.staff)
			? appLogic.dashboard.clinicSettings.staff
			: [];
		for (const s of rawStaff) {
			if (typeof s === "object" && s !== null && "id" in s && typeof s.id === "string") {
				const fullNameVal = Reflect.get(s, "fullName");
				const nameVal = Reflect.get(s, "name");
				const label =
					typeof fullNameVal === "string" && fullNameVal
						? fullNameVal
						: typeof nameVal === "string" && nameVal
							? nameVal
							: "Врач";
				docMap.set(s.id, label);
			}
		}

		for (const stage of Object.keys(data.pipeline) as PipelineStage[]) {
			for (const card of data.pipeline[stage] || []) {
				if (card.doctorId && card.doctorName) {
					docMap.set(card.doctorId, card.doctorName);
				}
			}
		}

		setAccumulatedDoctors((prev) => {
			for (const p of prev) {
				if (!docMap.has(p.id)) docMap.set(p.id, p.name);
			}
			return Array.from(docMap.entries()).map(([id, name]) => ({ id, name }));
		});
	}, [data, appLogic?.dashboard?.clinicSettings?.staff]);

	// Move card to another stage
	const handleTransitionStage = async (card: PipelineCard, targetStage: PipelineStage) => {
		try {
			await transitionStageMutation.mutateAsync({ planId: card.id, targetStage });
			await fetchPipeline();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка перемещения плана";
			setDropoutMessage(msg);
			setTimeout(() => setDropoutMessage(null), 6000);
		}
	};

	// Drop-out prevention batch run
	const handleRunDropoutPrevention = async () => {
		try {
			setIsRunningDropout(true);
			const outcome = await dropoutPreventionMutation.mutateAsync({ minDays: 14 });
			const payload = outcome.status === "synced" ? outcome.data : {};
			const rawCreated = Reflect.get(payload, "tasksCreated");
			const rawAtRisk = Reflect.get(payload, "dropoutRiskCount");
			const created = typeof rawCreated === "number" ? rawCreated : 0;
			const atRisk = typeof rawAtRisk === "number" ? rawAtRisk : 0;
			setDropoutMessage(
				`Контроль отвала завершен: ${atRisk} пациентов в зоне риска (без записи >14д), сформировано ${created} новых задач на звонок куратора.`,
			);
			setTimeout(() => setDropoutMessage(null), 7000);
			await fetchPipeline();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка контроля отвала";
			setDropoutMessage(msg);
			setTimeout(() => setDropoutMessage(null), 6000);
		} finally {
			setIsRunningDropout(false);
		}
	};

	// Single card recall task
	const handleCreatePlanRecall = async (card: PipelineCard) => {
		try {
			await createPlanRecallMutation.mutateAsync({
				planId: card.id,
				notes: "Создано куратором из воронки планов лечения.",
			});
			setDropoutMessage(`Задача на звонок по пациенту ${card.patientName} успешно создана`);
			setTimeout(() => setDropoutMessage(null), 5000);
			await fetchPipeline();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка создания задачи на звонок";
			setDropoutMessage(msg);
			setTimeout(() => setDropoutMessage(null), 6000);
		}
	};

	// Create or copy budget link
	const handleCopyOrGenerateLink = async (card: PipelineCard) => {
		try {
			let token = card.budgetToken;

			if (!token) {
				setIsGeneratingLink(card.id);
				const outcome = await createBudgetLinkMutation.mutateAsync({ planId: card.id });
				const payload = outcome.status === "synced" ? outcome.data : {};
				const rawToken = Reflect.get(payload, "token");
				token = typeof rawToken === "string" ? rawToken : null;
				if (token) {
					setData((prev) => {
						if (!prev) return prev;
						const nextPipeline = { ...prev.pipeline };
						for (const stageKey of Object.keys(nextPipeline) as PipelineStage[]) {
							nextPipeline[stageKey] = nextPipeline[stageKey].map((item) =>
								item.id === card.id ? { ...item, budgetToken: token } : item,
							);
						}
						return { ...prev, pipeline: nextPipeline };
					});
				}
			}

			if (token) {
				const fullUrl = `${window.location.origin}/public/budget/${token}`;
				const ok = await copyToClinicClipboard(fullUrl);
				if (ok) {
					setCopiedToken(card.id);
					if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
					copiedTimerRef.current = window.setTimeout(() => {
						copiedTimerRef.current = null;
						setCopiedToken(null);
					}, COPY_FEEDBACK_RESET_MS);
				} else {
					showToast("Не удалось скопировать ссылку на смету", "warning");
				}
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка создания ссылки на смету";
			setDropoutMessage(msg);
			if (dropoutTimerRef.current !== null) window.clearTimeout(dropoutTimerRef.current);
			dropoutTimerRef.current = window.setTimeout(() => {
				dropoutTimerRef.current = null;
				setDropoutMessage(null);
			}, ERROR_BANNER_RESET_MS);
		} finally {
			setIsGeneratingLink(null);
		}
	};

	return {
		data,
		isLoading,
		error,
		selectedStage,
		setSelectedStage,
		viewMode,
		setViewMode,
		searchQuery,
		setSearchQuery,
		selectedDoctorId,
		setSelectedDoctorId,
		activeMobileStage,
		setActiveMobileStage,
		copiedToken,
		isGeneratingLink,
		selectedCardForPresenter,
		setSelectedCardForPresenter,
		isRunningDropout,
		dropoutMessage,
		setDropoutMessage,
		accumulatedDoctors,
		fetchPipeline,
		handleTransitionStage,
		handleRunDropoutPrevention,
		handleCreatePlanRecall,
		handleCopyOrGenerateLink,
	};
}
