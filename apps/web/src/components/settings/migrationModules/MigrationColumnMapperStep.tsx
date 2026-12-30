/**
 * apps/web/src/components/settings/migrationModules/MigrationColumnMapperStep.tsx
 *
 * Interactive mapping of imported file columns to DB fields (ФИО, Телефон, Баланс, История приёмов)
 * and integration with server-side MigrationMappingPanel.
 */

import React from "react";
import { DenteSelect } from "../../ui";
import { MigrationMappingPanel } from "../migration/MigrationMappingPanel";
import {
	MIGRATION_FIELD_TARGETS,
	type MapResponse,
	type MigrationFieldTarget,
	type UploadResponse,
} from "./migrationWizardTypes";

function isMigrationFieldTarget(value: string): value is MigrationFieldTarget {
	return MIGRATION_FIELD_TARGETS.some((item) => item.target === value);
}

export interface MigrationColumnMapperStepProps {
	upload: UploadResponse | null;
	mapping: MapResponse | null;
	busy: boolean;
	allowLlm: boolean;
	onAllowLlmChange: (value: boolean) => void;
	onDryRun: () => void;
	onLiveRun: () => void;
	onRestart: () => void;
	csvHeaders: string[];
	columnMap: Record<string, MigrationFieldTarget>;
	onColumnTargetChange: (header: string, target: MigrationFieldTarget) => void;
}

export function MigrationColumnMapperStep({
	upload,
	mapping,
	busy,
	allowLlm,
	onAllowLlmChange,
	onDryRun,
	onLiveRun,
	onRestart,
	csvHeaders,
	columnMap,
	onColumnTargetChange,
}: MigrationColumnMapperStepProps) {
	return (
		<div className="space-y-4" data-testid="migration-column-mapper-step">
			{csvHeaders.length > 0 && (
				<div
					className="p-4 rounded-2xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
					data-testid="interactive-csv-column-mapper"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h4 className="m-0 text-sm font-bold text-[var(--ink)]">
								Сопоставление колонок таблицы с карточкой пациента
							</h4>
							<p className="m-0 text-xs text-[var(--muted)]">
								Проверьте привязку колонок ФИО, телефонов (+7), балансов и истории приёмов перед импортом
							</p>
						</div>
						<span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
							Колонок: {csvHeaders.length}
						</span>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
						{csvHeaders.map((header) => {
							const currentTarget = columnMap[header] ?? "ignore";
							return (
								<div
									key={header}
									className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-1.5"
								>
									<DenteSelect
										label={header}
										value={currentTarget}
										onChange={(val) => {
											if (isMigrationFieldTarget(val)) {
												onColumnTargetChange(header, val);
											}
										}}
										testId={`column-map-select-${header}`}
										options={MIGRATION_FIELD_TARGETS.map((item) => ({
											value: item.target,
											label: `${item.label}${item.required ? " *" : ""}`,
										}))}
									/>
								</div>
							);
						})}
					</div>
				</div>
			)}

			{upload !== null && (
				<MigrationMappingPanel
					upload={upload}
					mapping={mapping}
					busy={busy}
					allowLlm={allowLlm}
					onAllowLlmChange={onAllowLlmChange}
					onDryRun={onDryRun}
					onLiveRun={onLiveRun}
					onRestart={onRestart}
				/>
			)}
		</div>
	);
}
