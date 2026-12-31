/**
 * DENTE CRM — Consultation Participants Bar Component (Layer 4)
 * Directed Acyclic Graph (DAG): Layer 4 (Presentation Subcomponent)
 * Displays active consilium physicians (surgeon, prosthodontist, radiologist),
 * real-time cursor sync status, and active teleconsultation session indicators.
 */

import React from "react";
import { Users, Wifi, Radio } from "lucide-react";
import type { ConsultationParticipant } from "./types.js";
import { DenteButton } from "../../ui";

export interface ConsultationParticipantsBarProps {
	readonly participants: readonly ConsultationParticipant[];
	readonly isSyncNav: boolean;
	readonly onToggleNotesPanel: () => void;
	readonly notesCount: number;
}

export const ConsultationParticipantsBar: React.FC<ConsultationParticipantsBarProps> = ({
	participants,
	isSyncNav,
	onToggleNotesPanel,
	notesCount,
}) => {
	return (
		<div
			data-testid="consultation-participants-bar"
			className="min-h-[32px] max-md:min-h-[44px] px-3 py-1 border-b border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2 text-xs select-none"
		>
			{/* Left: Consilium participants chips */}
			<div className="flex items-center gap-2 overflow-x-auto scrollbar-none min-w-0">
				<div className="flex items-center gap-1.5 text-[var(--ink-muted)] font-medium text-[11px] pr-1.5 border-r border-[var(--line)] shrink-0">
					<Users className="w-3.5 h-3.5 text-current shrink-0" />
					<span>Консилиум ({participants.length}):</span>
				</div>

				{participants.map((p) => {
					const isOnline = p.status === "online";
					return (
						<div
							key={p.id}
							className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink-2)] shrink-0"
							title={`${p.name} — ${p.roleLabel} (${isOnline ? "В сети" : "Синхронизация"})`}
						>
							<span
								className="w-1.5 h-1.5 rounded-full shrink-0"
								style={{ backgroundColor: p.color }}
							/>
							<span className="font-medium text-[var(--ink)]">{p.name}</span>
							<span className="text-[10px] text-[var(--ink-muted)] font-normal">({p.roleLabel})</span>
							{p.status === "syncing" && (
								<Radio className="w-2.5 h-2.5 text-[var(--warn-fg)] animate-pulse ml-0.5 shrink-0" />
							)}
						</div>
					);
				})}
			</div>

			{/* Right: Sync indicator and quick notes open button */}
			<div className="flex items-center gap-2.5 flex-shrink-0">
				<div
					className={`inline-flex items-center gap-1 text-[11px] font-mono ${
						isSyncNav ? "text-[var(--ok-fg)]" : "text-[var(--ink-muted)]"
					}`}
					title={isSyncNav ? "Камеры и зум синхронизированы" : "Независимая навигация"}
				>
					<Wifi className="w-3 h-3 text-current shrink-0" />
					<span>{isSyncNav ? "Синхронно" : "Независимо"}</span>
				</div>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onToggleNotesPanel}
					className="h-6 min-h-0 max-md:h-11 max-md:min-h-[44px] px-2 py-0.5 rounded text-[11px] font-medium gap-1"
					title="Открыть протокол и заметки консилиума"
				>
					<span>Заметки</span>
					{notesCount > 0 && (
						<span className="px-1 rounded-full text-[9px] bg-[var(--primary)] text-[var(--primary-fg)] font-mono">
							{notesCount}
						</span>
					)}
				</DenteButton>
			</div>
		</div>
	);
};
