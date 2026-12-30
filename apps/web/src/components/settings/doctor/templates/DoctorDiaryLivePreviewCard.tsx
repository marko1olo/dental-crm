import { Sparkles } from "lucide-react";
import React from "react";

interface DoctorDiaryLivePreviewCardProps {
	templateTitle: string;
	templateTags: readonly string[];
	interpolatedComplaints: string;
	interpolatedObjective: string;
	interpolatedTreatment: string;
	sampleToothNote?: string | undefined;
}

export function DoctorDiaryLivePreviewCard({
	templateTitle,
	interpolatedComplaints,
	interpolatedObjective,
	interpolatedTreatment,
	sampleToothNote,
}: DoctorDiaryLivePreviewCardProps) {
	return (
		<div className="space-y-3 p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]">
			<div className="flex items-center justify-between gap-2 flex-wrap border-b border-[var(--line)] pb-2">
				<span className="flex items-center gap-2 min-w-0">
					<Sparkles size={14} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] leading-snug">
						Предпросмотр дневника: {templateTitle}
					</span>
				</span>
				{sampleToothNote && (
					<span className="text-[11px] font-medium text-[var(--muted)]">
						В примере зуб {sampleToothNote}
					</span>
				)}
			</div>

			<div className="space-y-2 text-xs leading-relaxed">
				<div>
					<strong className="text-[var(--ink)] block mb-0.5">Жалобы:</strong>
					<p className="m-0 text-[var(--muted)] p-2 rounded bg-[var(--paper-soft)] border border-[var(--line)] font-sans">
						{interpolatedComplaints}
					</p>
				</div>
				<div>
					<strong className="text-[var(--ink)] block mb-0.5">Объективный статус:</strong>
					<p className="m-0 text-[var(--muted)] p-2 rounded bg-[var(--paper-soft)] border border-[var(--line)] font-sans">
						{interpolatedObjective}
					</p>
				</div>
				<div>
					<strong className="text-[var(--ink)] block mb-0.5">План лечения и протокол манипуляций:</strong>
					<p className="m-0 text-[var(--muted)] p-2 rounded bg-[var(--paper-soft)] border border-[var(--line)] font-sans">
						{interpolatedTreatment}
					</p>
				</div>
			</div>
		</div>
	);
}
