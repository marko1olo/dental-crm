/**
 * CbctSettingsDrawer.tsx — 1-level CBCT Doctor Preferences Modal ("Настройки КТ").
 * Persists default W/L, sharpness, Color LUT, cross-section count/step, OPG layer,
 * preferred implant system, safety margin, and overlays/rulers visibility.
 */

import React, { useState } from "react";
import { RotateCcw, Settings2, X } from "lucide-react";
import { DenteButton } from "../../ui";
import {
	CANONICAL_CBCT_SETTINGS,
	CBCT_INTERPOLATION_METHODS,
	loadDoctorCbctSettings,
	resetDoctorCbctSettings,
	saveDoctorCbctSettings,
	type CbctInterpolationMethod,
	type CbctSettingsCrossSectionCount,
	type CbctSettingsCrossSectionStepMm,
	type CbctSettingsDefaultPresetId,
	type DoctorCbctDefaultSettings,
} from "../cbctLutMath";
import { CLINICAL_IMPLANT_BRANDS } from "./workspaces/implant/implantCatalog";

export interface CbctSettingsDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onApplySaved: (saved: DoctorCbctDefaultSettings) => void;
}

const PRESET_OPTIONS: ReadonlyArray<{ readonly id: CbctSettingsDefaultPresetId; readonly label: string }> = [
	{ id: "teeth", label: "Зубы" },
	{ id: "bone", label: "Кость" },
	{ id: "endo", label: "Эндо" },
	{ id: "sinus", label: "Пазухи" },
	{ id: "soft", label: "Мягкие" },
	{ id: "mip", label: "MIP" },
];

const LUT_OPTIONS = [
	{ id: "grayscale", label: "Ч/Б (Рентген)" },
	{ id: "warm_bone", label: "Тёплая кость" },
	{ id: "enamel_dentin", label: "Эмаль / Дентин" },
	{ id: "bone_density", label: "Плотность (Спектр)" },
] as const;

const SECTION_COUNTS: readonly CbctSettingsCrossSectionCount[] = [4, 6, 9, 12, 16];
const SECTION_STEPS: readonly CbctSettingsCrossSectionStepMm[] = [1.0, 1.5, 2.0];

export const CbctSettingsDrawer: React.FC<CbctSettingsDrawerProps> = ({
	isOpen,
	onClose,
	onApplySaved,
}) => {
	const [draft, setDraft] = useState<DoctorCbctDefaultSettings>(() => loadDoctorCbctSettings());

	if (!isOpen) return null;

	const handleSave = () => {
		const saved = saveDoctorCbctSettings(draft);
		onApplySaved(saved);
		onClose();
	};

	const handleReset = () => {
		const reset = resetDoctorCbctSettings();
		setDraft(reset);
	};

	return (
		<div
			className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3"
			onClick={onClose}
			data-testid="cbct-settings-modal"
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-label="Настройки КТ"
				onClick={(e) => e.stopPropagation()}
				className="w-full max-w-xl max-h-[88dvh] flex flex-col rounded-2xl border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-2xl overflow-hidden"
			>
				<div className="h-14 px-6 border-b border-[var(--line)] flex items-center justify-between shrink-0">
					<div className="flex items-center gap-2">
						<Settings2 className="w-4 h-4 text-[var(--primary)]" />
						<h2 className="text-base font-semibold text-[var(--ink)]">Настройки КТ</h2>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть настройки"
						className="w-8 h-8 min-w-[32px] min-h-[32px] px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)]"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				</div>

				<div className="p-6 overflow-y-auto space-y-4 text-sm">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Стартовый пресет</span>
							<select
								value={draft.defaultPreset ?? "teeth"}
								onChange={(e) => setDraft((p) => ({ ...p, defaultPreset: e.target.value as CbctSettingsDefaultPresetId }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{PRESET_OPTIONS.map((o) => (
									<option key={o.id} value={o.id}>{o.label}</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Цветовая схема снимка</span>
							<select
								value={draft.colorMap ?? "grayscale"}
								onChange={(e) => setDraft((p) => ({ ...p, colorMap: e.target.value }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{LUT_OPTIONS.map((o) => (
									<option key={o.id} value={o.id}>{o.label}</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">
								Контраст (W): <span className="font-mono text-[var(--ink)]">{draft.windowWidth}</span>
							</span>
							<input
								type="range"
								min={400}
								max={5000}
								step={50}
								value={draft.windowWidth}
								onChange={(e) => setDraft((p) => ({ ...p, windowWidth: Number(e.target.value) }))}
								className="w-full accent-[var(--primary)]"
							/>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">
								Яркость (L): <span className="font-mono text-[var(--ink)]">{draft.windowLevel}</span>
							</span>
							<input
								type="range"
								min={-500}
								max={2500}
								step={25}
								value={draft.windowLevel}
								onChange={(e) => setDraft((p) => ({ ...p, windowLevel: Number(e.target.value) }))}
								className="w-full accent-[var(--primary)]"
							/>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">
								Резкость по умолчанию: <span className="font-mono text-[var(--ink)]">{Math.round((draft.sharpenAmount ?? 0.25) * 100)}%</span>
							</span>
							<input
								type="range"
								min={0}
								max={1}
								step={0.05}
								value={draft.sharpenAmount ?? 0.25}
								onChange={(e) => setDraft((p) => ({ ...p, sharpenAmount: Number(e.target.value) }))}
								className="w-full accent-[var(--primary)]"
							/>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Детализация срезов</span>
							<select
								value={draft.interpolationMethod ?? "catmull_rom"}
								onChange={(e) => setDraft((p) => ({ ...p, interpolationMethod: e.target.value as CbctInterpolationMethod }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{CBCT_INTERPOLATION_METHODS.map((m) => (
									<option key={m.id} value={m.id}>
										{m.id === "catmull_rom"
											? "Высокая чёткость (стандарт)"
											: m.id === "b_spline"
												? "Мягкое подавление шума"
												: "Базовое сглаживание"}
									</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Кросс-секций в серии</span>
							<select
								value={draft.crossSectionCount ?? 9}
								onChange={(e) => setDraft((p) => ({ ...p, crossSectionCount: Number(e.target.value) as CbctSettingsCrossSectionCount }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{SECTION_COUNTS.map((cnt) => (
									<option key={cnt} value={cnt}>{cnt} срезов</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Шаг кросс-секций</span>
							<select
								value={draft.crossSectionStepMm ?? 1.5}
								onChange={(e) => setDraft((p) => ({ ...p, crossSectionStepMm: Number(e.target.value) as CbctSettingsCrossSectionStepMm }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{SECTION_STEPS.map((st) => (
									<option key={st} value={st}>{st.toFixed(1)} мм</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">
								Толщина слоя ОПТГ: <span className="font-mono text-[var(--ink)]">{draft.panoThicknessMm.toFixed(1)} мм</span>
							</span>
							<input
								type="range"
								min={1}
								max={25}
								step={0.5}
								value={draft.panoThicknessMm}
								onChange={(e) => setDraft((p) => ({ ...p, panoThicknessMm: Number(e.target.value) }))}
								className="w-full accent-[var(--primary)]"
							/>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">Предпочитаемая система имплантатов</span>
							<select
								value={draft.preferredImplantBrand ?? "osstem"}
								onChange={(e) => setDraft((p) => ({ ...p, preferredImplantBrand: e.target.value }))}
								className="h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
							>
								{Object.values(CLINICAL_IMPLANT_BRANDS).map((b) => (
									<option key={b.key} value={b.key}>{b.name}</option>
								))}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-xs text-[var(--ink-muted)] font-medium">
								Безопасный отступ (мм): <span className="font-mono text-[var(--ink)]">{(draft.implantSafetyMarginMm ?? 2.0).toFixed(1)} мм</span>
							</span>
							<input
								type="range"
								min={1.0}
								max={4.0}
								step={0.5}
								value={draft.implantSafetyMarginMm ?? 2.0}
								onChange={(e) => setDraft((p) => ({ ...p, implantSafetyMarginMm: Number(e.target.value) }))}
								className="w-full accent-[var(--primary)]"
							/>
						</label>

						<div className="flex flex-col justify-end gap-2">
							<label className="inline-flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									checked={draft.showScaleRulers ?? true}
									onChange={(e) => setDraft((p) => ({ ...p, showScaleRulers: e.target.checked }))}
									className="rounded accent-[var(--primary)]"
								/>
								<span className="text-xs text-[var(--ink)]">Показывать миллиметровые линейки</span>
							</label>
							<label className="inline-flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									checked={draft.showOverlays ?? true}
									onChange={(e) => setDraft((p) => ({ ...p, showOverlays: e.target.checked }))}
									className="rounded accent-[var(--primary)]"
								/>
								<span className="text-xs text-[var(--ink)]">Показывать контуры и оси срезов</span>
							</label>
						</div>
					</div>
				</div>

				<div className="h-16 px-6 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 flex items-center justify-between gap-3 shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						<span>Сбросить ({CANONICAL_CBCT_SETTINGS.windowWidth}/{CANONICAL_CBCT_SETTINGS.windowLevel})</span>
					</DenteButton>

					<div className="flex items-center gap-3">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onClose}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							onClick={handleSave}
							data-testid="cbct-settings-save-btn"
						>
							Сохранить
						</DenteButton>
					</div>
				</div>
			</div>
		</div>
	);
};
