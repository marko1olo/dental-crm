import { Check, ShieldCheck } from "lucide-react";
import React from "react";
import { showToast } from "../../GlobalToast";
import { useDoctorPreferencesStore } from "../../../store/doctorPreferencesStore";
import { DenteButton, DenteCheckbox, DenteInput } from "../../ui";

const SIGNATURE_MODES = [
	{
		mode: "simple" as const,
		title: "Простая электронная подпись",
		desc: "По СНИЛС и паролю врача. Для внутреннего документооборота клиники.",
	},
	{
		mode: "ukep" as const,
		title: "Квалифицированная подпись",
		desc: "Усиленная электронная подпись (ГОСТ) для выгрузки медицинских документов.",
	},
	{
		mode: "facsimile" as const,
		title: "Факсимиле и штамп",
		desc: "Графический оттиск подписи врача для распечатки медицинской карты.",
	},
] as const;

export function DoctorStandardsSignatureSection() {
	const preferences = useDoctorPreferencesStore((s) => s.preferences);
	const updatePreferences = useDoctorPreferencesStore((s) => s.updatePreferences);

	return (
		<div className="p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-4" data-testid="doctor-standards-signature-section">
			<div className="p-3.5 rounded-xl bg-[var(--paper-card)] border border-[var(--line)] shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
				<div className="flex items-center gap-2.5">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
						<ShieldCheck size={18} />
					</div>
					<div>
						<h4 className="m-0 text-sm font-bold text-[var(--ink)]">
							Права и подпись врача
						</h4>
						<p className="m-0 text-xs text-[var(--muted)]">
							Выбор лечебных протоколов, анестетиков и материалов относится к компетенции врача.
						</p>
					</div>
				</div>
				<span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--line)] shrink-0">
					По выбору врача
				</span>
			</div>

			<div className="space-y-2">
				<label className="text-xs font-bold text-[var(--ink)] block">
					Режим электронной подписи медицинской карты:
				</label>
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
					{SIGNATURE_MODES.map((item) => {
						const isCurrent = (preferences.digitalSignatureMode || "simple") === item.mode;
						return (
							<DenteButton
								key={item.mode}
								type="button"
								variant="secondary"
								multiline
								onClick={() => {
									updatePreferences({ digitalSignatureMode: item.mode });
									showToast(`Режим подписи изменён: ${item.title}`, "success");
								}}
								className={`min-h-[44px] h-auto p-3.5 rounded-xl border text-left ${
									isCurrent
										? "border-[var(--primary)] shadow-xs"
										: "border-[var(--line)] hover:border-[var(--line-strong)]"
								}`}
								data-testid={`signature-mode-${item.mode}`}
							>
								<span className="flex flex-col items-stretch justify-between gap-1.5 w-full">
									<span className="flex items-center justify-between w-full">
										<span className="text-xs font-bold text-[var(--ink)]">{item.title}</span>
										{isCurrent && <Check size={14} className="text-[var(--primary-text)] stroke-[3]" />}
									</span>
									<span className="block text-xs text-[var(--ink-muted)] font-normal m-0 leading-normal w-full">
										{item.desc}
									</span>
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)]">
				<div>
					<DenteInput
						label="Должность врача в колонтитуле подписи:"
						type="text"
						value={preferences.signatureTitle || "Врач-стоматолог"}
						onChange={(e) => updatePreferences({ signatureTitle: e.target.value })}
						placeholder="Врач-стоматолог-терапевт"
						data-testid="input-doctor-signature-title"
					/>
				</div>
				<div className="flex items-end pb-1">
					<DenteCheckbox
						checked={preferences.autoStampEmkOnClose !== false}
						onCheckedChange={(checked) => updatePreferences({ autoStampEmkOnClose: checked })}
						label="Автоматически подписывать дневник при закрытии визита"
						data-testid="checkbox-autostamp-emk"
					/>
				</div>
			</div>
		</div>
	);
}
