import { useCallback, useEffect, useState } from "react";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import {
	type ClinicWorkflow,
	parseWorkflowsPayload,
	type WorkflowsLoadState,
} from "../settingsWorkflowsPanel";

export function useClinicWorkflows() {
	const [workflows, setWorkflows] = useState<ClinicWorkflow[]>([]);
	const [loadState, setLoadState] = useState<WorkflowsLoadState>({ phase: "loading" });
	const [togglingId, setTogglingId] = useState<string | null>(null);

	const fetchWorkflows = useCallback(async () => {
		setLoadState({ phase: "loading" });
		try {
			const res = await settingsRequestRawResult("GET", "/api/clinic/workflows");
			const outcome = parseWorkflowsPayload(res.status, res.text);
			if (!outcome.ok) {
				setLoadState({ phase: "failed", status: outcome.status });
				return;
			}
			setWorkflows(outcome.workflows);
			setLoadState({ phase: "ready" });
		} catch (err) {
			clientLogger.warn("[useClinicWorkflows] Failed to load workflows", err);
			setLoadState({ phase: "failed", status: null });
		}
	}, []);

	useEffect(() => { void fetchWorkflows(); }, [fetchWorkflows]);

	const handleToggle = useCallback(async (wf: ClinicWorkflow) => {
		setTogglingId(wf.id);
		try {
			const res = await settingsRequestRawResult(
				"POST",
				`/api/clinic/workflows/${encodeURIComponent(wf.id)}/toggle`,
				{ active: !wf.active },
			);
			if (!res.ok) {
				showToast(actionFailureToast(wf.active ? "Не остановлен" : "Не включён", res.status), "error");
				return;
			}
			setWorkflows((prev) => prev.map((w) => (w.id === wf.id ? { ...w, active: !wf.active } : w)));
		} catch (err) {
			clientLogger.warn("[useClinicWorkflows] Failed to toggle workflow", err);
			showToast(actionFailureToast(wf.active ? "Не остановлен" : "Не включён", null), "error");
		} finally {
			setTogglingId(null);
		}
	}, []);

	const handleDelete = useCallback(async (wf: ClinicWorkflow) => {
		try {
			const res = await settingsRequestRawResult(
				"DELETE",
				`/api/clinic/workflows/${encodeURIComponent(wf.id)}`,
			);
			if (!res.ok) {
				showToast(actionFailureToast("Сценарий не удалён", res.status), "error");
				return;
			}
			setWorkflows((prev) => prev.filter((w) => w.id !== wf.id));
			showToast(`Сценарий «${wf.name}» удалён`, "success");
		} catch (err) {
			clientLogger.warn("[useClinicWorkflows] Failed to delete workflow", err);
			showToast("Сценарий не удалён", "error");
		}
	}, []);

	const handleAddStandard = useCallback(async () => {
		const standard = [
			{ name: "Напоминание о визите за 24 часа", trigger: "appointment_booked", active: true },
			{ name: "Контроль качества после приёма", trigger: "appointment_completed", active: true },
			{ name: "Приглашение на профосмотр через 6 месяцев", trigger: "recall_due", active: true },
		];
		for (const tpl of standard) {
			if (workflows.some((w) => w.name.toLowerCase() === tpl.name.toLowerCase())) continue;
			await settingsRequestRawResult("POST", "/api/clinic/workflows", tpl);
		}
		showToast("Стандартные уведомления подключены", "success");
		await fetchWorkflows();
	}, [fetchWorkflows, workflows]);

	return { workflows, loadState, togglingId, fetchWorkflows, handleToggle, handleDelete, handleAddStandard };
}
