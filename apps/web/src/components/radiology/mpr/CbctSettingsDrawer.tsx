/**
 * CbctSettingsDrawer.tsx — 1-level CBCT Doctor Preferences Modal ("Настройки КТ").
 * Persists default W/L, sharpness, Color LUT, cross-section count/step, OPG layer,
 * preferred implant system, safety margin, and overlays/rulers visibility.
 */

import React, { useState } from "react";
import { RotateCcw } from "lucide-react";
import {
	DenteButton,
	DenteCheckbox,
	DenteSelect,
	DenteSlider,
	ResponsiveModalSurface,
} from "../../ui";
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

	const presetSelectOptions = PRESET_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
	const lutSelectOptions = LUT_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
	const interpolationSelectOptions = CBCT_INTERPOLATION_METHODS.map((m) => ({
		value: m.id,
		label:
			m.id === "catmull_rom"
				? "Высокая чёткость (стандарт)"
				: m.id === "b_spline"
					? "Мягкое подавление шума"
					: "Базовое сглаживание",
	}));
	const sectionCountOptions = SECTION_COUNTS.map((cnt) => ({
		value: String(cnt),
		label: `${cnt} срезов`,
	}));
	const sectionStepOptions = SECTION_STEPS.map((st) => ({
		value: String(st),
		label: `${st.toFixed(1)} мм`,
	}));
	const implantBrandOptions = Object.values(CLINICAL_IMPLANT_BRANDS).map((b) => ({
		value: b.key,
		label: b.name,
	}));

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Настройки КТ"
			size="lg"
			testId="cbct-settings-modal"
			footer={
				<div className="w-full flex flex-wrap items-center justify-between gap-3">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						<span>Сбросить по умолчанию</span>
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
			}
		>
			<div className="space-y-3.5 text-sm">
				<section className="space-y-2.5">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Визуализация и контраст</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Стартовый пресет"
							value={draft.defaultPreset ?? "teeth"}
							options={presetSelectOptions}
							onChange={(val) => {
								const found = PRESET_OPTIONS.find((o) => o.id === val);
								if (found) setDraft((p) => ({ ...p, defaultPreset: found.id }));
							}}
						/>

						<DenteSelect
							label="Цветовая схема снимка"
							value={draft.colorMap ?? "grayscale"}
							options={lutSelectOptions}
							onChange={(val) => setDraft((p) => ({ ...p, colorMap: val }))}
						/>

						<DenteSlider
							label="Контраст (W)"
							min={400}
							max={5000}
							step={50}
							value={draft.windowWidth}
							onChange={(val) => setDraft((p) => ({ ...p, windowWidth: val }))}
						/>

						<DenteSlider
							label="Яркость (L)"
							min={-500}
							max={2500}
							step={25}
							value={draft.windowLevel}
							onChange={(val) => setDraft((p) => ({ ...p, windowLevel: val }))}
						/>

						<div className="sm:col-span-2">
							<DenteSlider
								label="Резкость по умолчанию"
								min={0}
								max={1}
								step={0.05}
								value={draft.sharpenAmount ?? 0.25}
								formatValue={(val) => `${Math.round(val * 100)}%`}
								onChange={(val) => setDraft((p) => ({ ...p, sharpenAmount: val }))}
							/>
						</div>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Реконструкция и кросс-секции</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Детализация срезов"
							value={draft.interpolationMethod ?? "catmull_rom"}
							options={interpolationSelectOptions}
							onChange={(val) => {
								const found = CBCT_INTERPOLATION_METHODS.find((m) => m.id === val);
								if (found) {
									setDraft((p) => ({
										...p,
										interpolationMethod: found.id as CbctInterpolationMethod,
									}));
								}
							}}
						/>

						<DenteSelect
							label="Кросс-секций в серии"
							value={String(draft.crossSectionCount ?? 9)}
							options={sectionCountOptions}
							onChange={(val) => {
								const num = Number(val);
								const found = SECTION_COUNTS.find((cnt) => cnt === num);
								if (found !== undefined) {
									setDraft((p) => ({ ...p, crossSectionCount: found }));
								}
							}}
						/>

						<DenteSelect
							label="Шаг кросс-секций"
							value={String(draft.crossSectionStepMm ?? 1.5)}
							options={sectionStepOptions}
							onChange={(val) => {
								const num = Number(val);
								const found = SECTION_STEPS.find((st) => st === num);
								if (found !== undefined) {
									setDraft((p) => ({ ...p, crossSectionStepMm: found }));
								}
							}}
						/>

						<DenteSlider
							label="Толщина слоя ОПТГ"
							min={1}
							max={25}
							step={0.5}
							value={draft.panoThicknessMm}
							unit="мм"
							formatValue={(val) => val.toFixed(1)}
							onChange={(val) => setDraft((p) => ({ ...p, panoThicknessMm: val }))}
						/>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Имплантация и отступ</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Предпочитаемая система имплантатов"
							value={draft.preferredImplantBrand ?? ""}
							placeholder="Не выбрана"
							options={implantBrandOptions}
							onChange={(val) => setDraft((p) => ({ ...p, preferredImplantBrand: val }))}
						/>

						<DenteSlider
							label="Безопасный отступ (мм)"
							min={1.0}
							max={4.0}
							step={0.5}
							value={draft.implantSafetyMarginMm ?? 2.0}
							unit="мм"
							formatValue={(val) => val.toFixed(1)}
							onChange={(val) => setDraft((p) => ({ ...p, implantSafetyMarginMm: val }))}
						/>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Разметка и отображение</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteCheckbox
							label="Показывать миллиметровые линейки"
							checked={draft.showScaleRulers ?? true}
							onCheckedChange={(checked) => setDraft((p) => ({ ...p, showScaleRulers: checked }))}
						/>
						<DenteCheckbox
							label="Показывать контуры и оси срезов"
							checked={draft.showOverlays ?? true}
							onCheckedChange={(checked) => setDraft((p) => ({ ...p, showOverlays: checked }))}
						/>
					</div>
				</section>
			</div>
		</ResponsiveModalSurface>
	);
};
