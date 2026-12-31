import { Check, FileText } from "lucide-react";
import React from "react";
import { showToast } from "../../GlobalToast";
import { useDoctorPreferencesStore } from "../../../store/doctorPreferencesStore";
import { DenteButton } from "../../ui";
import { AVAILABLE_QUICK_PROTOCOLS } from "../doctorClinicalPreferencesConstants";

export function DoctorQuickProtocolsCard() {
	const quickProtocolIds = useDoctorPreferencesStore(
		(s) => s.preferences.quickProtocolIds || [],
	);
	const updatePreferences = useDoctorPreferencesStore((s) => s.updatePreferences);

	const handleProtocolToggle = (protocolId: string) => {
		const next = quickProtocolIds.includes(protocolId)
			? quickProtocolIds.filter((id) => id !== protocolId)
			: [...quickProtocolIds, protocolId];
		updatePreferences({ quickProtocolIds: next });
		showToast("Список быстрых протоколов обновлен", "info");
	};

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
			<div className="flex items-center justify-between">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<FileText size={15} className="text-[var(--teal-text)]" />
					<span>Быстрые шаблоны дневников приёма</span>
				</label>
				<span className="text-[11px] font-medium text-[var(--muted)]">
					Отображаются в панели экспресс-шаблонов визита
				</span>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
				{AVAILABLE_QUICK_PROTOCOLS.map((p) => {
					const isChecked = quickProtocolIds.includes(p.id);
					return (
						<DenteButton
							key={p.id}
							type="button"
							variant="secondary"
							multiline
							onClick={() => handleProtocolToggle(p.id)}
							className={`p-2.5 h-auto! rounded-xl border text-left text-xs min-h-[44px] md:min-h-[36px] ${
								isChecked
									? "border-[var(--primary)] text-[var(--ink)] font-semibold shadow-2xs"
									: "border-[var(--line)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex items-center justify-between gap-2 w-full">
								<span className="flex items-center gap-2 min-w-0">
									<span
										className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
											isChecked
												? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
												: "border-[var(--line)]"
										}`}
									>
										{isChecked && <Check size={11} className="stroke-[3]" />}
									</span>
									<span className="leading-snug">{p.title}</span>
								</span>
								<span className="text-xs font-mono font-semibold text-[var(--ink-muted)] shrink-0 ml-1">
									{p.icd}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
