/**
 * AmbientVisitBar.tsx — Компактная полоса фоновой голосовой диктовки приёма (>= 44px)
 * с предпросмотром Ghost Staging, Linked Evidence (цитатами и таймкодами),
 * индикацией локального буфера диктовки и мгновенной гидратацией дневника, формулы и сметы.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, CloudOff, Mic, MicOff, RotateCcw, Sparkles, X } from "lucide-react";
import type { AmbientEvidenceItemDto, DentalSpecialty } from "@dental/shared";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	globalOfflineDictationSpool,
	type SpoolStatusSummary,
} from "../../services/voice/offlineDictationSpool";
import { useAppStore } from "../../store/appStore";
import { useCopilotStore } from "../../store/copilotStore";
import { useVisitStore, type VisitToothUiState } from "../../store/visitStore";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton } from "../ui/index.js";
import {
	AmbientLinkedEvidenceBadge,
	type AmbientEvidenceBadgeEntry,
} from "./AmbientLinkedEvidenceBadge";
import {
	applyAmbientProposalToVisit,
	buildAmbientProposalFromTranscript,
	type AmbientClinicalProposal,
} from "./ambientVisitProposal";
import { toCleanUuid } from "./client/copilotStreamClient";
import {
	fetchVisitAmbientEvidence,
	submitVisitAmbientEvidenceBatch,
} from "./client/v2v5AiBrainApi";

export interface AmbientVisitBarProps {
	readonly patientId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly specialty?: string | null | undefined;
	readonly updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
	readonly setToothState?: ((code: string, state: VisitToothUiState) => void) | undefined;
	readonly initialProposal?: AmbientClinicalProposal | null | undefined;
	readonly initialEvidenceItems?: readonly AmbientEvidenceItemDto[] | undefined;
	readonly compactMobile?: boolean | undefined;
	readonly inlineHeader?: boolean | undefined;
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
	initialEvidenceItems,
	compactMobile = false,
	inlineHeader = false,
	className = "",
}) => {
	const [proposal, setProposal] = useState<AmbientClinicalProposal | null>(initialProposal);
	const [lastAppliedSummary, setLastAppliedSummary] = useState<string | null>(null);
	const [persistedEvidence, setPersistedEvidence] = useState<readonly AmbientEvidenceItemDto[]>(
		initialEvidenceItems ?? [],
	);
	const [spoolStatus, setSpoolStatus] = useState<SpoolStatusSummary>({
		pendingCount: 0,
		drainingCount: 0,
		isOffline:
			typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
				? !navigator.onLine
				: false,
	});

	const rawCleanVisitUuid = toCleanUuid(visitId);
	const dashboardActiveVisit = useAppStore((s) => s.dashboard?.activeVisit ?? null);
	const cleanVisitUuid = useMemo(() => {
		if (dashboardActiveVisit?.id) {
			if (
				dashboardActiveVisit.id === rawCleanVisitUuid ||
				(rawCleanVisitUuid && dashboardActiveVisit.appointmentId === rawCleanVisitUuid) ||
				(!rawCleanVisitUuid && patientId && dashboardActiveVisit.patientId === patientId)
			) {
				return toCleanUuid(dashboardActiveVisit.id);
			}
		}
		return rawCleanVisitUuid;
	}, [dashboardActiveVisit, patientId, rawCleanVisitUuid]);

	useEffect(() => {
		setProposal(initialProposal ?? null);
		setLastAppliedSummary(null);
	}, [patientId, visitId, initialProposal]);

	useEffect(() => {
		if (initialEvidenceItems) {
			setPersistedEvidence(initialEvidenceItems);
			return;
		}
		if (!cleanVisitUuid) {
			setPersistedEvidence([]);
			return;
		}
		let cancelled = false;
		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		void fetchVisitAmbientEvidence(cleanVisitUuid, undefined, controller?.signal)
			.then((items) => {
				if (!cancelled && !controller?.signal.aborted) setPersistedEvidence(items);
			})
			.catch((err: unknown) => {
				if (!controller?.signal.aborted) {
					clientLogger.debug("[AmbientVisitBar] Ambient evidence load skipped:", err);
				}
			});
		return () => {
			cancelled = true;
			controller?.abort();
		};
	}, [cleanVisitUuid, initialEvidenceItems]);

	useEffect(() => {
		let cancelled = false;
		const refreshSpool = () => {
			void globalOfflineDictationSpool
				.getStatusSummary(cleanVisitUuid ?? undefined)
				.then((summary) => {
					if (!cancelled) setSpoolStatus(summary);
				})
				.catch((err: unknown) => {
					clientLogger.debug("[AmbientVisitBar] Spool status check skipped:", err);
				});
		};
		refreshSpool();
		const unsubscribe = globalOfflineDictationSpool.subscribe(refreshSpool);
		if (typeof window !== "undefined") {
			window.addEventListener("online", refreshSpool);
			window.addEventListener("offline", refreshSpool);
		}
		return () => {
			cancelled = true;
			unsubscribe();
			if (typeof window !== "undefined") {
				window.removeEventListener("online", refreshSpool);
				window.removeEventListener("offline", refreshSpool);
			}
		};
	}, [cleanVisitUuid]);

	const resolvedSpecialty = toDentalSpecialty(specialty);
	const {
		isRecording,
		isReconnecting,
		statusLabel: voiceStatusLabel,
		error: voiceError,
		interimText,
		fullTranscript,
		audioLevel,
		speechHealth,
		toggleDictation,
		stopDictation,
		retryDictation,
		clearTranscript,
	} = useUnifiedDictation({
		context: "visit",
		patientId,
		visitId,
		specialty: resolvedSpecialty,
		autoFallback: true,
	});
	const isConnecting = voiceStatusLabel === "Подключаю микрофон…";

	const prevContextKeyRef = React.useRef<string>(`${patientId ?? ""}:${visitId ?? ""}`);
	useEffect(() => {
		const nextKey = `${patientId ?? ""}:${visitId ?? ""}`;
		if (prevContextKeyRef.current === nextKey) return;
		prevContextKeyRef.current = nextKey;
		void stopDictation();
		clearTranscript();
		setProposal(null);
		setLastAppliedSummary(null);
	}, [patientId, visitId, stopDictation, clearTranscript]);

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
	const activeEngineLabel = isFallbackSpeech ? "Резервная диктовка" : voiceStatusLabel;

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
		const summary =
			parts.length > 0 ? `Применено (${parts.join(", ")})` : "Протокол внесён в приём";
		setLastAppliedSummary(summary);
		const evidenceToSave = proposal.evidenceItems;
		setProposal(null);
		clearTranscript();
		showToast(summary, "success");

		if (cleanVisitUuid && evidenceToSave && evidenceToSave.length > 0) {
			void submitVisitAmbientEvidenceBatch({
				visitId: cleanVisitUuid,
				items: [...evidenceToSave],
			})
				.then((saved) => {
					setPersistedEvidence((prev) => [...prev, ...saved]);
				})
				.catch((err: unknown) => {
					clientLogger.warn("[AmbientVisitBar] Failed to persist ambient evidence:", err);
				});
		}
	}, [
		proposal,
		patientId,
		visitId,
		cleanVisitUuid,
		updateVisitNoteField,
		setToothState,
		clearTranscript,
	]);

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

	const draftEvidenceList: readonly AmbientEvidenceBadgeEntry[] = useMemo(() => {
		if (!proposal?.evidenceItems?.length) return [];
		return proposal.evidenceItems.map((item) => ({
			diaryField: item.diaryField,
			speakerRole: item.speakerRole ?? "doctor",
			quoteText: item.quoteText,
			startMs: item.startMs,
			endMs: item.endMs,
		}));
	}, [proposal]);

	const persistedEvidenceEntries: readonly AmbientEvidenceBadgeEntry[] = useMemo(
		() =>
			persistedEvidence.map((item) => ({
				id: item.id,
				diaryField: item.diaryField,
				speakerRole: item.speakerRole,
				quoteText: item.quoteText,
				startMs: item.startMs,
				endMs: item.endMs,
			})),
		[persistedEvidence],
	);

	const diaryEvidence = useMemo(
		() =>
			draftEvidenceList.filter(
				(e) =>
					e.diaryField === "complaint" ||
					e.diaryField === "objectiveStatus" ||
					e.diaryField === "diagnosis" ||
					e.diaryField === "treatmentPlan",
			),
		[draftEvidenceList],
	);
	const billingEvidence = useMemo(
		() => draftEvidenceList.filter((e) => e.diaryField === "billing"),
		[draftEvidenceList],
	);
	const odontogramEvidence = useMemo(
		() => draftEvidenceList.filter((e) => e.diaryField === "odontogram"),
		[draftEvidenceList],
	);

	const liveSnippet = interimText.trim() || fullTranscript.trim();
	const showLocalSpoolIndicator = spoolStatus.isOffline || spoolStatus.pendingCount > 0;
	const localSpoolText =
		spoolStatus.pendingCount > 0
			? `Запись сохраняется локально (${spoolStatus.pendingCount})`
			: "Запись сохраняется локально";

	if (inlineHeader) {
		return (
			<section
				className={[
					"ambient-visit-bar inline-flex flex-col items-end gap-1 max-w-full",
					className,
				].join(" ")}
				data-testid="ambient-visit-bar"
				aria-label="Голосовой ассистент приёма"
			>
				<div className="flex items-center gap-1.5 min-h-[28px] flex-nowrap">
					{isRecording && (
						<span
							className="inline-flex items-center gap-1.5 text-xs text-[var(--primary-text)] font-semibold max-w-[180px] truncate"
							data-testid="ambient-recording-status"
						>
							<span
								className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse shrink-0"
								style={{
									transform: `scale(${1 + Math.min(0.45, audioLevel * 0.4)})`,
								}}
							/>
							<span className="truncate">{liveSnippet || (isReconnecting ? "Переподключаю…" : "Слушаю…")}</span>
						</span>
					)}
					{!isRecording && lastAppliedSummary && (
						<div className="flex items-center gap-1 text-xs min-w-0">
							<span className="text-[var(--primary-text)] font-medium max-w-[160px] truncate">
								{lastAppliedSummary}
							</span>
							{persistedEvidenceEntries.length > 0 && (
								<AmbientLinkedEvidenceBadge
									evidenceItems={persistedEvidenceEntries}
									label="Источник"
									testId="ambient-applied-evidence-badge"
								/>
							)}
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleUndoLast}
								className="h-7 min-h-[28px] max-md:min-h-[44px] px-2 text-xs shrink-0 whitespace-nowrap"
								leftIcon={<RotateCcw size={13} />}
								data-testid="ambient-undo-btn"
							>
								Отменить
							</DenteButton>
						</div>
					)}
					{!isRecording && !lastAppliedSummary && persistedEvidenceEntries.length > 0 && (
						<AmbientLinkedEvidenceBadge
							evidenceItems={persistedEvidenceEntries}
							label={`Источники (${persistedEvidenceEntries.length})`}
							testId="ambient-persisted-evidence-badge"
						/>
					)}
					{showLocalSpoolIndicator && (
						<span data-testid="ambient-offline-spool-badge" className="inline-flex shrink-0">
							<DenteBadge
								tone="warning"
								icon={<CloudOff className="w-3 h-3 shrink-0" />}
							>
								{localSpoolText}
							</DenteBadge>
						</span>
					)}
					<DenteButton
						type="button"
						variant={isRecording ? "destructive" : "secondary"}
						size="sm"
						onClick={() => void toggleDictation()}
						className="h-7 min-h-[28px] max-md:min-h-[44px] px-2.5 text-xs shrink-0 whitespace-nowrap"
						data-testid="ambient-voice-toggle-btn"
						title={`${activeEngineLabel} — для формулы, дневника и сметы`}
						leftIcon={isRecording ? <MicOff size={14} /> : <Mic size={14} />}
					>
						{isRecording ? "Стоп записи" : isReconnecting ? "Переподключаю…" : isConnecting ? "Подключаю…" : "Диктовка"}
					</DenteButton>
				</div>

				{proposal && (
					<div
						className="flex flex-wrap items-center justify-between gap-2 pt-1.5 pb-0.5 px-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs w-full"
						data-testid="ambient-ghost-staging"
					>
						<div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
							<span className="text-xs font-semibold text-[var(--primary-text)] whitespace-nowrap">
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
							{odontogramEvidence.length > 0 && (
								<AmbientLinkedEvidenceBadge
									evidenceItems={odontogramEvidence}
									label="Цитата (зубы)"
									testId="ambient-evidence-odontogram"
								/>
							)}
							{Object.keys(proposal.soapPatch).length > 0 && (
								<span className="inline-flex items-center gap-1">
									<span
										className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap"
										data-testid="ambient-chip-soap"
									>
										{`Дневник (${Object.keys(proposal.soapPatch).length})`}
									</span>
									{diaryEvidence.length > 0 && (
										<AmbientLinkedEvidenceBadge
											evidenceItems={diaryEvidence}
											label="Цитата (дневник)"
											testId="ambient-evidence-diary"
										/>
									)}
								</span>
							)}
							{proposal.billingItems.length > 0 && (
								<span className="inline-flex items-center gap-1">
									<span
										className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap font-mono tabular-nums"
										data-testid="ambient-chip-billing"
									>
										{`Смета: ${proposal.billingItems.length} усл.`}
									</span>
									{billingEvidence.length > 0 && (
										<AmbientLinkedEvidenceBadge
											evidenceItems={billingEvidence}
											label="Цитата (смета)"
											testId="ambient-evidence-billing"
										/>
									)}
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
								variant="secondary"
								size="sm"
								onClick={handleConfirmProposal}
								className="shrink-0 whitespace-nowrap border-[var(--primary)]/40 text-[var(--primary-text)]"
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
	}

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
					{isRecording ? "Стоп записи" : isReconnecting ? "Переподключаю…" : isConnecting ? "Подключаю…" : "Диктовка"}
				</DenteButton>

				{(!compactMobile ||
					isRecording ||
					Boolean(lastAppliedSummary) ||
					persistedEvidenceEntries.length > 0 ||
					showLocalSpoolIndicator) && (
					<div className="order-last basis-full sm:order-none sm:basis-auto sm:flex-1 flex flex-wrap items-center gap-2 min-w-0 text-xs">
						{isRecording ? (
							<span
								className="inline-flex items-center gap-1.5 text-[var(--primary-text)] font-semibold truncate"
								data-testid="ambient-recording-status"
							>
								<span
									className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse shrink-0"
									style={{
										transform: `scale(${1 + Math.min(0.45, audioLevel * 0.4)})`,
									}}
								/>
								<span className="truncate">
									{liveSnippet || (isReconnecting ? "Переподключаю…" : "Слушаю…")}
								</span>
							</span>
						) : lastAppliedSummary ? (
							<div className="flex flex-wrap items-center gap-1.5 min-w-0">
								<span className="text-[var(--primary-text)] font-medium truncate">
									{lastAppliedSummary}
								</span>
								{persistedEvidenceEntries.length > 0 && (
									<AmbientLinkedEvidenceBadge
										evidenceItems={persistedEvidenceEntries}
										label="Источник в диктовке"
										testId="ambient-applied-evidence-badge"
									/>
								)}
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
							<div className="flex flex-wrap items-center gap-2 min-w-0">
								<span className="text-[var(--ink-muted)] truncate">
									{`${activeEngineLabel} — для формулы, дневника и сметы`}
								</span>
								{persistedEvidenceEntries.length > 0 && (
									<AmbientLinkedEvidenceBadge
										evidenceItems={persistedEvidenceEntries}
										label={`Источники (${persistedEvidenceEntries.length})`}
										testId="ambient-persisted-evidence-badge"
									/>
								)}
							</div>
						)}

						{showLocalSpoolIndicator && (
							<span data-testid="ambient-offline-spool-badge" className="inline-flex">
								<DenteBadge
									tone="warning"
									icon={<CloudOff className="w-3 h-3 shrink-0" />}
								>
									{localSpoolText}
								</DenteBadge>
							</span>
						)}
						{voiceError && !isRecording && (
							<span
								className="inline-flex items-center gap-1.5 text-xs text-[var(--danger)]"
								data-testid="ambient-voice-error"
							>
								<span className="truncate">{voiceError}</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => void retryDictation()}
									className="shrink-0 max-md:min-h-[44px]"
									data-testid="ambient-voice-retry-btn"
								>
									Повторить
								</DenteButton>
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
						<span className="text-xs font-semibold text-[var(--primary-text)] whitespace-nowrap">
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
						{odontogramEvidence.length > 0 && (
							<AmbientLinkedEvidenceBadge
								evidenceItems={odontogramEvidence}
								label="Цитата (зубы)"
								testId="ambient-evidence-odontogram"
							/>
						)}
						{Object.keys(proposal.soapPatch).length > 0 && (
							<span className="inline-flex items-center gap-1">
								<span
									className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap"
									data-testid="ambient-chip-soap"
								>
									{`Дневник (${Object.keys(proposal.soapPatch).length})`}
								</span>
								{diaryEvidence.length > 0 && (
									<AmbientLinkedEvidenceBadge
										evidenceItems={diaryEvidence}
										label="Цитата (дневник)"
										testId="ambient-evidence-diary"
									/>
								)}
							</span>
						)}
						{proposal.billingItems.length > 0 && (
							<span className="inline-flex items-center gap-1">
								<span
									className="inline-flex items-center px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] whitespace-nowrap font-mono tabular-nums"
									data-testid="ambient-chip-billing"
								>
									{`Смета: ${proposal.billingItems.length} усл.`}
								</span>
								{billingEvidence.length > 0 && (
									<AmbientLinkedEvidenceBadge
										evidenceItems={billingEvidence}
										label="Цитата (смета)"
										testId="ambient-evidence-billing"
									/>
								)}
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
