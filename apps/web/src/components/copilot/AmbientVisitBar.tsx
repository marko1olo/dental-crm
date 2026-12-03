/**
 * AmbientVisitBar.tsx — Компактная полоса фоновой голосовой диктовки приёма (>= 44px)
 * с предпросмотром Ghost Staging и мгновенной гидратацией дневника, формулы и сметы.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Mic, MicOff, RotateCcw, Sparkles, X } from "lucide-react";
import type { DentalSpecialty } from "@dental/shared";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { useCopilotStore } from "../../store/copilotStore";
import { useVisitStore, type VisitToothUiState } from "../../store/visitStore";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/index.js";
import {
	applyAmbientProposalToVisit,
	buildAmbientProposalFromTranscript,
	type AmbientClinicalProposal,
} from "./ambientVisitProposal";

export interface AmbientVisitBarProps {
	readonly patientId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly specialty?: string | null | undefined;
	readonly updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
	readonly setToothState?: ((code: string, state: VisitToothUiState) => void) | undefined;
	readonly initialProposal?: AmbientClinicalProposal | null | undefined;
	readonly compactMobile?: boolean | undefined;
	readonly className?: string | undefined;
}

function toDentalSpecialty(raw?: string | null): DentalSpecialty {
	switch (raw) {
		case "therapist":
		case "orthopedist":
		case "surgeon":
		case "orthodontist":
		case "periodontist":
		case "hygienist":
		case "pediatric":
		case "implantologist":
		case "radiologist":
		case "universal":
			return raw;
		case "therapy":
			return "therapist";
		case "orthopedics":
			return "orthopedist";
		case "surgery":
			return "surgeon";
		case "orthodontics":
			return "orthodontist";
		case "perio":
			return "periodontist";
		default:
			return "therapist";
	}
}

export const AmbientVisitBar: React.FC<AmbientVisitBarProps> = ({
	patientId,
	visitId,
	specialty = "therapy",
	updateVisitNoteField,
	setToothState,
	initialProposal = null,
	compactMobile = false,
	className = "",
}) => {
	const [proposal, setProposal] = useState<AmbientClinicalProposal | null>(initialProposal);
	const [lastAppliedSummary, setLastAppliedSummary] = useState<string | null>(null);

	useEffect(() => {
		setProposal(initialProposal ?? null);
		setLastAppliedSummary(null);
	}, [patientId, visitId, initialProposal]);

	const resolvedSpecialty = toDentalSpecialty(specialty);
	const {
		isRecording,
		state: audioState,
		interimText,
		fullTranscript,
		audioLevel,
		speechHealth,
		toggleDictation,
		clearTranscript,
	} = useUnifiedDictation({
		context: "visit",
		patientId,
		visitId,
		specialty: resolvedSpecialty,
		autoFallback: true,
	});
	const isConnecting = audioState === "connecting";

	useEffect(() => {
		const trimmed = fullTranscript.trim();
		if (!trimmed) return;
		const parsed = buildAmbientProposalFromTranscript(trimmed);
		if (parsed) {
			setProposal(parsed);
			setLastAppliedSummary(null);
		}
	}, [fullTranscript]);

	const isFallbackSpeech = speechHealth.checked && !speechHealth.cloudReady;
	const activeEngineLabel = isFallbackSpeech ? "Локальная диктовка" : "Диктовка готова";

	const handleConfirmProposal = useCallback(() => {
		if (!proposal) return;
		const res = applyAmbientProposalToVisit({
			proposal,
			patientId,
			visitId,
			updateVisitNoteField,
			setToothState,
		});
		const parts: string[] = [];
		if (res.teethCount > 0) parts.push(`зубы: ${res.teethCount}`);
		if (res.soapFieldsCount > 0) parts.push(`дневник: ${res.soapFieldsCount}`);
		if (res.servicesCount > 0) parts.push(`услуги: ${res.servicesCount}`);
		const summary = parts.length > 0 ? `Применено (${parts.join(", ")})` : "Протокол внесён в приём";
		setLastAppliedSummary(summary);
		setProposal(null);
		clearTranscript();
		showToast(summary, "success");
	}, [proposal, patientId, visitId, updateVisitNoteField, setToothState, clearTranscript]);

	const handleDismissProposal = useCallback(() => {
		setProposal(null);
		clearTranscript();
	}, [clearTranscript]);

	const handleUndoLast = useCallback(() => {
		const reverted = useVisitStore.getState().undoVisit();
		if (reverted) {
			setLastAppliedSummary(null);
			showToast("Изменения голосовой диктовки отменены", "info");
		}
	}, []);

	const handleOpenAssistant = useCallback(() => {
		useCopilotStore.getState().expandToStudio();
	}, []);

	const removeToothFromProposal = useCallback((toothNumber: number) => {
		setProposal((prev) => {
			if (!prev) return null;
			return {
				...prev,
				teethUpdates: prev.teethUpdates.filter((t) => t.toothNumber !== toothNumber),
			};
		});
	}, []);

	const liveSnippet = interimText.trim() || fullTranscript.trim();

	return (
		<section
			className={[
				"ambient-visit-bar w-full min-h-[44px] flex flex-col gap-1.5",
				compactMobile
					? "rounded-xl border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5"
					: "px-2.5 sm:px-3 py-1 border-t border-[var(--line)]/60 bg-[var(--paper-soft)]/60",
				className,
			].join(" ")}
			data-testid="ambient-visit-bar"
			aria-label="Голосовой ассистент приёма"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 min-h-[36px]">
				<DenteButton
					type="button"
					variant={isRecording ? "destructive" : "secondary"}
					size="sm"
					onClick={() => void toggleDictation()}
					className="shrink-0 whitespace-nowrap"
					data-testid="ambient-voice-toggle-btn"
					leftIcon={isRecording ? <MicOff size={15} /> : <Mic size={15} />}
				>
					{isRecording ? "Стоп записи" : isConnecting ? "Подключение" : "Голос приёма"}
				</DenteButton>

				{( !compactMobile || isRecording || Boolean(lastAppliedSummary) ) && (
				<div className="order-last basis-full sm:order-none sm:basis-auto sm:flex-1 flex items-center gap-2 min-w-0 text-xs">
					{isRecording ? (
						<span
							className="inline-flex items-center gap-1.5 text-[var(--primary)] font-semibold truncate"
							data-testid="ambient-recording-status"
						>
							<span
								className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse shrink-0"
								style={{ transform: `scale(${1 + Math.min(0.45, audioLevel * 0.4)})` }}
							/>
							<span className="truncate">
								{liveSnippet || "Голосовая запись приёма..."}
							</span>
						</span>
					) : lastAppliedSummary ? (
						<div className="flex items-center gap-1.5 min-w-0">
							<span className="text-[var(--primary)] font-medium truncate">
								{lastAppliedSummary}
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleUndoLast}
								className="shrink-0 whitespace-nowrap"
								leftIcon={<RotateCcw size={13} />}
								data-testid="ambient-undo-btn"
							>
								Отменить
							</DenteButton>
						</div>
					) : (
						<span className="text-[var(--ink-muted)] truncate">
							{`${activeEngineLabel} — для формулы, дневника и сметы`}
						</span>
					)}
				</div>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleOpenAssistant}
					className="shrink-0 whitespace-nowrap"
					leftIcon={<Sparkles size={14} />}
					data-testid="ambient-open-assistant-btn"
				>
					{compactMobile ? "Ассистент" : "Ассистент Дента"}
				</DenteButton>
			</div>

			{proposal && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 pt-1.5 pb-0.5 border-t border-[var(--line)]/60 text-xs"
					data-testid="ambient-ghost-staging"
				>
					<div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
						<span className="text-xs font-semibold text-[var(--primary)] whitespace-nowrap">
							Черновик приёма:
						</span>
						{proposal.teethUpdates.map((tooth) => (
							<span
								key={tooth.toothNumber}
								className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary-soft)] text-[var(--ink)] font-medium whitespace-nowrap"
								data-testid={`ambient-chip-tooth-${tooth.toothNumber}`}
							>
								<span>{`Зуб ${tooth.toothNumber}: ${tooth.label}`}</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => removeToothFromProposal(tooth.toothNumber)}
									className="h-5 w-5 min-h-0 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
									aria-label={`Убрать зуб ${tooth.toothNumber}`}
									leftIcon={<X size={12} />}
								/>
							</span>
						))}
						{Object.keys(proposal.soapPatch).length > 0 && (
							<span
								className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap"
								data-testid="ambient-chip-soap"
							>
								{`Дневник (${Object.keys(proposal.soapPatch).length})`}
							</span>
						)}
						{proposal.billingItems.length > 0 && (
							<span
								className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap font-mono tabular-nums"
								data-testid="ambient-chip-billing"
							>
								{`Смета: ${proposal.billingItems.length} усл.`}
							</span>
						)}
					</div>

					<div className="flex items-center gap-1.5 shrink-0">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleDismissProposal}
							className="shrink-0 whitespace-nowrap"
							data-testid="ambient-dismiss-btn"
						>
							Сбросить
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handleConfirmProposal}
							className="shrink-0 whitespace-nowrap"
							leftIcon={<Check size={14} />}
							data-testid="ambient-apply-proposal-btn"
						>
							Применить к приёму
						</DenteButton>
					</div>
				</div>
			)}
		</section>
	);
};

export default AmbientVisitBar;
