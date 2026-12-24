import React from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { useVisitStore } from "../../../store/visitStore";
import { completeVisitWorkOrderApi } from "../../../services/visitApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { showToast } from "../../GlobalToast";
import {
	calculateCompletedServicesSummary,
	visitOwnedPlanItems,
	type VisitPlanItemLike,
} from "../completedServicesPlan";
import { realVisitFieldId } from "../visitIdentity";
import { extractParsedCompletedLines } from "./serviceChecklistHelpers";
import { useCompletedServicesAddActions } from "./useCompletedServicesAddActions";
import { useCompletedServicesCatalogSearch } from "./useCompletedServicesCatalogSearch";
import { useCompletedServicesPlanSync } from "./useCompletedServicesPlanSync";
import { useCompletedServicesRemovalAction } from "./useCompletedServicesRemovalAction";
import type { VisitNoteForm } from "../../../AppHelpers";
import type { Dashboard, Patient } from "@dental/shared";
import type { DiagnosisPackageCatalogItem } from "../useDiagnosisPackage";

interface CompletedServicesContextBridge {
	visitNoteForm?: Partial<VisitNoteForm> | undefined;
	updateVisitNoteField?: ((field: string, value: unknown) => void) | undefined;
	dashboard?: Dashboard | null | undefined;
	activeVisitPatient?: Patient | null | undefined;
	selectedTooth?: string | number | null | undefined;
	activeToothNumber?: string | number | null | undefined;
}

export function useCompletedServicesChecklist(overrideCatalog?: readonly DiagnosisPackageCatalogItem[] | undefined) {
	const context = useAppLogicContext() as (Partial<CompletedServicesContextBridge> & Record<string, unknown>) | null;
	const {
		visitNoteForm = {},
		updateVisitNoteField,
		dashboard,
		activeVisitPatient,
		selectedTooth: contextTooth,
		activeToothNumber,
	} = context || {};

	const visitPatientId = realVisitFieldId(dashboard?.activeVisit?.patientId);
	const visitId = realVisitFieldId(dashboard?.activeVisit?.id);
	const visitIsOpen = Boolean(visitPatientId && visitId);
	const visitPatientName =
		typeof activeVisitPatient?.fullName === "string" && activeVisitPatient.fullName.trim()
			? activeVisitPatient.fullName.trim()
			: null;

	const storeActiveTooth = useVisitStore((s) => s.activeToothNumber);
	const initialTooth = contextTooth || storeActiveTooth || activeToothNumber || null;
	const [selectedTooth, setSelectedTooth] = React.useState<string | null>(
		initialTooth ? String(initialTooth) : null,
	);
	const [isToothGridOpen, setIsToothGridOpen] = React.useState<boolean>(false);

	React.useEffect(() => {
		if (storeActiveTooth !== undefined && storeActiveTooth !== null) {
			setSelectedTooth(String(storeActiveTooth));
		}
	}, [storeActiveTooth]);

	const [bundlesExpanded, setBundlesExpanded] = React.useState<boolean>(false);
	const search = useCompletedServicesCatalogSearch(overrideCatalog, dashboard?.serviceCatalog);

	const planItems = React.useMemo(
		() => visitOwnedPlanItems(dashboard?.treatmentPlanItems, visitPatientId),
		[dashboard?.treatmentPlanItems, visitPatientId],
	);

	const planText: string =
		typeof visitNoteForm?.treatmentPlan === "string" ? visitNoteForm.treatmentPlan : "";
	const planLines = React.useMemo(
		() => (planText ?? "").split("\n").map((line) => (line ?? "").trim()),
		[planText],
	);

	const summary = React.useMemo(
		() => calculateCompletedServicesSummary(planText),
		[planText],
	);
	const completedLinesList = React.useMemo(
		() => extractParsedCompletedLines(planLines),
		[planLines],
	);

	const activeVisitRecord =
		dashboard?.activeVisit && typeof dashboard.activeVisit === "object"
			? dashboard.activeVisit
			: null;
	const rawActivePlanId =
		activeVisitRecord && "treatmentPlanId" in activeVisitRecord
			? Reflect.get(activeVisitRecord, "treatmentPlanId")
			: undefined;
	const activeTreatmentPlanId = typeof rawActivePlanId === "string" ? rawActivePlanId : null;

	const planSync = useCompletedServicesPlanSync({
		planText,
		planLines,
		updateVisitNoteField,
		selectedTooth,
		visitId,
		activeTreatmentPlanId,
	});

	const [isCompletingWorkOrder, setIsCompletingWorkOrder] = React.useState(false);

	const handleCompleteWorkOrder = React.useCallback(async () => {
		const isUuidVisit =
			typeof visitId === "string" &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId);
		if (!isUuidVisit || isCompletingWorkOrder) return;
		setIsCompletingWorkOrder(true);
		try {
			await completeVisitWorkOrderApi(visitId, { status: "completed" });
			if (typeof window !== "undefined") {
				emitClinicEvent("emk:updated", {
					visitId,
					...(visitPatientId ? { patientId: visitPatientId } : {}),
				});
			}
			showToast("Наряд приёма закрыт, расходники учтены", "success", 2500);
		} catch (err) {
			clientLogger.warn("Не удалось закрыть наряд приёма", err, {
				module: "useCompletedServicesChecklist",
				visitId,
			});
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Не удалось закрыть наряд приёма. Повторите попытку.",
				"error",
				3500,
			);
		} finally {
			setIsCompletingWorkOrder(false);
		}
	}, [visitId, visitPatientId, isCompletingWorkOrder]);

	const addActions = useCompletedServicesAddActions({
		planText,
		updateVisitNoteField,
		selectedTooth,
		onClearSearch: () => search.setCatalogSearch(""),
	});

	const removalActions = useCompletedServicesRemovalAction({
		planText,
		updateVisitNoteField,
		summary,
		visitPatientId,
		visitId,
	});

	return {
		visitIsOpen,
		visitPatientName,
		selectedTooth,
		setSelectedTooth,
		isToothGridOpen,
		setIsToothGridOpen,
		visitPatientId,
		visitId,
		bundlesExpanded,
		setBundlesExpanded,
		planItems,
		completedLinesList,
		summary,
		isCompletingWorkOrder,
		handleCompleteWorkOrder,
		...search,
		...planSync,
		...addActions,
		...removalActions,
	};
}
