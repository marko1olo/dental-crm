/**
 * apps/web/src/components/settings/migrationModules/QuarantineResolverDrawer.tsx
 *
 * Шторка разбора спорных записей и расхождений при догрузке изменений.
 */

import type { BundleQuarantineItem } from "@dental/shared";
import { Check, CheckCircle2, Trash2 } from "lucide-react";
import React, { useEffect, useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteDrawer,
	DenteEmptyState,
	DenteInput,
} from "../../ui";
import type { BundleQuarantineResolutionInput } from "./useMigrationWizardController";
import { labelForBundleEntity } from "./migrationWizardTypes";

export interface QuarantineResolverDrawerProps {
	readonly open: boolean;
	readonly items: readonly BundleQuarantineItem[];
	readonly openCount: number;
	readonly nextCursor: string | null;
	readonly busy: boolean;
	readonly onClose: () => void;
	readonly onLoadMore: (cursor: string) => void;
	readonly onResolveBatch: (items: readonly BundleQuarantineResolutionInput[]) => void;
}

export function QuarantineResolverDrawer({
	open,
	items,
	openCount,
	nextCursor,
	busy,
	onClose,
	onLoadMore,
	onResolveBatch,
}: QuarantineResolverDrawerProps): React.ReactElement {
	const [draftFields, setDraftFields] = useState<
		Record<string, Record<string, string>>
	>({});

	// Zero-Leak Draft: clear unsaved inline edits when drawer closes
	useEffect(() => {
		if (!open) {
			setDraftFields({});
		}
	}, [open]);

	const updateFieldValue = (qId: string, fieldKey: string, val: string) => {
		setDraftFields((prev) => ({
			...prev,
			[qId]: {
				...(prev[qId] ?? {}),
				[fieldKey]: val,
			},
		}));
	};

	const patchAllReady = () => {
		const batch: BundleQuarantineResolutionInput[] = [];
		for (const item of items) {
			const patched = draftFields[item.id];
			if (patched && Object.keys(patched).length > 0) {
				batch.push({
					quarantineId: item.id,
					action: "patch_and_retry",
					patchedFields: patched,
				});
			}
		}
		if (batch.length > 0) {
			onResolveBatch(batch);
		}
	};

	const hasAnyDraftPatch = Object.values(draftFields).some(
		(m) => Object.keys(m).length > 0,
	);

	return (
		<DenteDrawer
			open={open}
			onClose={onClose}
			title="Записи, требующие уточнения"
			subtitle={`Открытых записей: ${openCount}`}
			widthPx={540}
			testId="m5-quarantine-drawer"
			footer={
				<div className="flex items-center justify-between gap-2.5 w-full">
					<DenteButton variant="ghost" size="md" onClick={onClose}>
						Закрыть
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						loading={busy}
						leftIcon={<Check className="w-4 h-4" />}
						onClick={patchAllReady}
						disabled={!hasAnyDraftPatch}
					>
						Догрузить исправленные
					</DenteButton>
				</div>
			}
		>
			{items.length === 0 ? (
				<DenteEmptyState
					icon={<CheckCircle2 className="w-10 h-10 text-[var(--primary-text)]" />}
					title="Спорных записей не осталось"
					description="Все строки из старой базы обработаны и учтены в сверке."
				/>
			) : (
				<div className="space-y-3">
					{items.map((item) => {
						const isDeltaConflict = item.fieldPath === "delta_conflict";
						const previewEntries = item.rawPreview
							? Object.entries(item.rawPreview).slice(0, 6)
							: [];
						const defaultEditKey =
							item.fieldPath && !isDeltaConflict
								? item.fieldPath
								: (previewEntries[0]?.[0] ?? "FIO");
						const currentPatchMap = draftFields[item.id] ?? {};
						const currentVal =
							currentPatchMap[defaultEditKey] ??
							(item.rawPreview?.[defaultEditKey] ?? "");

						return (
							<DenteCard
								key={item.id}
								padding="sm"
								title={item.message}
								subtitle={`${labelForBundleEntity(item.entityKind)} · ${item.sourceTable ?? "Таблица"} · Строка #${item.sourceRowNumber ?? "—"}`}
								headerActions={
									<DenteBadge tone={item.blocking ? "danger" : "warning"}>
										{isDeltaConflict
											? "Изменено в обеих базах"
											: item.blocking
												? "Нужно дополнить"
												: "Предупреждение"}
									</DenteBadge>
								}
							>
								<div className="space-y-2.5">
									{item.suggestedFix && (
										<p className="text-xs text-[var(--ink-2)]">
											{item.suggestedFix}
										</p>
									)}

									{previewEntries.length > 0 && (
										<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 text-xs">
											{previewEntries.map(([k, v]) => (
												<div key={k} className="min-w-0 truncate">
													<span className="text-[var(--muted)]">{k}: </span>
													<span className="font-medium text-[var(--ink)]">
														{v || "—"}
													</span>
												</div>
											))}
										</div>
									)}

									{isDeltaConflict ? (
										<div className="flex flex-wrap gap-2 pt-1">
											<DenteButton
												variant="secondary"
												size="sm"
												disabled={busy}
												onClick={() =>
													onResolveBatch([
														{
															quarantineId: item.id,
															action: "keep_dente",
														},
													])
												}
											>
												Оставить версию DENTE
											</DenteButton>
											<DenteButton
												variant="secondary"
												size="sm"
												disabled={busy}
												onClick={() =>
													onResolveBatch([
														{
															quarantineId: item.id,
															action: "accept_source",
														},
													])
												}
											>
												Принять из старой программы
											</DenteButton>
										</div>
									) : (
										<div className="space-y-2 pt-1">
											<DenteInput
												label={`Уточнить поле «${defaultEditKey}»`}
												value={currentVal}
												onChange={(e) =>
													updateFieldValue(
														item.id,
														defaultEditKey,
														e.target.value,
													)
												}
												placeholder="Введите корректное значение"
											/>
											<div className="flex flex-wrap items-center gap-2">
												<DenteButton
													variant="secondary"
													size="sm"
													disabled={busy}
													onClick={() =>
														onResolveBatch([
															{
																quarantineId: item.id,
																action: "patch_and_retry",
																patchedFields: {
																	[defaultEditKey]: currentVal,
																},
															},
														])
													}
												>
													Исправить и перенести
												</DenteButton>
												<DenteButton
													variant="ghost"
													size="sm"
													disabled={busy}
													leftIcon={<Trash2 className="w-3.5 h-3.5" />}
													onClick={() =>
														onResolveBatch([
															{
																quarantineId: item.id,
																action: "discard",
															},
														])
													}
												>
													Пропустить запись
												</DenteButton>
											</div>
										</div>
									)}
								</div>
							</DenteCard>
						);
					})}

					{nextCursor && (
						<div className="pt-2 flex justify-center">
							<DenteButton
								variant="secondary"
								size="sm"
								disabled={busy}
								onClick={() => onLoadMore(nextCursor)}
							>
								Показать ещё записи
							</DenteButton>
						</div>
					)}
				</div>
			)}
		</DenteDrawer>
	);
}
