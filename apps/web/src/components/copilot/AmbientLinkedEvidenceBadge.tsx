/**
 * AmbientLinkedEvidenceBadge.tsx — Компактный чип источника в диктовке (Linked Evidence).
 * По клику показывает дословную цитату, роль участника (Врач / Пациент / Ассистент)
 * и таймкод диалога без вложенных модалок и без дев-жаргона (8zg).
 */

import React, { useState } from "react";
import { MessageSquareQuote } from "lucide-react";
import { DenteBadge, DenteButton, ResponsiveModalSurface } from "../ui/index.js";

export interface AmbientEvidenceBadgeEntry {
	readonly id?: string | undefined;
	readonly diaryField: string;
	readonly speakerRole: "doctor" | "patient" | "assistant";
	readonly quoteText: string;
	readonly startMs: number;
	readonly endMs: number;
}

export interface AmbientLinkedEvidenceBadgeProps {
	readonly evidenceItems: readonly AmbientEvidenceBadgeEntry[];
	readonly label?: string | undefined;
	readonly testId?: string | undefined;
}

const SPEAKER_ROLE_RU: Readonly<
	Record<AmbientEvidenceBadgeEntry["speakerRole"], string>
> = {
	doctor: "Врач",
	patient: "Пациент",
	assistant: "Ассистент",
};

const DIARY_FIELD_RU: Readonly<Record<string, string>> = {
	complaint: "Жалобы",
	anamnesis: "Анамнез",
	objectiveStatus: "Объективно",
	diagnosis: "Диагноз",
	treatmentPlan: "План лечения",
	recommendations: "Рекомендации",
	odontogram: "Зубная формула",
	billing: "Смета приёма",
};

function formatTimecodeMs(ms: number): string {
	const totalSec = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(totalSec / 60);
	const seconds = totalSec % 60;
	return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export const AmbientLinkedEvidenceBadge: React.FC<AmbientLinkedEvidenceBadgeProps> = ({
	evidenceItems,
	label = "Источник",
	testId = "ambient-linked-evidence-badge",
}) => {
	const [isOpen, setIsOpen] = useState(false);

	if (evidenceItems.length === 0) return null;

	const firstItem = evidenceItems[0];

	return (
		<span className="inline-flex items-center">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsOpen((prev) => !prev)}
				aria-expanded={isOpen}
				data-testid={testId}
				title={
					firstItem
						? `${SPEAKER_ROLE_RU[firstItem.speakerRole]} (${formatTimecodeMs(firstItem.startMs)}): ${firstItem.quoteText}`
						: label
				}
				leftIcon={<MessageSquareQuote className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
				className="h-6 min-h-0 max-md:min-h-[44px] max-md:px-2.5 px-2 rounded-full border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[11px] font-medium text-[var(--ink-2)] whitespace-nowrap shrink-0"
			>
				<span>{label}</span>
			</DenteButton>

			<ResponsiveModalSurface
				open={isOpen}
				onClose={() => setIsOpen(false)}
				title="Источник в диктовке"
				size="sm"
				mobilePresentation="bottom-sheet"
				testId="ambient-evidence-popover"
			>
				<div className="divide-y divide-[var(--line)] max-h-[60dvh] overflow-y-auto">
					{evidenceItems.map((item, idx) => (
						<div
							key={item.id ?? `${item.diaryField}-${item.startMs}-${idx}`}
							className="py-3 first:pt-0 last:pb-0 space-y-1.5"
						>
							<div className="flex items-center justify-between gap-2">
								<DenteBadge tone={item.speakerRole === "patient" ? "info" : "accent"}>
									{SPEAKER_ROLE_RU[item.speakerRole]}
								</DenteBadge>
								<span className="font-mono text-xs text-[var(--ink-muted)] tabular-nums">
									{`${formatTimecodeMs(item.startMs)} – ${formatTimecodeMs(item.endMs)}`}
								</span>
							</div>
							<p className="m-0 text-sm text-[var(--ink)] leading-relaxed">
								«{item.quoteText}»
							</p>
							<div className="text-xs text-[var(--ink-muted)]">
								Раздел: {DIARY_FIELD_RU[item.diaryField] ?? item.diaryField}
							</div>
						</div>
					))}
				</div>
			</ResponsiveModalSurface>
		</span>
	);
};
