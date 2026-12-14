/**
 * apps/web/src/components/odontogram/SmartOpgDraftModal.tsx
 *
 * Черновик зубной формулы по панорамному снимку (ОПТГ).
 * - UI Kit 2.0: ResponsiveModalSurface (Depth = 1, 1 [X], «Отмена» слева от Primary CTA, >=44px на мобильных).
 * - Автономия врача (8e): Primary CTA не блокируется, подтверждённые диагнозы в карте не перезаписываются автоматически (hasConflict -> checked: false).
 * - Нулевой dev-жаргон (8zg): только клинический язык («Черновик формулы по ОПТГ», «Возможен артефакт»).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isValidOdontogramToothNumber } from "@dental/shared";
import { AlertTriangle, CheckSquare, FileImage, Sparkles, Square, Upload } from "lucide-react";
import {
	analyzeOpgImageDraftApi,
	analyzeOpgStudyDraftApi,
	fetchPatientOpgStudiesApi,
	type OpgStudySummary,
	type OpgToothUpdateDto,
} from "../../services/odontogramApiClient";
import { showToast } from "../GlobalToast";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { TOOTH_STATE_LABELS, type ToothData, type ToothState } from "./ToothChart";
import type { OpgToothSlot } from "./OdontogramViewModals";

export interface SmartOpgCandidate {
	readonly fdi: number;
	readonly proposedState: ToothState;
	readonly currentState: ToothState;
	readonly hasConflict: boolean;
	readonly confidence?: number | undefined;
	readonly reason?: string | undefined;
	readonly artifacts: readonly string[];
	readonly checked: boolean;
}

export interface SmartOpgDraftModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly teethData: readonly ToothData[];
	readonly onApplyOpgOdontogram?: ((teethMap: Record<number, OpgToothSlot>) => void) | undefined;
}

const KNOWN_STATES = new Set<ToothState>([
	"Healthy",
	"Caries",
	"Filled",
	"Root_Canal_Treated",
	"Pulpitis",
	"Periodontitis",
	"Crown",
	"Implant",
	"Missing",
	"Bridge",
	"Bridge_Abutment",
	"Veneer",
	"Inlay",
	"Resection",
	"Root",
	"Retained",
	"Impacted",
	"Planned_Crown",
	"Planned_Implant",
	"Temporary_Crown",
	"Defective_Restoration",
	"Calculus",
	"Gingivitis",
	"Bleeding",
	"Recession",
	"Pocket",
	"Periodontitis_Mild",
	"Periodontitis_Moderate",
	"Periodontitis_Severe",
]);

export function normalizeOpgProposedState(rawState: string): ToothState {
	const cleaned = rawState.trim();
	for (const candidate of KNOWN_STATES) {
		if (candidate.toLowerCase() === cleaned.toLowerCase()) {
			return candidate;
		}
	}
	const lower = cleaned.toLowerCase();
	if (lower.includes("implant") || lower.includes("имплант")) return "Implant";
	if (lower.includes("crown") || lower.includes("коронк")) return "Crown";
	if (lower.includes("root_canal") || lower.includes("endo") || lower.includes("канал") || lower.includes("эндо")) {
		return "Root_Canal_Treated";
	}
	if (lower.includes("periodont") || lower.includes("периодонт") || lower.includes("гранулем") || lower.includes("cyst") || lower.includes("кист")) return "Periodontitis";
	if (lower.includes("pulp") || lower.includes("пульп")) return "Pulpitis";
	if (lower.includes("caries") || lower.includes("кариес")) return "Caries";
	if (lower.includes("fill") || lower.includes("пломб") || lower.includes("реставр")) return "Filled";
	if (lower.includes("missing") || lower.includes("отсут") || lower.includes("удален")) return "Missing";
	if (lower.includes("bridge") || lower.includes("мост")) return "Bridge";
	if (lower.includes("root") || lower.includes("корен")) return "Root";
	if (lower.includes("impact") || lower.includes("ретен")) return "Impacted";
	if (lower.includes("calcul") || lower.includes("камен") || lower.includes("налет")) return "Calculus";
	return "Caries";
}

export function buildSmartOpgCandidates(
	updates: readonly OpgToothUpdateDto[],
	teethData: readonly ToothData[],
): SmartOpgCandidate[] {
	const currentMap = new Map<number, ToothState>();
	for (const t of teethData) {
		currentMap.set(t.toothNumber, t.state);
	}

	const deduped = new Map<number, SmartOpgCandidate>();
	for (const item of updates) {
		const fdi = typeof item.code === "number" ? item.code : Number.parseInt(String(item.code).trim(), 10);
		if (!Number.isFinite(fdi) || !isValidOdontogramToothNumber(fdi)) continue;
		const proposedState = normalizeOpgProposedState(item.clinicalState);
		const currentState: ToothState = currentMap.get(fdi) ?? "Healthy";
		if (currentState === proposedState) continue;
		const hasConflict = currentState !== "Healthy";
		const artifacts = Array.isArray(item.artifactSuspected)
			? item.artifactSuspected.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
			: [];

		deduped.set(fdi, {
			fdi,
			proposedState,
			currentState,
			hasConflict,
			...(typeof item.confidence === "number" ? { confidence: item.confidence } : {}),
			...(typeof item.reason === "string" && item.reason.trim() ? { reason: item.reason.trim() } : {}),
			artifacts,
			// Confirmed diagnoses already in the chart are NEVER auto-checked for overwrite.
			checked: !hasConflict,
		});
	}

	return Array.from(deduped.values()).sort((a, b) => a.fdi - b.fdi);
}

export const SmartOpgDraftModal: React.FC<SmartOpgDraftModalProps> = ({
	isOpen,
	onClose,
	patientId,
	teethData,
	onApplyOpgOdontogram,
}) => {
	const [studies, setStudies] = useState<readonly OpgStudySummary[]>([]);
	const [selectedStudyId, setSelectedStudyId] = useState<string>("");
	const [uploadedPreviewName, setUploadedPreviewName] = useState<string | null>(null);
	const [uploadedBase64, setUploadedBase64] = useState<string | null>(null);
	const [isLoadingStudies, setIsLoadingStudies] = useState<boolean>(false);
	const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [summaryText, setSummaryText] = useState<string>("");
	const [candidates, setCandidates] = useState<readonly SmartOpgCandidate[]>([]);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const resetDraft = useCallback(() => {
		setSelectedStudyId("");
		setUploadedPreviewName(null);
		setUploadedBase64(null);
		setIsAnalyzing(false);
		setErrorText(null);
		setSummaryText("");
		setCandidates([]);
	}, []);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	const loadStudies = useCallback(
		async (signal?: AbortSignal) => {
			if (!patientId) {
				setStudies([]);
				return;
			}
			setIsLoadingStudies(true);
			setErrorText(null);
			try {
				const list = await fetchPatientOpgStudiesApi(patientId, { signal });
				const opgList = list.filter((s) => {
					const mod = `${s.modality ?? ""} ${s.kind ?? ""} ${s.title ?? ""}`.toLowerCase();
					return mod.includes("opg") || mod.includes("оптг") || mod.includes("panor") || list.length <= 8;
				});
				setStudies(opgList);
				const firstStudy = opgList[0];
				if (firstStudy) {
					setSelectedStudyId((prev) => prev || firstStudy.id);
				}
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				const msg = err instanceof Error ? err.message : "Не удалось загрузить снимки пациента";
				setErrorText(msg);
			} finally {
				setIsLoadingStudies(false);
			}
		},
		[patientId],
	);

	useEffect(() => {
		if (!isOpen) {
			resetDraft();
			return;
		}
		const controller = new AbortController();
		void loadStudies(controller.signal);
		return () => controller.abort();
	}, [isOpen, loadStudies, resetDraft]);

	const handleSelectFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		setErrorText(null);
		setUploadedPreviewName(file.name);
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") {
				setUploadedBase64(reader.result);
			}
		};
		reader.onerror = () => {
			setErrorText("Не удалось прочитать файл снимка");
		};
		reader.readAsDataURL(file);
	}, []);

	const handleAnalyze = useCallback(async () => {
		if (!uploadedBase64 && !selectedStudyId) {
			showToast("Выберите снимок пациента или загрузите файл ОПТГ", "info");
			return;
		}
		setIsAnalyzing(true);
		setErrorText(null);
		try {
			if (uploadedBase64) {
				const res = await analyzeOpgImageDraftApi(uploadedBase64);
				const updates: OpgToothUpdateDto[] = Object.entries(res.toothStates).map(([code, state]) => ({
					code,
					clinicalState: state,
				}));
				setSummaryText(res.summary);
				const next = buildSmartOpgCandidates(updates, teethData);
				setCandidates(next);
				if (next.length === 0) {
					showToast("Снимок разобран: расхождений с текущей формулой не обнаружено", "info");
				}
			} else if (selectedStudyId) {
				const res = await analyzeOpgStudyDraftApi(selectedStudyId);
				setSummaryText(res.summary);
				const next = buildSmartOpgCandidates(res.toothUpdates, teethData);
				setCandidates(next);
				if (next.length === 0) {
					showToast("Снимок разобран: расхождений с текущей формулой не обнаружено", "info");
				}
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось разобрать панорамный снимок";
			setErrorText(msg);
		} finally {
			setIsAnalyzing(false);
		}
	}, [uploadedBase64, selectedStudyId, teethData]);

	const handleToggleCandidate = useCallback((fdi: number) => {
		setCandidates((prev) =>
			prev.map((c) => (c.fdi === fdi ? { ...c, checked: !c.checked } : c)),
		);
	}, []);

	const handleSelectNonConflicting = useCallback(() => {
		setCandidates((prev) => prev.map((c) => ({ ...c, checked: !c.hasConflict })));
	}, []);

	const handleClearAll = useCallback(() => {
		setCandidates((prev) => prev.map((c) => ({ ...c, checked: false })));
	}, []);

	const selectedCandidates = useMemo(() => candidates.filter((c) => c.checked), [candidates]);
	const conflictCount = useMemo(() => candidates.filter((c) => c.hasConflict).length, [candidates]);

	const handleApply = useCallback(() => {
		if (selectedCandidates.length === 0) {
			showToast("Отметьте хотя бы один зуб для переноса или запустите разбор снимка", "info");
			return;
		}
		if (!onApplyOpgOdontogram) {
			showToast("Не подключён обработчик сохранения формулы", "error");
			return;
		}
		const teethMap: Record<number, OpgToothSlot> = {};
		for (const item of selectedCandidates) {
			teethMap[item.fdi] = { fdi: item.fdi, status: item.proposedState };
		}
		onApplyOpgOdontogram(teethMap);
		resetDraft();
		onClose();
	}, [selectedCandidates, onApplyOpgOdontogram, resetDraft, onClose]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Черновик формулы по ОПТГ"
			subtitle="Сравнение находок со снимка с текущей картой — подтверждённые диагнозы не затираются"
			size="lg"
			mobilePresentation="fullscreen-sheet"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={handleClose}
						className="shrink-0"
						data-testid="smart-opg-cancel-btn"
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isAnalyzing}
						onClick={handleApply}
						className="flex-1 sm:flex-none whitespace-nowrap"
						data-testid="smart-opg-apply-btn"
					>
						{selectedCandidates.length > 0
							? `Перенести в формулу (${selectedCandidates.length})`
							: "Перенести в карту"}
					</DenteButton>
				</div>
			}
			testId="smart-opg-draft-modal"
		>
			<div className="space-y-5">
				{/* Зона 1: Источник снимка */}
				<section className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
							<FileImage className="w-4 h-4 text-[var(--primary)] shrink-0" />
							<span>Источник панорамного снимка</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => fileInputRef.current?.click()}
							leftIcon={<Upload className="w-4 h-4 shrink-0" />}
							data-testid="smart-opg-upload-btn"
						>
							Загрузить файл ОПТГ
						</DenteButton>
						<input
							ref={fileInputRef}
							type="file"
							accept="image/*"
							onChange={handleSelectFile}
							className="sr-only"
							data-testid="smart-opg-file-input"
						/>
					</div>

					<div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
						<select
							value={selectedStudyId}
							onChange={(e) => {
								setSelectedStudyId(e.target.value);
								setUploadedBase64(null);
								setUploadedPreviewName(null);
							}}
							aria-label="Выбор снимка из карты пациента"
							disabled={isLoadingStudies}
							data-testid="smart-opg-study-select"
							className="flex-1 min-w-0 h-10 max-md:min-h-[44px] px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
						>
							{studies.length === 0 ? (
								<option value="">
									{isLoadingStudies
										? "Загрузка снимков..."
										: patientId
											? "Нет сохранённых ОПТГ"
											: "Загрузите ОПТГ с диска"}
								</option>
							) : (
								studies.map((s) => (
									<option key={s.id} value={s.id}>
										{s.title || `ОПТГ от ${(s.capturedAt ?? s.createdAt ?? "").slice(0, 10) || "даты приёма"}`}
									</option>
								))
							)}
						</select>

						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => void handleAnalyze()}
							loading={isAnalyzing}
							leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" />}
							data-testid="smart-opg-analyze-btn"
						>
							Разобрать снимок
						</DenteButton>
					</div>

					{uploadedPreviewName && (
						<div className="text-xs text-[var(--ink-muted)] flex items-center justify-between gap-2 pt-1">
							<span className="truncate">Выбран файл: <strong className="text-[var(--ink)]">{uploadedPreviewName}</strong></span>
							<button
								type="button"
								onClick={() => {
									setUploadedBase64(null);
									setUploadedPreviewName(null);
								}}
								className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
							>
								Очистить
							</button>
						</div>
					)}
				</section>

				{errorText && (
					<div
						role="alert"
						data-testid="smart-opg-error-banner"
						className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex items-center justify-between gap-3 text-sm text-rose-700 dark:text-rose-300"
					>
						<span>{errorText}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void (patientId && studies.length === 0 ? loadStudies() : handleAnalyze())}
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{/* Зона 2: Сводка и список находок с разрешением конфликтов */}
				<section className="space-y-3" data-testid="smart-opg-findings-section">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
							<span>Находки по снимку ({candidates.length})</span>
							{conflictCount > 0 && (
								<span
									className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
									data-testid="smart-opg-conflict-badge"
								>
									<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
									Совпадения с картой: {conflictCount}
								</span>
							)}
						</div>
						{candidates.length > 0 && (
							<div className="flex items-center gap-2">
								<button
									type="button"
									onClick={handleSelectNonConflicting}
									className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer max-md:min-h-[44px] px-1"
								>
									Без конфликтов
								</button>
								<button
									type="button"
									onClick={handleClearAll}
									className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer max-md:min-h-[44px] px-1"
								>
									Снять все
								</button>
							</div>
						)}
					</div>

					{summaryText && (
						<p className="text-xs leading-relaxed text-[var(--ink-muted)] rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
							{summaryText}
						</p>
					)}

					{candidates.length === 0 ? (
						<div className="rounded-xl border border-dashed border-[var(--line)] px-4 py-8 text-center text-sm text-[var(--ink-muted)]">
							Выберите сохранённый снимок ОПТГ или загрузите изображение с диска, затем нажмите «Разобрать снимок».
						</div>
					) : (
						<div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
							{candidates.map((c) => {
								const curLabel = TOOTH_STATE_LABELS[c.currentState] ?? c.currentState;
								const propLabel = TOOTH_STATE_LABELS[c.proposedState] ?? c.proposedState;
								return (
									<button
										key={c.fdi}
										type="button"
										onClick={() => handleToggleCandidate(c.fdi)}
										data-testid={`smart-opg-candidate-${c.fdi}`}
										aria-pressed={c.checked}
										className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer min-h-[48px] ${
											c.checked
												? "bg-[var(--primary)]/8 border-[var(--primary)]/40"
												: "bg-[var(--paper)] border-[var(--line)] hover:bg-[var(--paper-soft)]"
										}`}
									>
										<span className="mt-0.5 text-[var(--primary)] shrink-0">
											{c.checked ? (
												<CheckSquare className="w-4 h-4" />
											) : (
												<Square className="w-4 h-4 text-[var(--ink-muted)]" />
											)}
										</span>
										<div className="flex-1 min-w-0 space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<span className="font-mono font-bold text-sm text-[var(--ink)]">
													Зуб {c.fdi}
												</span>
												<span className="text-xs text-[var(--ink-muted)]">
													В карте: <strong className="text-[var(--ink)]">{curLabel}</strong> → По снимку:{" "}
													<strong className="text-[var(--primary)]">{propLabel}</strong>
												</span>
												{typeof c.confidence === "number" && (
													<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
														{Math.round(c.confidence * 100)}%
													</span>
												)}
											</div>
											{(c.hasConflict || c.artifacts.length > 0 || c.reason) && (
												<div className="flex flex-wrap items-center gap-1.5 text-xs">
													{c.hasConflict && (
														<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
															Конфликт с картой
														</span>
													)}
													{c.artifacts.map((art) => (
														<span
															key={art}
															className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]"
														>
															Возможен артефакт: {art}
														</span>
													))}
													{c.reason && (
														<span className="text-[var(--ink-muted)]">{c.reason}</span>
													)}
												</div>
											)}
										</div>
									</button>
								);
							})}
						</div>
					)}
				</section>
			</div>
		</ResponsiveModalSurface>
	);
};

SmartOpgDraftModal.displayName = "SmartOpgDraftModal";
