/**
 * PatientCommunicationConsentsPanel.tsx — Согласия пациента на каналы связи.
 * Decomposed facade strictly <= 80 lines following Mandate 8b.
 */

import React from "react";
import { DenteButton } from "../ui";
import type { PatientCommunicationConsentsPanelProps } from "./communicationConsents/types";
import { useCommunicationConsents } from "./communicationConsents/useCommunicationConsents";
import { ConsentsMatrixTable } from "./communicationConsents/ConsentsMatrixTable";

export type { PatientCommunicationConsentsPanelProps } from "./communicationConsents/types";

export const PatientCommunicationConsentsPanel: React.FC<
	PatientCommunicationConsentsPanelProps
> = ({ patientId }) => {
	const state = useCommunicationConsents(patientId);
	const { loading, saving } = state;

	if (!patientId) return null;

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 shadow-sm"
			data-testid="patient-comm-consents-panel"
			aria-label="Согласия на каналы связи"
		>
			<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-3">
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] tracking-wide">
						Согласия на связь
					</h3>
					<p className="text-xs text-[var(--ink-muted)] mt-0.5">
						Служебные (запись, напоминания) и реклама по каналам. Без явного
						«разрешено» реклама не уходит.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{state.dirty && (
						<span className="text-xs px-2.5 py-1 rounded-lg border border-amber-600/30 dark:border-amber-400/30 bg-amber-500/15 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 font-semibold">
							Есть изменения
						</span>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="patient-comm-consents-share-link"
						disabled={state.creatingShareLink}
						aria-busy={state.creatingShareLink}
						onClick={() => void state.copyConsentShareLink()}
						className="px-3.5 min-h-[44px] sm:min-h-[32px] text-xs rounded-xl font-medium"
					>
						{state.creatingShareLink ? "Создаём ссылку" : "Ссылка на согласие"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="patient-comm-consents-reload"
						disabled={false}
						aria-busy={loading || saving}
						onClick={() => {
							if (!loading && !saving) void state.load();
						}}
						className="px-3.5 min-h-[44px] sm:min-h-[32px] text-xs rounded-xl font-medium"
					>
						Обновить
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="patient-comm-consents-save"
						disabled={false}
						aria-busy={loading || saving}
						onClick={() => {
							if (!loading && !saving) void state.save();
						}}
						className="px-4 min-h-[44px] sm:min-h-[32px] text-xs font-bold rounded-xl"
					>
						{state.saving ? "Сохраняю…" : "Сохранить согласия"}
					</DenteButton>
				</div>
			</div>

			{state.loading && !state.loaded ? (
				<p className="text-xs text-[var(--muted)]">Загружаю согласия…</p>
			) : null}

			{state.error && (
				<p className="mb-3 text-xs text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
					{state.error}
				</p>
			)}

			{state.loaded && (
				<ConsentsMatrixTable
					matrix={state.matrix}
					saving={state.saving}
					onToggle={state.toggle}
				/>
			)}
		</section>
	);
};

export default PatientCommunicationConsentsPanel;
