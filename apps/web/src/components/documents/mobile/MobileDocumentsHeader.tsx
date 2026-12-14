import React from "react";
import type { Patient } from "@dental/shared";

interface MobileDocumentsHeaderProps {
	totalCount: number;
	activePatient?: Patient | null | undefined;
	onDirectPrintPrimaryIntake?: (() => void) | undefined;
	triggerTactile: () => void;
}

export function MobileDocumentsHeader({
	totalCount,
	activePatient,
}: MobileDocumentsHeaderProps) {
	return (
		<div className="px-4 pt-0.5 flex items-center justify-between gap-2">
			<h2 className="text-[18px] font-bold text-[var(--ink)] tracking-tight flex items-center gap-1.5 m-0 shrink-0">
				<span>Документы</span>
				<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line-subtle)] tabular-nums">
					{totalCount}
				</span>
			</h2>
			<div
				className="text-xs text-[var(--ink-muted)] truncate min-w-0 text-right"
				title={activePatient ? activePatient.fullName : "Все пациенты клиники"}
			>
				{activePatient ? activePatient.fullName : "Все пациенты клиники"}
			</div>
		</div>
	);
}
