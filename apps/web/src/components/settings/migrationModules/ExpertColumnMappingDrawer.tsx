/**
 * apps/web/src/components/settings/migrationModules/ExpertColumnMappingDrawer.tsx
 *
 * Экран №2C: Экспертная шторка «Было в старой базе → Станет в DENTE» с живым превью строк.
 */

import type {
	BundleProbeResponse,
	BundleTableMappingOverride,
	MigrationOpeningBalancesPolicy,
	MigrationTargetField,
} from "@dental/shared";
import { ArrowRight } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteDrawer,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import {
	TARGET_FIELD_HUMAN_LABELS,
	labelForBundleEntity,
	labelForTargetField,
} from "./migrationWizardTypes";

export interface ExpertColumnMappingDrawerProps {
	readonly open: boolean;
	readonly probe: BundleProbeResponse | null;
	readonly busy: boolean;
	readonly onClose: () => void;
	readonly onSaveSpec: (input: {
		tableOverrides: BundleTableMappingOverride[];
		openingBalancesPolicy: MigrationOpeningBalancesPolicy;
	}) => void;
}

const TARGET_FIELD_OPTIONS = Object.entries(TARGET_FIELD_HUMAN_LABELS).map(
	([value, label]) => ({
		value,
		label,
	}),
);

const OPENING_BALANCE_OPTIONS = [
	{
		value: "import_as_deposit_and_debt",
		label: "Перенести авансы на депозит и долги в счета",
	},
	{
		value: "notes_only",
		label: "Сохранить остатки только в заметках карты",
	},
	{
		value: "skip_balances",
		label: "Не переносить начальные остатки",
	},
];

function isValidTargetField(value: string): value is MigrationTargetField {
	return value in TARGET_FIELD_HUMAN_LABELS;
}

function isOpeningPolicy(
	value: string,
): value is MigrationOpeningBalancesPolicy {
	return (
		value === "import_as_deposit_and_debt" ||
		value === "notes_only" ||
		value === "skip_balances"
	);
}

export function ExpertColumnMappingDrawer({
	open,
	probe,
	busy,
	onClose,
	onSaveSpec,
}: ExpertColumnMappingDrawerProps): React.ReactElement {
	const [activeSourceKey, setActiveSourceKey] = useState<string>("");
	const [draftOverrides, setDraftOverrides] = useState<
		Record<string, Record<string, MigrationTargetField>>
	>({});
	const [openingPolicy, setOpeningPolicy] =
		useState<MigrationOpeningBalancesPolicy>("import_as_deposit_and_debt");

	// Zero-Leak Draft: reset draft state cleanly on open/close
	useEffect(() => {
		if (!open || !probe) {
			setDraftOverrides({});
			return;
		}
		setActiveSourceKey(probe.sourcesPreview[0]?.sourceKey ?? "");
		setOpeningPolicy(
			probe.spec.openingBalancesPolicy ?? "import_as_deposit_and_debt",
		);
		const initial: Record<string, Record<string, MigrationTargetField>> = {};
		for (const src of probe.sourcesPreview) {
			const map: Record<string, MigrationTargetField> = {};
			for (const col of src.columns) {
				map[col.sourceColumn] = col.targetField;
			}
			const saved = probe.spec.tableOverrides?.find(
				(o) => o.sourceKey === src.sourceKey,
			);
			if (saved) {
				for (const item of saved.columns) {
					map[item.sourceColumn] = item.targetField;
				}
			}
			initial[src.sourceKey] = map;
		}
		setDraftOverrides(initial);
	}, [open, probe]);

	const activeSource = useMemo(() => {
		if (!probe) return null;
		return (
			probe.sourcesPreview.find((s) => s.sourceKey === activeSourceKey) ??
			probe.sourcesPreview[0] ??
			null
		);
	}, [activeSourceKey, probe]);

	const tableSelectOptions = useMemo(() => {
		if (!probe) return [];
		return probe.sourcesPreview.map((src) => ({
			value: src.sourceKey,
			label: `${src.sourceKey} — ${labelForBundleEntity(src.detectedEntityKind)} (${src.estimatedRows})`,
		}));
	}, [probe]);

	const previewColumns: Array<DenteVirtualColumn<Record<string, string>>> =
		useMemo(() => {
			if (!activeSource) return [];
			return activeSource.columns.slice(0, 4).map((col) => ({
				key: col.sourceColumn,
				header: col.sourceColumn,
				render: (row) => (
					<span className="text-xs text-[var(--ink-2)] break-words">
						{row[col.sourceColumn] || "—"}
					</span>
				),
			}));
		}, [activeSource]);

	const handleSave = () => {
		if (!probe) return;
		const tableOverrides: BundleTableMappingOverride[] =
			probe.sourcesPreview.map((src) => {
				const map = draftOverrides[src.sourceKey] ?? {};
				return {
					sourceKey: src.sourceKey,
					entityKind: src.detectedEntityKind,
					columns: Object.entries(map).map(([sourceColumn, targetField]) => ({
						sourceColumn,
						targetField,
					})),
				};
			});
		onSaveSpec({
			tableOverrides,
			openingBalancesPolicy: openingPolicy,
		});
	};

	const activeColMap = activeSource
		? (draftOverrides[activeSource.sourceKey] ?? {})
		: {};

	return (
		<DenteDrawer
			open={open}
			onClose={onClose}
			title="Настройка соответствия полей"
			subtitle="Было в старой базе → Станет в DENTE"
			widthPx={560}
			testId="m5-expert-mapping-drawer"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton variant="ghost" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						loading={busy}
						onClick={handleSave}
					>
						Сохранить настройки
					</DenteButton>
				</div>
			}
		>
			{!probe || !activeSource ? (
				<p className="text-sm text-[var(--muted)]">
					Сначала выберите файлы или подключите базу для разбора колонок.
				</p>
			) : (
				<div className="space-y-4">
					{tableSelectOptions.length > 1 && (
						<DenteSelect
							label="Таблица из выгрузки"
							options={tableSelectOptions}
							value={activeSource.sourceKey}
							onChange={(val) => setActiveSourceKey(val)}
						/>
					)}

					<DenteSelect
						label="Авансы и задолженности пациентов"
						options={OPENING_BALANCE_OPTIONS}
						value={openingPolicy}
						onChange={(val) => {
							if (isOpeningPolicy(val)) setOpeningPolicy(val);
						}}
					/>

					<div className="space-y-2">
						<div className="text-xs font-semibold text-[var(--muted)]">
							Соответствие колонок ({activeSource.columns.length})
						</div>
						<div className="space-y-2">
							{activeSource.columns.map((col) => {
								const selectedTarget =
									activeColMap[col.sourceColumn] ?? col.targetField;
								const confPct = Math.round(col.confidence * 100);
								return (
									<div
										key={col.sourceColumn}
										className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
									>
										<div className="flex items-center justify-between gap-2">
											<div className="flex items-center gap-1.5 min-w-0">
												<span className="text-xs font-semibold text-[var(--ink)] break-all">
													{col.sourceColumn}
												</span>
												<ArrowRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
												<span className="text-xs text-[var(--primary-text)] font-medium truncate">
													{labelForTargetField(selectedTarget)}
												</span>
											</div>
											<DenteBadge
												tone={confPct >= 90 ? "success" : "warning"}
											>
												{confPct}%
											</DenteBadge>
										</div>

										<DenteSelect
											ariaLabel={`Поле DENTE для ${col.sourceColumn}`}
											options={TARGET_FIELD_OPTIONS}
											value={selectedTarget}
											onChange={(nextVal) => {
												if (!isValidTargetField(nextVal)) return;
												setDraftOverrides((prev) => ({
													...prev,
													[activeSource.sourceKey]: {
														...(prev[activeSource.sourceKey] ?? {}),
														[col.sourceColumn]: nextVal,
													},
												}));
											}}
										/>

										{col.sampleValues.length > 0 && (
											<div className="text-[11px] text-[var(--muted)] truncate">
												Примеры: {col.sampleValues.slice(0, 3).join(" · ")}
											</div>
										)}
									</div>
								);
							})}
						</div>
					</div>

					{activeSource.sampleRows.length > 0 && previewColumns.length > 0 && (
						<div className="space-y-1.5">
							<div className="text-xs font-semibold text-[var(--muted)]">
								Первые строки из таблицы
							</div>
							<DenteVirtualTable
								rows={activeSource.sampleRows.slice(0, 10)}
								columns={previewColumns}
								getRowKey={(_, idx) => `${activeSource.sourceKey}-r-${idx}`}
								containerHeightPx={210}
								rowHeightPx={40}
							/>
						</div>
					)}
				</div>
			)}
		</DenteDrawer>
	);
}
