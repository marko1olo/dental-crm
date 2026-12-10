/**
 * @file apps/web/src/components/photography/PhotoTriageBadge.tsx
 * @description Calm non-blocking quality badge for clinical dental photography (`photo_triage_vision`, W05).
 * Mandate 8e: NEVER blocks the primary Save button; Mandate 8zg: pure clinical language without dev jargon.
 */

import { AlertTriangle, CheckCircle2, Sun } from "lucide-react";
import React from "react";
import type { PhotoTriageResult } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";

export interface PhotoTriageBadgeProps {
	readonly triage: PhotoTriageResult | null | undefined;
	readonly compact?: boolean | undefined;
	readonly onConfirmSuggestedSlot?: ((slotId: string) => void) | undefined;
}

export type PhotoTriageVisualState = "clear" | "blurry" | "glare" | "silent";

const BLUR_WARNING_THRESHOLD = 0.65;

export function resolvePhotoTriageVisualState(
	triage: PhotoTriageResult | null | undefined,
): PhotoTriageVisualState {
	if (!triage) return "silent";

	const combinedNotes = [
		triage.suggestedCaption ?? "",
		...(triage.warnings ?? []),
	]
		.join(" ")
		.toLowerCase();

	if (
		combinedNotes.includes("блик") ||
		combinedNotes.includes("засвет") ||
		combinedNotes.includes("пересвеч") ||
		combinedNotes.includes("glare") ||
		combinedNotes.includes("overexposed")
	) {
		return "glare";
	}

	if (
		triage.decision === "rejected_quality" ||
		triage.category === "blur_reject" ||
		(typeof triage.blurScore === "number" && triage.blurScore >= BLUR_WARNING_THRESHOLD)
	) {
		return "blurry";
	}

	if (
		triage.decision === "auto_assigned" ||
		triage.decision === "needs_confirmation"
	) {
		return "clear";
	}

	return "silent";
}

export const PhotoTriageBadge: React.FC<PhotoTriageBadgeProps> = ({
	triage,
	compact = false,
	onConfirmSuggestedSlot,
}) => {
	const visualState = resolvePhotoTriageVisualState(triage);
	if (visualState === "silent" || !triage) {
		return null;
	}

	if (visualState === "glare") {
		return (
			<div
				className="photo-triage-badge photo-triage-badge--warning"
				data-testid="photo-triage-badge"
				data-triage-state="glare"
				role="status"
				title="Замечен сильный блик. Вы всё равно можете сохранить снимок в карту или при желании переснять."
			>
				<Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				<span>Сильный блик</span>
			</div>
		);
	}

	if (visualState === "blurry") {
		return (
			<div
				className="photo-triage-badge photo-triage-badge--warning"
				data-testid="photo-triage-badge"
				data-triage-state="blurry"
				role="status"
				title="Немного снижена резкость. Сохранение в карту доступно без ограничений."
			>
				<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				<span>Немного размыто — при желании переснимите</span>
			</div>
		);
	}

	const suggestedSlotId = triage.protocolSlotId;
	return (
		<div
			className="photo-triage-badge photo-triage-badge--clear"
			data-testid="photo-triage-badge"
			data-triage-state="clear"
			role="status"
		>
			<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
			<span>Снимок чёткий</span>
			{!compact &&
			triage.decision === "needs_confirmation" &&
			suggestedSlotId &&
			onConfirmSuggestedSlot ? (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onConfirmSuggestedSlot(suggestedSlotId)}
					data-testid="photo-triage-confirm-slot-btn"
				>
					Подтвердить ракурс
				</DenteButton>
			) : null}
		</div>
	);
};

export default PhotoTriageBadge;
