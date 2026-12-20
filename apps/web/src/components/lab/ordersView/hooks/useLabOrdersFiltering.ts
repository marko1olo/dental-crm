import { useState, useMemo } from "react";
import type { DentalLabOrderData } from "../../labMath";
import type { DentalLabMetrics, LabOrdersViewMode } from "../types";
import { CANONICAL_STAGE_FILTERS } from "../constants";
import { mapRawApiOrderToWorkflowOrder } from "../../dentalLabApiMapper";
import type { DentalLabWorkflowOrder, LabWorkflowStatus } from "../../dentalLabWorkflowEngine";

export function useLabOrdersFiltering(orders: DentalLabOrderData[]) {
	const [searchQuery, setSearchQuery] = useState("");
	const [statusFilter, setStatusFilter] = useState("all");
	const [doctorFilter, setDoctorFilter] = useState("all");
	const [viewMode, setViewMode] = useState<LabOrdersViewMode>("table");

	const stageCounts = useMemo(() => {
		const counts: Record<string, number> = { all: orders.length };
		for (const f of CANONICAL_STAGE_FILTERS) {
			if (f.id === "all") continue;
			counts[f.id] = orders.filter((o) => {
				const status = o.status || "";
				const stage = o.stage || o.currentStage || "";
				return f.statuses.includes(status) || f.id === stage || f.statuses.includes(stage);
			}).length;
		}
		return counts;
	}, [orders]);

	const filteredOrders = useMemo(() => {
		const matched = CANONICAL_STAGE_FILTERS.find((f) => f.id === statusFilter);
		return orders.filter((o) => {
			if (statusFilter === "overdue") {
				if (!o.dueDate || o.status === "completed" || o.status === "cancelled") {
					return false;
				}
				const due = new Date(o.dueDate).getTime();
				if (Number.isNaN(due) || due >= Date.now()) {
					return false;
				}
			} else if (statusFilter !== "all" && matched) {
				const status = o.status || "";
				const stage = o.stage || o.currentStage || "";
				if (!matched.statuses.includes(status) && matched.id !== stage && !matched.statuses.includes(stage)) return false;
			}
			if (doctorFilter !== "all" && o.doctorId !== doctorFilter && o.doctorName !== doctorFilter) return false;
			if (searchQuery.trim()) {
				const q = searchQuery.toLowerCase();
				const p = (o.patientName || "").toLowerCase();
				const d = (o.doctorName || "").toLowerCase();
				const t = (o.toothFdi || "").toLowerCase();
				const m = (o.material || "").toLowerCase();
				const n = String(o.orderNumber || o.id || "").toLowerCase();
				if (!p.includes(q) && !d.includes(q) && !t.includes(q) && !m.includes(q) && !n.includes(q)) return false;
			}
			return true;
		});
	}, [orders, statusFilter, doctorFilter, searchQuery]);

	const metrics: DentalLabMetrics = useMemo(() => {
		const total = orders.length;
		const inProgress = orders.filter((o) => o.status === "in_progress" || o.status === "sent").length;
		const tryIn = orders.filter((o) => o.status === "fitting" || o.status === "refitting").length;
		const ready = orders.filter((o) => ["ready", "ready_in_clinic", "shipped", "delivered", "received", "completed"].includes(o.status || "")).length;
		const completed = orders.filter((o) => o.status === "completed").length;
		const overdue = orders.filter((o) => {
			if (!o.dueDate || o.status === "completed" || o.status === "cancelled") return false;
			const due = new Date(o.dueDate).getTime();
			return !Number.isNaN(due) && due < Date.now();
		}).length;
		return { total, inProgress, tryIn, ready, completed, overdue };
	}, [orders]);

	const doctorsList = useMemo(() => {
		const set = new Set<string>();
		for (const o of orders) if (o.doctorName) set.add(o.doctorName);
		return Array.from(set).sort();
	}, [orders]);

	const kanbanOrdersByStage = useMemo((): Record<string, DentalLabWorkflowOrder[]> => {
		const map: Record<string, DentalLabWorkflowOrder[]> = {
			draft: [],
			sent_to_lab: [],
			in_progress: [],
			fitting_scheduled: [],
			ready_in_clinic: [],
			installed_completed: [],
			warranty_rework: [],
		};
		filteredOrders.forEach((raw, idx) => {
			const wf = mapRawApiOrderToWorkflowOrder(raw, idx, raw.patientId, raw.patientName, raw.doctorName ?? undefined);
			const stage: string = wf.currentStage;
			if (["in_progress", "framework_fitting", "cad_modeling", "milling_casting"].includes(stage)) {
				map.in_progress?.push(wf);
			} else if (stage in map && map[stage]) {
				map[stage]?.push(wf);
			} else {
				map.draft?.push(wf);
			}
		});
		return map;
	}, [filteredOrders]);

	return {
		searchQuery, setSearchQuery, statusFilter, setStatusFilter,
		doctorFilter, setDoctorFilter, viewMode, setViewMode,
		stageCounts, filteredOrders, metrics, doctorsList, kanbanOrdersByStage,
	};
}
