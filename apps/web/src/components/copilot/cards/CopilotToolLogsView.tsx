/**
 * @file CopilotToolLogsView.tsx
 * @description Dedicated tool execution logs view displaying Fastify API and Workstation
 * tool calls, arguments, execution duration, and diff previews (Mandate 8b <= 200 lines).
 */

import React, { useState } from "react";
import {
	Activity, Check, Clock, Code, FileText, HardDrive,
	Receipt, Terminal, Wrench, XCircle
} from "lucide-react";
import { useCopilotStore, type ToolExecutionLog } from "../../../store/copilotStore";
import { DenteButton } from "../../ui/index.js";

export interface CopilotToolLogsViewProps {
	logs?: ToolExecutionLog[];
	onViewDiff?: (log: ToolExecutionLog) => void;
}

export const CopilotToolLogsView: React.FC<CopilotToolLogsViewProps> = ({
	logs: propLogs,
	onViewDiff,
}) => {
	const storeLogs = useCopilotStore((s) => s.toolExecutionLogs);
	const logs = propLogs ?? storeLogs;
	const [selectedCategory, setSelectedCategory] = useState<"all" | "clinical" | "workstation" | "financial">("all");
	const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

	const filteredLogs = logs.filter((log) => {
		if (selectedCategory === "all") return true;
		return log.category === selectedCategory;
	});

	const getCategoryIcon = (category: ToolExecutionLog["category"]) => {
		switch (category) {
			case "clinical":
				return <Wrench size={13} className="text-[var(--teal,#0d9488)]" />;
			case "workstation":
				return <HardDrive size={13} className="text-[var(--teal,#0d9488)]" />;
			case "financial":
				return <Receipt size={13} className="text-[var(--ink)]" />;
			default:
				return <Activity size={13} className="text-[var(--muted)]" />;
		}
	};

	const getStatusBadge = (status: ToolExecutionLog["status"]) => {
		switch (status) {
			case "success":
				return (
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] border border-[var(--teal,#0d9488)]/30">
						<Check size={9} className="stroke-[3]" />
						<span>Успех</span>
					</span>
				);
			case "running":
				return (
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] border border-[var(--teal,#0d9488)]/30 animate-pulse">
						<span>Выполняется</span>
					</span>
				);
			case "pending":
				return (
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--paper-soft,#f4f7f6)] text-[var(--ink)] border border-[var(--line)]">
						<Clock size={9} />
						<span>Ожидание</span>
					</span>
				);
			case "rejected":
			default:
				return (
					<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--danger-soft,rgba(239,68,68,0.1))] text-[var(--danger,#ef4444)] border border-[var(--danger,#ef4444)]/30">
						<XCircle size={9} />
						<span>Отклонено</span>
					</span>
				);
		}
	};

	return (
		<div className="copilot-tool-logs-view space-y-3 text-xs" data-testid="copilot-tool-logs-view">
			{/* Фильтр по категориям инструментов */}
			<div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft,#f4f7f6)] border border-[var(--line)] overflow-x-auto no-scrollbar">
				{[
					{ id: "all", label: "Все вызовы" },
					{ id: "clinical", label: "Клинические" },
					{ id: "workstation", label: "ПК и файлы" },
					{ id: "financial", label: "Касса и сметы" },
				].map((tab) => (
					<DenteButton
						key={tab.id}
						type="button"
						variant={selectedCategory === tab.id ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setSelectedCategory(tab.id as typeof selectedCategory)}
						className={selectedCategory === tab.id ? "text-[var(--primary)] font-bold" : "text-[var(--muted)]"}
						data-testid={`tool-logs-category-${tab.id}`}
					>
						{tab.label}
					</DenteButton>
				))}
			</div>

			{/* Список логов */}
			<div className="space-y-2">
				{filteredLogs.length === 0 ? (
					<div className="p-6 text-center text-[var(--muted)] border border-dashed border-[var(--line)] rounded-xl">
						<Terminal size={20} className="mx-auto mb-1.5 opacity-40" />
						<p className="m-0 text-xs">Вызовов инструментов в текущей сессии пока не зафиксировано</p>
					</div>
				) : (
					filteredLogs.map((log) => {
						const isExpanded = expandedLogId === log.id;
						return (
							<div
								key={log.id}
								className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft,#f8fafc)] space-y-1.5 text-xs transition-colors hover:border-[var(--primary)]/40"
								data-testid={`tool-log-item-${log.id}`}
							>
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-1.5 min-w-0 font-bold text-[var(--ink)]">
										{getCategoryIcon(log.category)}
										<span className="font-mono text-xs truncate">{log.toolName}</span>
									</div>
									<div className="flex items-center gap-1.5 shrink-0">
										{log.durationMs !== undefined && (
											<span className="text-xs font-mono text-[var(--muted)]">
												{log.durationMs} мс
											</span>
										)}
										{getStatusBadge(log.status)}
									</div>
								</div>

								<p className="text-xs text-[var(--ink)] m-0 leading-normal">
									{log.resultSummary}
								</p>

								<div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1 border-t border-[var(--line)]/50">
									<span className="font-mono">{log.timestamp}</span>
									<div className="flex items-center gap-2">
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
											className="h-auto min-h-0 px-1 text-[var(--primary)] font-semibold hover:underline"
											leftIcon={<Code size={10} />}
										>
											{isExpanded ? "Скрыть аргументы" : "Аргументы"}
										</DenteButton>
										{onViewDiff && (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => onViewDiff(log)}
												className="h-auto min-h-0 px-1 text-[var(--primary)] font-semibold hover:underline"
												leftIcon={<FileText size={10} />}
											>
												Дифф
											</DenteButton>
										)}
									</div>
								</div>

								{/* Развернутые аргументы JSON */}
								{isExpanded && (
									<pre className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[10px] font-mono overflow-x-auto text-[var(--ink)] m-0">
										{JSON.stringify(log.args, null, 2)}
									</pre>
								)}
							</div>
						);
					})
				)}
			</div>
		</div>
	);
};

export default CopilotToolLogsView;
