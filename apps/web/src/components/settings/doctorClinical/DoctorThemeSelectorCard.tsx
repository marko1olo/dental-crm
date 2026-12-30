import { Check, Palette } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { showToast } from "../../GlobalToast";
import { hasRealClinicAuthSession } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { saveServerUiPreferencesApi } from "../../../services/uiPreferencesApi";
import { useThemeStore } from "../../../store/themeStore";
import { loadUiPreferences, saveUiPreferences } from "../../../utils/preferencesUtils";
import { DenteButton } from "../../ui";
import { THEME_OPTIONS } from "../doctorClinicalPreferencesConstants";

export function DoctorThemeSelectorCard() {
	const themeMode = useThemeStore((s) => s.themeMode);
	const setThemeMode = useThemeStore((s) => s.setThemeMode);
	const prefsAbortRef = useRef<AbortController | null>(null);
	const prefsSaveSeqRef = useRef(0);

	useEffect(() => {
		return () => {
			prefsAbortRef.current?.abort();
		};
	}, []);

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5" data-testid="doctor-theme-selector-card">
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Palette size={15} className="text-[var(--teal-text)] shrink-0" />
					<span>Тема оформления кабинета</span>
				</label>
				<span className="text-[11px] font-medium text-[var(--muted)]">
					Применяется сразу, без перезагрузки
				</span>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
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
								if (hasRealClinicAuthSession()) {
									const localPrefs = loadUiPreferences();
									const snapshot = saveUiPreferences(localPrefs) ?? localPrefs;
									prefsAbortRef.current?.abort();
									const controller = new AbortController();
									prefsAbortRef.current = controller;
									const seq = ++prefsSaveSeqRef.current;
									void saveServerUiPreferencesApi(snapshot, {
										signal: controller.signal,
									}).catch((err: unknown) => {
										if (
											controller.signal.aborted ||
											seq !== prefsSaveSeqRef.current ||
											(err instanceof DOMException && err.name === "AbortError")
										) {
											return;
										}
										clientLogger.warn(
											"[DoctorThemeSelectorCard] Failed to save UI preferences on server",
											err,
											{ module: "DoctorThemeSelectorCard", themeMode: theme.mode },
										);
									});
								}
								showToast(`Тема «${theme.title}» включена`, "success");
							}}
							className={`w-full min-w-0 p-3 h-auto rounded-xl border text-left min-h-[44px] ${
								isCurrent
									? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-xs"
									: "border-[var(--line)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex flex-col items-stretch justify-between gap-1.5 w-full min-w-0">
								<span className="flex items-start justify-between gap-1.5 w-full min-w-0">
									<span className="text-xs font-bold text-[var(--ink)] min-w-0 break-words leading-snug">{theme.title}</span>
									{isCurrent && (
										<span className="w-4 h-4 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0 mt-0.5">
											<Check size={10} className="stroke-[3]" />
										</span>
									)}
								</span>
								<span className="flex items-center flex-wrap gap-1 my-0.5 w-full min-w-0">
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
									<span className="text-xs text-[var(--ink-muted)] ml-auto font-medium whitespace-normal">
										{theme.badge}
									</span>
								</span>
								<span className="block text-xs text-[var(--ink-muted)] font-normal m-0 w-full min-w-0 break-words leading-snug">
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
