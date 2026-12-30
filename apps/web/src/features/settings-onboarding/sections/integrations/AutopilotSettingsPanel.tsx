import React from "react";
import { Sparkles } from "lucide-react";
import type { SettingDefinition } from "@dental/shared/settings";

export interface AutopilotSettingsPanelProps {
	readonly renderRegistryList: (
		keysFilter?: (def: SettingDefinition) => boolean,
	) => React.ReactNode;
}

const AUTOPILOT_CIRCUIT_KEYS = new Set<string>([
	"autopilot.general.master_enabled",
]);

export function isAutopilotIntegrationSetting(def: SettingDefinition): boolean {
	return (
		def.key.startsWith("autopilot.") ||
		def.key.startsWith("integrations.reviews.") ||
		def.key.startsWith("loyalty.birthday.") ||
		AUTOPILOT_CIRCUIT_KEYS.has(def.key)
	);
}

/**
 * Подраздел настроек автопилота выручки и репутации на базе единого реестра SETTINGS_REGISTRY.
 */
export const AutopilotSettingsPanel: React.FC<AutopilotSettingsPanelProps> = ({
	renderRegistryList,
}) => {
	return (
		<div
			className="space-y-4"
			data-testid="integrations-autopilot-settings-panel"
		>
			<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1.5">
				<div className="flex items-center gap-2">
					<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
					<h3 className="text-base font-semibold text-[var(--ink)]">
						Автопилот выручки и заботы о пациентах
					</h3>
				</div>
				<p className="text-sm text-[var(--ink-muted)]">
					Единые правила работы шести автоматических сценариев: тихие часы,
					заполнение отменённых окон, сбор отзывов, возврат по незакрытым планам,
					разбор пропущенных звонков и поздравления.
				</p>
			</div>

			{renderRegistryList(isAutopilotIntegrationSetting)}
		</div>
	);
};
