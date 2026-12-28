import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type CmoAuditEvaluatedVisit,
	type CmoAuditVisitItem,
	type EmkDefectTag,
	type EmkQualityStatus,
	calculateCmoAuditSummary,
} from "./cmoAuditEngine.js";
import {
	fetchVisitsQualityControlApi,
	updateVisitQualityControlApi,
} from "../../../services/visitApi.js";

interface RawQualityControlRow {
	id: string;
	organizationId?: string | undefined;
	patientId: string;
	patientFullName?: string | undefined;
	patientName?: string | undefined;
	patientCardCode?: string | undefined;
	patientBirthDate?: string | null | undefined;
	patientPhone?: string | null | undefined;
	doctorUserId?: string | undefined;
	doctorId?: string | undefined;
	doctorFullName?: string | undefined;
	doctorName?: string | undefined;
	doctorSpecialty?: string | undefined;
	chairName?: string | undefined;
	createdAt?: string | undefined;
	status?: string | undefined;
	qualityControlStatus?: string | undefined;
	complaint?: string | null | undefined;
	anamnesis?: string | null | undefined;
	objectiveStatus?: string | null | undefined;
	diagnosis?: string | null | undefined;
	diagnosisIcd10?: string | null | undefined;
	diagnosisTooth?: string | null | undefined;
	treatmentPlan?: string | null | undefined;
	doctorSummary?: string | null | undefined;
	signedAt?: string | null | undefined;
	pepHash?: string | null | undefined;
	cmoReviewedAt?: string | null | undefined;
	cmoReviewedByName?: string | null | undefined;
	cmoRemarks?: string | null | undefined;
	cmoDefectTags?: EmkDefectTag[] | undefined;
	servicesCount?: number | undefined;
	odontogramTeeth?: CmoAuditVisitItem["odontogramTeeth"] | undefined;
	[key: string]: unknown;
}

export function useEmkControlBoard() {
	const [rawVisits, setRawVisits] = useState<CmoAuditVisitItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [submittingId, setSubmittingId] = useState<string | null>(null);
	const [batchSubmitting, setBatchSubmitting] = useState(false);

	// Filters
	const [selectedTab, setSelectedTab] = useState<EmkQualityStatus | "all">(
		"pending",
	);
	const [searchQuery, setSearchQuery] = useState("");
	const [expandedVisitId, setExpandedVisitId] = useState<string | null>(null);

	// Rejection modal target
	const [rejectionTarget, setRejectionTarget] =
		useState<CmoAuditEvaluatedVisit | null>(null);

	const activeLoadAbortRef = useRef<AbortController | null>(null);
	const isMountedRef = useRef(true);

	const loadVisits = useCallback(async () => {
		activeLoadAbortRef.current?.abort();
		const controller = new AbortController();
		activeLoadAbortRef.current = controller;
		try {
			setLoading(true);
			setError(null);
			const rawVisitsRows = await fetchVisitsQualityControlApi({
				signal: controller.signal,
			});
			if (!isMountedRef.current || controller.signal.aborted) return;
			const visitsList = (rawVisitsRows as RawQualityControlRow[]).map(
				(row: RawQualityControlRow): CmoAuditVisitItem => ({
					id: row.id,
					organizationId: row.organizationId || undefined,
					patientId: row.patientId,
					patientFullName:
						row.patientFullName?.trim() || row.patientName?.trim() || "",
					patientCardCode: row.patientCardCode?.trim() || "",
					patientBirthDate: row.patientBirthDate || null,
					patientPhone: row.patientPhone || null,
					doctorUserId: row.doctorUserId || row.doctorId || "",
					doctorFullName:
						row.doctorFullName?.trim() || row.doctorName?.trim() || "",
					doctorSpecialty: row.doctorSpecialty || "Врач-стоматолог",
					chairName: row.chairName || undefined,
					visitDateIso: row.createdAt || new Date().toISOString(),
					status: (row.status === "completed" || row.status === "cancelled" || row.status === "draft" || row.status === "in_progress" || row.status === "signed") ? row.status : "signed",
					qualityControlStatus:
						(row.qualityControlStatus as EmkQualityStatus) || "pending",
					chiefComplaint: row.complaint || null,
					anamnesis: row.anamnesis || null,
					objectiveStatus: row.objectiveStatus || null,
					diagnosis: row.diagnosis || null,
					diagnosisIcd10: row.diagnosisIcd10 || null,
					diagnosisTooth: row.diagnosisTooth || null,
					treatmentPlan: row.treatmentPlan || null,
					doctorSummary: row.doctorSummary || null,
					emrSignedAtIso: row.signedAt || null,
					emrPepProtocolHash: row.pepHash || null,
					cmoReviewedAtIso: row.cmoReviewedAt || null,
					cmoReviewedByName: row.cmoReviewedByName || null,
					cmoRemarks: row.cmoRemarks || null,
					cmoDefectTags: row.cmoDefectTags || [],
					servicesCount: typeof row.servicesCount === "number" ? row.servicesCount : 0,
					odontogramTeeth: row.odontogramTeeth || [],
				}),
			);
			setRawVisits(visitsList);
		} catch (err: unknown) {
			if (
				!isMountedRef.current ||
				controller.signal.aborted ||
				(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
			) {
				return;
			}
			const msg = err instanceof Error ? err.message : "Ошибка загрузки";
			setError(msg);
		} finally {
			if (isMountedRef.current && activeLoadAbortRef.current === controller) {
				activeLoadAbortRef.current = null;
				setLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		isMountedRef.current = true;
		void loadVisits();
		return () => {
			isMountedRef.current = false;
			activeLoadAbortRef.current?.abort();
			activeLoadAbortRef.current = null;
		};
	}, [loadVisits]);

	// Evaluation and Summary calculation
	const { evaluatedVisits, metrics } = useMemo(() => {
		return calculateCmoAuditSummary(rawVisits);
	}, [rawVisits]);

	// Filtered visits
	const filteredVisits = useMemo(() => {
		return evaluatedVisits.filter((v) => {
			if (selectedTab !== "all" && v.qualityControlStatus !== selectedTab) {
				return false;
			}
			if (searchQuery.trim()) {
				const q = searchQuery.toLowerCase();
				const matchesPatient = v.patientFullName.toLowerCase().includes(q);
				const matchesDoctor = v.doctorFullName.toLowerCase().includes(q);
				const matchesDiagnosis = (v.diagnosis || "").toLowerCase().includes(q);
				if (!matchesPatient && !matchesDoctor && !matchesDiagnosis) {
					return false;
				}
			}
			return true;
		});
	}, [evaluatedVisits, selectedTab, searchQuery]);

	// Actions
	const handleApprove = async (visitId: string) => {
		if (submittingId) return;
		try {
			setSubmittingId(visitId);
			await updateVisitQualityControlApi(visitId, {
				status: "approved",
				cmoRemarks: "Утверждено Главным врачом. Стандарты СтАР соблюдены.",
			});
			await loadVisits();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка утверждения";
			setError(msg);
		} finally {
			setSubmittingId(null);
		}
	};

	const handleRejectSubmit = async (
		visitId: string,
		rejectionReason: string,
		defectTags: EmkDefectTag[],
	) => {
		try {
			setSubmittingId(visitId);
			await updateVisitQualityControlApi(visitId, {
				status: "needs_correction",
				cmoRemarks: rejectionReason,
				defectTags,
			});
			await loadVisits();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка возврата карты";
			setError(msg);
		} finally {
			setSubmittingId(null);
		}
	};

	const handleBatchApproveAllEligible = async () => {
		const eligible = evaluatedVisits.filter((v) => v.canBeApprovedInstantly);
		if (eligible.length === 0 || batchSubmitting) return;

		try {
			setBatchSubmitting(true);
			for (const v of eligible) {
				await updateVisitQualityControlApi(v.id, {
					status: "approved",
					cmoRemarks: "Пакетное утверждение Главным врачом (100% готовность).",
				});
			}
			await loadVisits();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка пакетного утверждения";
			setError(msg);
		} finally {
			setBatchSubmitting(false);
		}
	};

	return {
		rawVisits,
		loading,
		error,
		submittingId,
		batchSubmitting,
		selectedTab,
		setSelectedTab,
		searchQuery,
		setSearchQuery,
		expandedVisitId,
		setExpandedVisitId,
		rejectionTarget,
		setRejectionTarget,
		loadVisits,
		evaluatedVisits,
		metrics,
		filteredVisits,
		handleApprove,
		handleRejectSubmit,
		handleBatchApproveAllEligible,
	};
}
