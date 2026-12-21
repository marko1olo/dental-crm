import React from "react";
import { AlertCircle } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { PEDIATRIC_PROTOCOL_PRESETS } from "./constants";
import type { PediatricProtocolDefinition, PediatricProtocolId } from "./types";

interface PediatricTreatmentPresetsGridProps {
	readonly presets?: readonly PediatricProtocolDefinition[] | undefined;
	readonly activePresetId: PediatricProtocolId;
	readonly onSelectPreset: (preset: PediatricProtocolDefinition) => void;
	readonly isInvasiveProtocol: boolean;
	readonly consentSigned: boolean;
	readonly onConfirmConsent: () => void;
}

export const PediatricTreatmentPresetsGrid: React.FC<PediatricTreatmentPresetsGridProps> = ({
	presets = PEDIATRIC_PROTOCOL_PRESETS,
	activePresetId,
	onSelectPreset,
	isInvasiveProtocol,
	consentSigned,
	onConfirmConsent,
}) => {
	return (
		<>
			{isInvasiveProtocol && !consentSigned && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200"
					data-testid="pediatric-consent-alert-banner"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
						<span className="font-semibold truncate">
							Выбрано инвазивное вмешательство. Требуется подтверждение согласия законного представителя.
						</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onConfirmConsent}
						className="border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold shrink-0"
						data-testid="pediatric-btn-sign-consent"
					>
						Согласие оформлено
					</DenteButton>
				</div>
			)}

			<div>
				<div className="mb-2 text-xs font-bold text-[var(--muted,#64748b)]">
					Клинические протоколы у кресла:
				</div>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
					{presets.map((preset) => {
						const isCurrent = activePresetId === preset.id;
						const PresetIcon = preset.icon;
						return (
							<DenteButton
								key={preset.id}
								variant="secondary"
								size="lg"
								onClick={() => onSelectPreset(preset)}
								className={`!h-auto min-h-[52px] flex-col items-stretch justify-center rounded-xl p-2.5 text-left select-none [&>span]:w-full ${
									isCurrent
										? `${preset.colorTheme} shadow-sm ring-2 ring-[var(--primary)]/20`
										: "hover:bg-[var(--paper-soft)]"
								}`}
								data-testid={`pediatric-preset-btn-${preset.id}`}
								title={`${preset.titleRu} • ${preset.serviceCode}`}
							>
								<span className="flex items-center gap-1.5 font-bold text-xs">
									<PresetIcon className="h-4 w-4 shrink-0" />
									<span className="truncate">{preset.shortLabelRu}</span>
								</span>
								<span className="block mt-0.5 text-[11px] text-[var(--muted,#64748b)] truncate">
									{preset.subtitleRu}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>
		</>
	);
};

export default PediatricTreatmentPresetsGrid;
