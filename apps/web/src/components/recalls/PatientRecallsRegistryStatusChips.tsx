import type React from "react";
import { Calendar, CheckCircle2, Clock, Send } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import type { RecallContactStatus } from "./patientRecallEngine";

export interface PatientRecallsRegistryStatusChipsProps {
	readonly selectedStatus: RecallContactStatus | "all";
	readonly onStatusChangeFilter?: ((status: RecallContactStatus | "all") => void) | undefined;
	readonly statusCounts?: {
		readonly all: number;
		readonly due_now: number;
		readonly invited: number;
		readonly scheduled: number;
		readonly completed: number;
	} | undefined;
}

export const PatientRecallsRegistryStatusChips: React.FC<PatientRecallsRegistryStatusChipsProps> = ({
	selectedStatus,
	onStatusChangeFilter,
	statusCounts,
}) => {
	return (
		<div
			className="recall-status-chips"
			role="radiogroup"
			aria-label="Фильтр по статусу вызова"
		>
			<DenteButton
				variant="secondary"
				size="sm"
				className={`recall-chip ${selectedStatus === "all" ? "active" : ""}`}
				onClick={() => onStatusChangeFilter?.("all")}
				data-testid="status-filter-all"
			>
				<span>Все</span>{" "}
				{typeof statusCounts?.all === "number" && statusCounts.all > 0 && (
					<span className="recall-chip-badge">{statusCounts.all}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<Clock size={14} />}
				className={`recall-chip ${selectedStatus === "due_now" ? "active" : ""}`}
				onClick={() => onStatusChangeFilter?.("due_now")}
				data-testid="status-filter-due-now"
			>
				<span>Пора пригласить</span>{" "}
				{typeof statusCounts?.due_now === "number" && statusCounts.due_now > 0 && (
					<span className="recall-chip-badge">{statusCounts.due_now}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<Send size={14} />}
				className={`recall-chip ${selectedStatus === "invited" ? "active" : ""}`}
				onClick={() => onStatusChangeFilter?.("invited")}
				data-testid="status-filter-invited"
			>
				<span>Приглашение отправлено</span>{" "}
				{typeof statusCounts?.invited === "number" && statusCounts.invited > 0 && (
					<span className="recall-chip-badge">{statusCounts.invited}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<Calendar size={14} />}
				className={`recall-chip ${selectedStatus === "scheduled" ? "active" : ""}`}
				onClick={() => onStatusChangeFilter?.("scheduled")}
				data-testid="status-filter-scheduled"
			>
				<span>Записан на приём</span>{" "}
				{typeof statusCounts?.scheduled === "number" && statusCounts.scheduled > 0 && (
					<span className="recall-chip-badge">{statusCounts.scheduled}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<CheckCircle2 size={14} />}
				className={`recall-chip ${selectedStatus === "completed" ? "active" : ""}`}
				onClick={() => onStatusChangeFilter?.("completed")}
				data-testid="status-filter-completed"
			>
				<span>Пришёл на осмотр</span>{" "}
				{typeof statusCounts?.completed === "number" && statusCounts.completed > 0 && (
					<span className="recall-chip-badge">{statusCounts.completed}</span>
				)}
			</DenteButton>
		</div>
	);
};
