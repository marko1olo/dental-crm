/**
 * DENTE Dental CRM — Shift Preset Quick Buttons
 * 1-Click Fast Shift & Weekly Templates (Mandates 8d, 8k, 8n)
 */

import React from "react";
import { Building, Calendar as CalendarIcon, Moon, Sun, Trash2 } from "lucide-react";
import { DenteButton } from "../../../../ui";
import type { DoctorChairRosterTemplateId } from "../../doctorShiftRosterPresets";
import { SHIFT_PRESETS, WEEKLY_TEMPLATES } from "./shiftPresetsData";
import type { ShiftPresetType } from "./shiftEditorTypes";

export interface ShiftPresetQuickButtonsProps {
	onApplyPreset: (presetType: ShiftPresetType) => void;
	onApplyWeeklyTemplate: (templateId: DoctorChairRosterTemplateId) => void;
}

export const ShiftPresetQuickButtons: React.FC<ShiftPresetQuickButtonsProps> = ({
	onApplyPreset,
	onApplyWeeklyTemplate,
}) => {
	const renderIcon = (icon: string, color: string) => {
		switch (icon) {
			case "sun":
				return <Sun size={18} color={color} className="shrink-0" />;
			case "moon":
				return <Moon size={18} color={color} className="shrink-0" />;
			case "building":
				return <Building size={18} color={color} className="shrink-0" />;
			case "trash":
				return <Trash2 size={18} color={color} className="shrink-0" />;
			default:
				return <CalendarIcon size={18} color={color} className="shrink-0" />;
		}
	};

	return (
		<div className="flex flex-col gap-2">
			<div className="shift-editor-section-title">Быстрые шаблоны смен</div>
			<div className="shift-editor-presets-grid">
				{SHIFT_PRESETS.map((preset) => (
					<DenteButton
						key={preset.id}
						variant="secondary"
						size="md"
						data-testid={preset.testId}
						className="justify-start text-left h-auto py-2"
						onClick={() => onApplyPreset(preset.id)}
						style={{ minHeight: "44px" }}
						leftIcon={renderIcon(preset.icon, preset.color)}
					>
						<span className="flex flex-col items-start text-left">
							<span>{preset.title}</span>
							<span className="text-[11px] font-normal text-[var(--ink-muted)]">
								{preset.subtitle}
							</span>
						</span>
					</DenteButton>
				))}
			</div>

			<div className="shift-editor-section-title mt-2">
				Недельное закрепление за креслом
			</div>
			<div className="shift-editor-presets-grid">
				{WEEKLY_TEMPLATES.map((tmpl) => (
					<DenteButton
						key={tmpl.id}
						variant="secondary"
						size="md"
						data-testid={tmpl.testId}
						className={`justify-start text-left h-auto py-2 ${tmpl.fullWidth ? "shift-editor-preset-btn-full" : ""}`}
						onClick={() => onApplyWeeklyTemplate(tmpl.id)}
						style={{ minHeight: "44px" }}
						leftIcon={renderIcon(tmpl.icon, tmpl.color)}
					>
						<span className="flex flex-col items-start text-left">
							<span>{tmpl.title}</span>
							<span className="text-[11px] font-normal text-[var(--ink-muted)]">
								{tmpl.subtitle}
							</span>
						</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};
