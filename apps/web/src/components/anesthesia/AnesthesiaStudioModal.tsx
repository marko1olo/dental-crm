/**
 * @dental/web/components/anesthesia/AnesthesiaStudioModal.tsx
 * Canonical Chairside Anesthesia Studio Modal SSOT (Mandates 8b 380-480 lines Sweet Spot, 8e, 8y, 8n, 8am, 8ze)
 * 1-click chairside presets, 4 canonical drugs in Russian practice, Apple HIG touch ergonomics & 1 Primary CTA.
 */

import {
	AlertTriangle,
	Check,
	CheckCircle2,
	FileText,
	Minus,
	Plus,
	Share2,
	ShieldAlert,
	Syringe,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { DenteButton, DenteSelect, ResponsiveModalSurface, copyToClinicClipboard } from "../ui";
import {
	CARPULE_PRESETS,
	CLINICAL_FAST_PRESETS,
	DENTAL_ANESTHETICS,
	INJECTION_TECHNIQUES,
	PRIMARY_ANESTHETIC_DRUGS,
	type AnestheticDrugId,
	type ClinicalFastPresetItem,
	type InjectionTechniqueId,
	postEmergencyAntishockWriteoff,
	postQuickCarpuleWriteoff,
} from "./anesthesiaCatalogData";
import {
	calculateAnesthesiaSafety,
	formatAnesthesiaPatientMemo,
	persistAnesthesiaLog,
	resolveClinicalDefaultWeightKg,
	type AnesthesiaCalculationResult,
} from "./anesthesiaEngine";

if (typeof document !== "undefined") import("./anesthesia.css");

export interface AnesthesiaStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly targetToothNumberFdi?: number | string | undefined;
	readonly patientWeightKg?: number | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly hasCardiovascularRisk?: boolean | undefined;
	readonly hasHypertension?: boolean | undefined;
	readonly hasCardiacArrhythmia?: boolean | undefined;
	readonly hasIschemicHeartDisease?: boolean | undefined;
	readonly hasMyocardialInfarctionHistory?: boolean | undefined;
	readonly takesBetaBlockers?: boolean | undefined;
	readonly hasSulfiteAllergy?: boolean | undefined;
	readonly hasBronchialAsthma?: boolean | undefined;
	readonly isPregnantOrLactating?: boolean | undefined;
	readonly hasLidocaineAllergy?: boolean | undefined;
	readonly hasArticaineAllergy?: boolean | undefined;
	readonly onApplyAnesthesia?: ((diaryText: string, result: AnesthesiaCalculationResult) => void) | undefined;
	readonly onDisposalCarpules?: ((carpulesCount: number, drugId?: AnestheticDrugId | undefined) => void) | undefined;
}

export const AnesthesiaStudioModal: React.FC<AnesthesiaStudioModalProps> = ({
	isOpen,
	onClose,
	patientId,
	visitId,
	patientName = "Пациент",
	doctorName = "Лечащий врач",
	targetToothNumberFdi = 16,
	patientWeightKg,
	patientAgeYears = 35,
	hasCardiovascularRisk,
	hasHypertension,
	hasCardiacArrhythmia,
	hasIschemicHeartDisease,
	hasMyocardialInfarctionHistory,
	takesBetaBlockers,
	hasSulfiteAllergy,
	hasBronchialAsthma,
	isPregnantOrLactating,
	hasLidocaineAllergy,
	hasArticaineAllergy,
	onApplyAnesthesia,
	onDisposalCarpules,
}) => {
	const initialCardio = Boolean(
		hasCardiovascularRisk || hasHypertension || hasCardiacArrhythmia ||
		hasIschemicHeartDisease || hasMyocardialInfarctionHistory || takesBetaBlockers || isPregnantOrLactating,
	);
	const hasAllergy = Boolean(hasLidocaineAllergy || hasArticaineAllergy || hasSulfiteAllergy || hasBronchialAsthma);

	const [isCardioRisk, setIsCardioRisk] = useState<boolean>(initialCardio);
	const defaultDrug: AnestheticDrugId = hasAllergy || initialCardio ? "mepivacaine_plain" : "articaine_1_200k";
	const [selectedDrugId, setSelectedDrugId] = useState<AnestheticDrugId | "none">(defaultDrug);
	const [selectedPresetId, setSelectedPresetId] = useState<string | null>(() =>
		hasAllergy || initialCardio ? "cardio_adrenaline_free" : (CLINICAL_FAST_PRESETS[0]?.id ?? null),
	);
	const [techniqueId, setTechniqueId] = useState<InjectionTechniqueId>("infiltration");
	const [carpulesCount, setCarpulesCount] = useState<number>(1.0);
	const [isAspirationNegative, setIsAspirationNegative] = useState<boolean>(true);
	const [toastState, setToastState] = useState<{ msg: string; tone: "info" | "warning" } | null>(null);

	const isPediatric = patientAgeYears < 18 || (typeof patientWeightKg === "number" && patientWeightKg > 0 && patientWeightKg < 40);
	const weight = resolveClinicalDefaultWeightKg(patientWeightKg, patientAgeYears, isPediatric);
	const effDrugId: AnestheticDrugId = selectedDrugId === "none" ? "articaine_1_200k" : selectedDrugId;

	const safety = useMemo(() => calculateAnesthesiaSafety({
		drugId: effDrugId, carpulesCount, patientWeightKg: weight, patientAgeYears,
		hasCardiovascularRisk: isCardioRisk, hasSulfiteAllergy: Boolean(hasSulfiteAllergy),
		hasBronchialAsthma: Boolean(hasBronchialAsthma), isPregnantOrLactating: Boolean(isPregnantOrLactating),
		techniqueId, targetToothNumberFdi, aspirationNegativeConfirmed: isAspirationNegative,
	}), [effDrugId, carpulesCount, weight, patientAgeYears, isCardioRisk, hasSulfiteAllergy, hasBronchialAsthma, isPregnantOrLactating, techniqueId, targetToothNumberFdi, isAspirationNegative]);

	const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
			if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
		};
	}, []);

	if (!isOpen) return null;

	const showToast = (msg: string, tone: "info" | "warning" = "info") => {
		setToastState({ msg, tone });
		if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
		toastTimerRef.current = setTimeout(() => setToastState(null), 2500);
	};

	const applyPreset = (preset: ClinicalFastPresetItem) => {
		setSelectedPresetId(preset.id);
		setSelectedDrugId(preset.drugId);
		setCarpulesCount(preset.count);
		setTechniqueId(preset.defaultTechnique);
		showToast(`Шаблон: ${preset.shortLabelRu}`);
	};

	const handleCommitAnesthesia = () => {
		const techInfo = INJECTION_TECHNIQUES[techniqueId] ?? INJECTION_TECHNIQUES.infiltration;
		const techNameRu = (techInfo?.nameRu ?? "Инфильтрационная").toLowerCase();
		const drugInfo = DENTAL_ANESTHETICS[effDrugId];
		const substanceRu = drugInfo?.activeSubstanceRu ?? "Артикаин 4% с эпинефрином";
		const toothStr = targetToothNumberFdi ? ` в области зуба ${targetToothNumberFdi}` : "";
		const volStr = `${(carpulesCount * 1.7).toFixed(1)} мл`;
		const carpSuffix = carpulesCount === 1 ? "1 карпула" : `${carpulesCount} карп.`;

		const diaryEntry = selectedDrugId === "none"
			? "Анестезия не проводилась. Процедура выполнена без анестезии по согласию пациента."
			: `Проведена ${techNameRu} анестезия${toothStr}: ${substanceRu} — ${volStr} (${carpSuffix}). ${isAspirationNegative ? "Аспирационная проба отрицательная. " : ""}Осложнений нет.`;

		onApplyAnesthesia?.(diaryEntry, safety);

		if (selectedDrugId !== "none" && carpulesCount > 0) {
			onDisposalCarpules?.(carpulesCount, effDrugId);
			postQuickCarpuleWriteoff({ visitId, patientId, count: carpulesCount, drugId: effDrugId });
			persistAnesthesiaLog({
				patientId, visitId, drugId: effDrugId, techniqueId, carpulesCount,
				patientWeightKg: weight, patientAgeYears, isCardioRisk, targetToothNumberFdi, diaryEntry,
			});
		}
		showToast("✓ Анестезия внесена в дневник приёма");
		if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
		closeTimerRef.current = setTimeout(onClose, 800);
	};

	const handleCopyMemo = async () => {
		const drugName = DENTAL_ANESTHETICS[effDrugId]?.tradeNamesRu[0] || "Ультракаин Д-С";
		const memo = formatAnesthesiaPatientMemo({
			clinicName: "Стоматологическая клиника DENTE", clinicPhone: "",
			patientName, doctorName, drugTradeName: drugName, carpulesCount,
			targetArea: targetToothNumberFdi ? `зуб ${targetToothNumberFdi}` : "область вмешательства",
		});
		const ok = await copyToClinicClipboard(memo);
		if (ok) {
			showToast("Памятка скопирована в буфер");
		} else {
			showToast("Не удалось скопировать памятку в буфер", "warning");
		}
	};

	const openEmergency = () => {
		postEmergencyAntishockWriteoff(visitId);
		useUiSurfaceStore.getState().openPrimaryModal("emergency_rescue");
	};

	const headerEmergencyAction = (
		<div className="flex items-center gap-1.5">
			{targetToothNumberFdi ? (
				<span className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-semibold text-[var(--primary)]">
					Зуб {targetToothNumberFdi}
				</span>
			) : null}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleCopyMemo}
				data-testid="btn-copy-patient-memo"
				className="max-md:min-h-[44px] max-md:min-w-[44px]"
				title="Памятка пациенту (скопировать)"
				aria-label="Памятка пациенту"
				leftIcon={<Share2 size={14} className="text-[var(--primary)] shrink-0" />}
			>
				<span className="hidden sm:inline">Памятка пациенту</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={openEmergency}
				data-testid="btn-anesthesia-quick-emergency"
				className="max-md:min-h-[44px] max-md:min-w-[44px]"
				title="Экстренная аптечка (Антишок)"
				aria-label="Экстренная аптечка"
				leftIcon={<ShieldAlert size={14} className="text-[var(--bad-fg)] shrink-0" />}
			>
				<span className="hidden sm:inline">Аптечка</span>
			</DenteButton>
		</div>
	);

	const modalFooter = (
		<div className="flex items-center justify-end gap-2 w-full">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onClose}
				data-testid="btn-cancel-anesthesia-studio"
			>
				Отмена
			</DenteButton>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				clinicalAutonomy
				onClick={handleCommitAnesthesia}
				className="primary-button whitespace-nowrap max-sm:flex-1"
				data-testid="btn-apply-anesthesia-to-card"
				leftIcon={<CheckCircle2 size={16} className="shrink-0" />}
			>
				<span>Зафиксировать анестезию</span>
			</DenteButton>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Студия анестезии"
			subtitle="Протокол обезболивания • Стандартная дозировка"
			size="xl"
			mobilePresentation="fullscreen-sheet"
			testId="anesthesia-studio-modal"
			headerActions={headerEmergencyAction}
			footer={modalFooter}
		>
			<div className="space-y-1">
				<div className="sm:hidden h-0 overflow-hidden" data-testid="ios-drag-handle" aria-hidden="true" />

				{/* Passive Somatic & Allergy Safety Strip (Mandates 8e, 8y — Never disables CTA) */}
				<section className="px-3 py-1.5 sm:px-3.5 sm:py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-1.5 sm:gap-2 flex-wrap text-xs" data-testid="anesthesia-somatic-safety-strip">
					<div className="flex items-center gap-2 flex-wrap min-w-0">
						{hasAllergy || isCardioRisk ? (
							<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 font-medium" data-testid="badge-allergy-alert">
								<AlertTriangle size={13} className="text-amber-600 shrink-0" />
								<span>Аллергостатус / Кардиориск: отягощен (рекомендован Мепивакаин 3%)</span>
							</span>
						) : (
							<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-medium" data-testid="badge-somatic-healthy">
								<CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
								<span>Без соматических стоп-факторов (Вес: {weight} кг)</span>
							</span>
						)}
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsCardioRisk((v) => !v)}
						className={isCardioRisk ? "border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200" : ""}
						data-testid="btn-toggle-cardio-risk"
					>
						{isCardioRisk ? "Кардиориск: Активен" : "+ Кардио / Беременность"}
					</DenteButton>
				</section>

				{/* 1. Four Chairside Clinical Fast Presets */}
				<div className="space-y-1">
					<label className="text-xs font-medium text-[var(--ink-muted)]">Клинические протоколы</label>
					<div className="grid grid-cols-2 gap-1.5" data-testid="clinical-fast-presets-grid">
						{CLINICAL_FAST_PRESETS.map((preset) => {
							const isSel = selectedPresetId === preset.id;
							return (
								<DenteButton
									key={preset.id}
									type="button"
									variant="secondary"
									size="md"
									multiline
									onClick={() => applyPreset(preset)}
									className={`!justify-between text-left w-full !py-1 !px-2.5 ${
										isSel ? "border-[var(--primary)] bg-[var(--teal-surface)]" : ""
									}`}
									data-testid={preset.testId}
								>
									<div className="flex items-start justify-between gap-1.5 w-full">
										<div className="min-w-0">
											<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
												<Syringe size={13} className={isSel ? "text-[var(--primary)] shrink-0" : "text-[var(--muted)] shrink-0"} />
												<span className="max-sm:hidden">{preset.fullLabelRu}</span>
												<span className="sm:hidden">{preset.shortLabelRu}</span>
											</div>
											<div className="text-[11px] text-[var(--muted)] leading-snug whitespace-normal mt-0.5 max-sm:hidden">{preset.clinicalScopeRu}</div>
										</div>
										<span className="text-[11px] font-semibold text-[var(--muted)] shrink-0 max-sm:hidden">{preset.subLabelRu.split(" • ")[0]}</span>
									</div>
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* 2. Primary Anesthetic Drugs */}
				<div className="space-y-1">
					<label className="text-xs font-medium text-[var(--ink-muted)]">Анестетик</label>
					<div className="sm:hidden">
						<DenteSelect
							ariaLabel="Выбор анестетика"
							testId="anesthetic-drug-mobile-select"
							value={selectedDrugId === "none" ? "articaine_1_200k" : selectedDrugId}
							onChange={(val) => setSelectedDrugId(val as AnestheticDrugId)}
							options={PRIMARY_ANESTHETIC_DRUGS.slice(0, 4).map((drug) => ({
								value: drug.id,
								label: drug.labelRu.includes(drug.vasoRatio) ? drug.labelRu : `${drug.labelRu} (${drug.vasoRatio})`,
							}))}
						/>
					</div>
					<div className="hidden sm:grid sm:grid-cols-2 gap-1.5" data-testid="anesthetic-drugs-grid">
						{PRIMARY_ANESTHETIC_DRUGS.slice(0, 4).map((drug) => {
							const isSel = selectedDrugId === drug.id;
							return (
								<DenteButton
									key={drug.id}
									type="button"
									variant="secondary"
									size="md"
									multiline
									onClick={() => {
										setSelectedPresetId(null);
										setSelectedDrugId(drug.id);
									}}
									className={`!justify-between text-left w-full !py-1 !px-2.5 ${
										isSel ? "border-[var(--primary)] bg-[var(--teal-surface)] font-semibold" : ""
									}`}
									data-testid={`drug-card-${drug.id}`}
								>
									<div className="flex items-start justify-between gap-1.5 w-full">
										<div className="min-w-0">
											<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
												<span className={`w-2 h-2 rounded-full shrink-0 ${drug.isAdrenalineFree ? "bg-emerald-500" : "bg-[var(--primary)]"}`} />
												<span className="max-sm:hidden">{drug.labelRu.replace(/\s+1:(?:100|200)\s*000$/i, " 4%")}</span>
												<span className="sm:hidden">{drug.labelRu.split(" (")[0]}</span>
											</div>
											<div className="text-[11px] text-[var(--muted)] leading-snug whitespace-normal mt-0.5 max-sm:hidden">{drug.activeSubstanceRu.replace(/\s*1:(?:100|200)\s*(?:000|к)/gi, "").trim()}</div>
										</div>
										<span className="text-xs px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0 max-sm:hidden">
											{drug.vasoRatio}
										</span>
									</div>
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* 3. Technique & Volume (Carpules) */}
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
					<div className="space-y-1">
						<label className="text-xs font-medium text-[var(--ink-muted)]">Способ введения</label>
						<div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Способ введения анестетика">
							{Object.values(INJECTION_TECHNIQUES).slice(0, 4).map((tech) => {
								const isSel = techniqueId === tech.id;
								return (
									<DenteButton
										key={tech.id}
										type="button"
										variant="secondary"
										size="sm"
										multiline
										onClick={() => {
											setSelectedPresetId(null);
											setTechniqueId(tech.id);
										}}
										className={`!justify-between gap-1 text-left w-full h-auto min-h-[44px] sm:min-h-[34px] !py-1 !px-2 !text-xs whitespace-normal leading-snug ${
											isSel ? "border-[var(--primary)] bg-[var(--teal-surface)] font-semibold" : ""
										}`}
										data-testid={`tech-btn-${tech.id}`}
									>
										<span className="whitespace-normal break-normal">{tech.nameRu}</span>
										{isSel && <Check size={13} className="text-[var(--primary)] shrink-0 ml-0.5" />}
									</DenteButton>
								);
							})}
						</div>
					</div>

					{/* Dosage & Carpules Stepper */}
					<div className="space-y-1">
						<label className="text-xs font-medium text-[var(--ink-muted)]">Количество карпул и объём</label>
						<div className="p-2 bg-[var(--paper-soft)] rounded-xl space-y-1.5">
							<div className="hidden sm:flex items-center gap-1.5 flex-wrap">
								{CARPULE_PRESETS.slice(0, 3).map((cp) => (
									<DenteButton
										key={cp.id}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setCarpulesCount(cp.count)}
										className={carpulesCount === cp.count ? "border-[var(--primary)] text-[var(--primary)] font-semibold" : ""}
										data-testid={cp.id}
									>
										<span>{cp.label}</span>
									</DenteButton>
								))}
							</div>

							<div className="flex items-center justify-between gap-1.5 pt-0.5">
								<div className="flex items-center gap-1 shrink-0">
									<DenteButton
										type="button"
										variant="secondary"
										size="md"
										onClick={() => setCarpulesCount((c) => Math.max(0.5, Math.round((c - 0.5) * 10) / 10))}
										className="min-h-[44px] min-w-[44px] px-0"
										aria-label="Уменьшить дозу"
										data-testid="btn-anesthesia-decrease"
										leftIcon={<Minus className="w-4 h-4 shrink-0 text-current" />}
									/>
									<div className="px-2 py-1 min-h-[44px] rounded-xl bg-[var(--paper-strong)] text-center min-w-[62px] flex flex-col justify-center">
										<span className="text-xs sm:text-sm font-bold text-[var(--ink)] whitespace-nowrap" data-testid="carpule-display-value">{carpulesCount} карп.</span>
										<span className="text-xs text-[var(--muted)] font-medium whitespace-nowrap">{(carpulesCount * 1.7).toFixed(1)} мл</span>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="md"
										onClick={() => setCarpulesCount((c) => Math.min(6.0, Math.round((c + 0.5) * 10) / 10))}
										className="min-h-[44px] min-w-[44px] px-0"
										aria-label="Увеличить дозу"
										data-testid="btn-anesthesia-increase"
										leftIcon={<Plus className="w-4 h-4 shrink-0 text-current" />}
									/>
								</div>

								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setIsAspirationNegative((v) => !v)}
									className={`min-h-[44px] !px-2 ${
										isAspirationNegative ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
									}`}
									data-testid="btn-toggle-aspiration"
									leftIcon={<Check size={13} className={isAspirationNegative ? "text-emerald-600 shrink-0" : "opacity-40 shrink-0"} />}
								>
									<span className="whitespace-nowrap">{isAspirationNegative ? "Аспирация: Отр." : "Аспирация: Сомн."}</span>
								</DenteButton>
							</div>
						</div>
					</div>
				</div>

				{/* 4. Live Diary Preview */}
				<div className="hidden sm:block p-2 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] space-y-1">
					<div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)] font-semibold">
						<span className="flex items-center gap-1 min-w-0">
							<FileText size={13} className="text-[var(--primary)] shrink-0" />
							<span className="truncate">Запись в медкарту:</span>
						</span>
					</div>
					<p className="text-xs text-[var(--ink)] font-mono leading-relaxed bg-[var(--paper)] p-2 rounded-lg border border-[var(--line)]" data-testid="diary-entry-preview">
						{safety.diaryEntryRu}
					</p>
				</div>

				{toastState && (
					<div
						className={`px-4 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${
							toastState.tone === "warning"
								? "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200"
								: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink)]"
						}`}
						role="status"
					>
						{toastState.tone === "warning" ? (
							<AlertTriangle size={14} className="text-amber-600 shrink-0" />
						) : (
							<CheckCircle2 size={14} className="text-[var(--primary)] shrink-0" />
						)}
						<span>{toastState.msg}</span>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

AnesthesiaStudioModal.displayName = "AnesthesiaStudioModal";
