/**
 * @file StatusBlockTelephony.tsx
 * @description Telephony status and call management block (Mandate 8b <= 120 lines).
 */

import React from "react";
import { Headphones, PhoneCall, Volume2, VolumeX } from "lucide-react";
import { navigateClinicHash } from "../../../router/hashRouteBus.js";
import { DenteButton } from "../../ui";
import type { StatusBlockTelephonyProps } from "./headerStatusTypes.js";

const AGENT_STATES = [
	{ id: "online" as const, label: "Онлайн", color: "text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/80 border-emerald-300 dark:border-emerald-800", dot: "bg-emerald-500" },
	{ id: "dnd" as const, label: "Занят", color: "text-rose-700 dark:text-rose-300 bg-rose-100 dark:bg-rose-950/80 border-rose-300 dark:border-rose-800", dot: "bg-rose-500" },
	{ id: "pause" as const, label: "Пауза", color: "text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/80 border-amber-300 dark:border-amber-800", dot: "bg-amber-500" },
];

export function StatusBlockTelephony({ status, onClose }: StatusBlockTelephonyProps) {
	const { agentState, setAgentState, activeLineId, switchLine, isMuted, toggleMute } = status;

	return (
		<div className="dnt-cc-section">
			<div className="dnt-cc-section-header">
				<span className="dnt-cc-section-title">
					<Headphones size={13} className="text-[var(--teal)] shrink-0" />
					<span>Телефония</span>
				</span>
				<span className="text-[10px] font-mono text-[var(--muted,#475569)] shrink-0">
					{`АТС · Л${activeLineId}`}
				</span>
			</div>

			{/* Agent state selector */}
			<div className="grid grid-cols-3 gap-1.5 mb-1.5">
				{AGENT_STATES.map((st) => (
					<DenteButton
						key={st.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setAgentState(st.id)}
						className={`font-bold ${
							agentState === st.id
								? `${st.color} shadow-xs`
								: "bg-[var(--paper-strong,var(--paper,#ffffff))] text-[var(--muted,#475569)]"
						}`}
						leftIcon={<span className={`w-2 h-2 rounded-full ${st.dot}`} />}
					>
						{st.label}
					</DenteButton>
				))}
			</div>

			{/* Telephony Controls */}
			<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line,#e2e8f0)]">
				<div className="flex items-center gap-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => switchLine(activeLineId === 1 ? 2 : 1)}
						className="dnt-cc-btn dnt-cc-btn--secondary font-mono"
						title="Переключить телефонную линию"
					>
						{`Линия: Л${activeLineId}`}
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={toggleMute}
						className="dnt-cc-btn dnt-cc-btn--secondary w-8 px-0 max-md:w-11"
						title={isMuted ? "Включить звонок" : "Выключить звонок"}
						aria-label={isMuted ? "Включить звонок" : "Выключить звонок"}
						leftIcon={isMuted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onClose();
						navigateClinicHash("#telephony");
					}}
					className="dnt-cc-btn dnt-cc-btn--secondary"
					title="Открыть журнал вызовов"
					leftIcon={<PhoneCall className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
				>
					Вызовы
				</DenteButton>
			</div>
		</div>
	);
}
