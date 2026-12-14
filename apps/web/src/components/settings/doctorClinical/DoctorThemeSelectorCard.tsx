import { Check, Palette } from "lucide-react";
import React from "react";
import { showToast } from "../../GlobalToast";
import { useThemeStore } from "../../../store/themeStore";
import { DenteButton } from "../../ui";
import { THEME_OPTIONS } from "../doctorClinicalPreferencesConstants";

export function DoctorThemeSelectorCard() {
	const themeMode = useThemeStore((s) => s.themeMode);
	const setThemeMode = useThemeStore((s) => s.setThemeMode);

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
			<div className="flex items-center justify-between">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Palette size={15} className="text-[var(--teal)]" />
					<span>Тема оформления кабинета</span>
				</label>
				<span className="text-[11px] font-medium text-[var(--muted)]">
					Мгновенное переключение без перезагрузки страницы
				</span>
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
				{THEME_OPTIONS.map((theme) => {
					const isCurrent = themeMode === theme.mode;
					return (
						<DenteButton
							key={theme.mode}
							type="button"
							variant="secondary"
							multiline
							onClick={() => {
								setThemeMode(theme.mode);
								showToast(`Тема «${theme.title}» активирована`, "success");
							}}
							className={`p-3 h-auto rounded-xl border text-left min-h-[44px] ${
								isCurrent
									? "border-[var(--primary)] shadow-xs"
									: "border-[var(--line)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex flex-col items-stretch justify-between gap-1.5 w-full">
								<span className="flex items-center justify-between gap-1 w-full">
									<span className="text-xs font-bold text-[var(--ink)]">{theme.title}</span>
									{isCurrent && (
										<span className="w-4 h-4 rounded-full bg-[var(--primary)] text-white flex items-center justify-center shrink-0">
											<Check size={10} className="stroke-[3]" />
										</span>
									)}
								</span>
								<span className="flex items-center gap-1 my-0.5 w-full">
									<span
										className="w-4 h-4 rounded-full border border-[var(--line)] shrink-0 inline-block"
										style={{ backgroundColor: theme.previewColors[0] }}
										title="Фон"
									/>
									<span
										className="w-4 h-4 rounded-full border border-[var(--line)] shrink-0 inline-block"
										style={{ backgroundColor: theme.previewColors[1] }}
										title="Карточка"
									/>
									<span
										className="w-4 h-4 rounded-full shrink-0 inline-block"
										style={{ backgroundColor: theme.previewColors[2] }}
										title="Акцент"
									/>
									<span className="text-xs text-[var(--ink-muted)] ml-auto font-medium">
										{theme.badge}
									</span>
								</span>
								<span className="block text-xs text-[var(--ink-muted)] font-normal m-0 w-full leading-snug">
									{theme.desc}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
