import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Layers } from "lucide-react";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export const DENTE_OFFLINE_CONFLICT_DIALOG_EVENT = "dente:open-offline-conflict-dialog";

export type OfflineConflictChoice = "keep_local" | "keep_server" | "combine_both";

export interface OfflineAutoMergedSummaryItem {
	readonly id: string;
	readonly label: string;
	readonly summary: string;
}

export interface OfflineConflictEntry {
	readonly id: string;
	readonly categoryLabel: string;
	readonly fieldLabel: string;
	readonly localValue: string;
	readonly serverValue: string;
	readonly serverUpdatedAtLabel?: string | undefined;
	readonly combinedPreview?: string | undefined;
	readonly allowCombine?: boolean | undefined;
	readonly defaultChoice?: OfflineConflictChoice | undefined;
}

export interface OfflineConflictResolutionSelection {
	readonly conflictId: string;
	readonly choice: OfflineConflictChoice;
	readonly resolvedValue: string;
}

export interface OfflineConflictDialogEventDetail {
	readonly patientName?: string | undefined;
	readonly autoMergedItems: readonly OfflineAutoMergedSummaryItem[];
	readonly conflicts: readonly OfflineConflictEntry[];
	readonly onResolved?: ((resolutions: readonly OfflineConflictResolutionSelection[]) => void) | undefined;
}

export interface OfflineConflictResolutionDialogProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly patientName?: string | undefined;
	readonly autoMergedItems: readonly OfflineAutoMergedSummaryItem[];
	readonly conflicts: readonly OfflineConflictEntry[];
	readonly initialChoices?: Readonly<Record<string, OfflineConflictChoice>> | undefined;
	readonly onConfirm: (resolutions: readonly OfflineConflictResolutionSelection[]) => void;
	readonly saving?: boolean | undefined;
	readonly testId?: string | undefined;
}

const RU_PLURAL_RULES = new Intl.PluralRules("ru");

export function formatConflictCountPhraseRu(count: number): string {
	const safeCount = Math.max(0, Math.floor(count));
	if (safeCount === 0) {
		return "Все изменения объединены автоматически.";
	}
	const form = RU_PLURAL_RULES.select(safeCount);
	const noun = form === "one" ? "пункт" : form === "few" ? "пункта" : "пунктов";
	return `Непересекающиеся изменения уже объединены. Уточните ${safeCount} ${noun}:`;
}

export function createInitialConflictChoices(
	conflicts: readonly OfflineConflictEntry[],
	overrides?: Readonly<Record<string, OfflineConflictChoice>>,
): Record<string, OfflineConflictChoice> {
	const next: Record<string, OfflineConflictChoice> = {};
	for (const item of conflicts) {
		const override = overrides?.[item.id];
		if (override) {
			next[item.id] = override;
		} else if (item.defaultChoice) {
			next[item.id] = item.defaultChoice;
		} else {
			next[item.id] = "keep_local";
		}
	}
	return next;
}

export function selectConflictChoice(
	current: Readonly<Record<string, OfflineConflictChoice>>,
	conflictId: string,
	choice: OfflineConflictChoice,
): Record<string, OfflineConflictChoice> {
	return {
		...current,
		[conflictId]: choice,
	};
}

export function resolveConflictEntryValue(
	entry: OfflineConflictEntry,
	choice: OfflineConflictChoice,
): string {
	if (choice === "keep_server") {
		return entry.serverValue;
	}
	if (choice === "combine_both") {
		if (entry.combinedPreview && entry.combinedPreview.trim().length > 0) {
			return entry.combinedPreview;
		}
		const stamp = entry.serverUpdatedAtLabel?.trim();
		const divider = stamp ? `[Дополнение · ${stamp}]` : "[Дополнение]";
		return `${entry.serverValue.trim()}\n${divider}\n${entry.localValue.trim()}`.trim();
	}
	return entry.localValue;
}

export function buildOfflineConflictResolutions(
	conflicts: readonly OfflineConflictEntry[],
	choices: Readonly<Record<string, OfflineConflictChoice>>,
): OfflineConflictResolutionSelection[] {
	return conflicts.map((entry) => {
		const choice = choices[entry.id] ?? entry.defaultChoice ?? "keep_local";
		return {
			conflictId: entry.id,
			choice,
			resolvedValue: resolveConflictEntryValue(entry, choice),
		};
	});
}

/**
 * Calm clinical conflict resolution dialog (Max Modal Depth = 1, single Primary CTA never disabled).
 * Structured into clear spatial zones with generous 8px-grid breathing room and plain Russian clinical copy.
 */
export const OfflineConflictResolutionDialog: React.FC<OfflineConflictResolutionDialogProps> = ({
	open,
	onClose,
	patientName,
	autoMergedItems,
	conflicts,
	initialChoices,
	onConfirm,
	saving = false,
	testId = "offline-conflict-resolution-dialog",
}) => {
	const conflictSignature = useMemo(
		() => conflicts.map((c) => c.id).join("|"),
		[conflicts],
	);

	const [choices, setChoices] = useState<Record<string, OfflineConflictChoice>>(() =>
		createInitialConflictChoices(conflicts, initialChoices),
	);
	const [mobileAutoMergedExpanded, setMobileAutoMergedExpanded] = useState(false);

	useEffect(() => {
		setChoices(createInitialConflictChoices(conflicts, initialChoices));
		setMobileAutoMergedExpanded(false);
	}, [open, conflictSignature, conflicts, initialChoices]);

	const handleSelectChoice = useCallback(
		(conflictId: string, choice: OfflineConflictChoice) => {
			setChoices((prev) => selectConflictChoice(prev, conflictId, choice));
		},
		[],
	);

	const handleClose = useCallback(() => {
		setChoices(createInitialConflictChoices(conflicts, initialChoices));
		setMobileAutoMergedExpanded(false);
		onClose();
	}, [conflicts, initialChoices, onClose]);

	const handleConfirm = useCallback(() => {
		const resolved = buildOfflineConflictResolutions(conflicts, choices);
		onConfirm(resolved);
	}, [conflicts, choices, onConfirm]);

	const subtitle = useMemo(() => {
		const basePhrase = formatConflictCountPhraseRu(conflicts.length);
		return patientName ? `${patientName} · ${basePhrase}` : basePhrase;
	}, [conflicts.length, patientName]);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleClose}
			title="Пока не было интернета, карту обновили с другого компьютера"
			mobileTitle="Карту обновили с другого ПК"
			subtitle={subtitle}
			size="lg"
			initialFocus="surface"
			testId={testId}
			cancelLabel="Отмена"
			footer={
				<div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
					<DenteButton
						variant="secondary"
						size="md"
						className="max-sm:w-full"
						onClick={handleClose}
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy={true}
						loading={saving}
						className="max-sm:w-full"
						leftIcon={<Check className="w-4 h-4 shrink-0" />}
						onClick={handleConfirm}
						data-testid={`${testId}-confirm-btn`}
					>
						Применить и сохранить
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-5 pb-2">
				{/* Zone 1: Already auto-merged safe changes (compact collapsible strip on mobile so first conflict fits above footer) */}
				{autoMergedItems.length > 0 ? (
					<section
						aria-label="Автоматически объединённые изменения"
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 md:p-4 space-y-3"
					>
						<div className="flex items-center justify-between gap-3">
							<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)] min-w-0">
								<CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--ok-fg)]" />
								<span>Уже объединено без потерь</span>
							</div>
							<div className="flex items-center gap-2 shrink-0">
								<DenteBadge tone="success">{autoMergedItems.length}</DenteBadge>
								<DenteButton
									variant="ghost"
									size="sm"
									className="md:hidden"
									aria-expanded={mobileAutoMergedExpanded}
									aria-label={
										mobileAutoMergedExpanded
											? "Свернуть объединённые изменения"
											: "Показать объединённые изменения"
									}
									onClick={() => setMobileAutoMergedExpanded((v) => !v)}
									rightIcon={
										<ChevronDown
											className={`w-4 h-4 shrink-0 transition-transform ${
												mobileAutoMergedExpanded ? "rotate-180" : ""
											}`}
										/>
									}
								>
									{mobileAutoMergedExpanded ? "Скрыть" : "Показать"}
								</DenteButton>
							</div>
						</div>
						<ul
							className={[
								"m-0 pl-0 list-none space-y-2.5 pt-2.5 border-t border-[var(--line)]",
								mobileAutoMergedExpanded ? "block" : "hidden md:block",
							].join(" ")}
						>
							{autoMergedItems.map((item) => (
								<li
									key={item.id}
									className="flex flex-wrap items-baseline justify-between gap-2 text-xs leading-5 text-[var(--ink-2)]"
								>
									<span className="font-medium text-[var(--ink)]">{item.label}</span>
									<span className="text-[var(--ink-muted)]">{item.summary}</span>
								</li>
							))}
						</ul>
					</section>
				) : null}

				{/* Zone 2: Conflicting clinical items requiring doctor selection */}
				{conflicts.length > 0 ? (
					<section aria-label="Пункты для уточнения" className="space-y-4">
						<div className="flex items-center justify-between gap-2">
							<h3 className="m-0 text-xs font-semibold text-[var(--ink-muted)]">
								Пункты, требующие вашего выбора
							</h3>
							<DenteBadge tone="warning">{conflicts.length}</DenteBadge>
						</div>

						<div className="space-y-4">
							{conflicts.map((entry) => {
								const activeChoice = choices[entry.id] ?? entry.defaultChoice ?? "keep_local";
								const canCombine = entry.allowCombine !== false;
								const remoteTimeSuffix = entry.serverUpdatedAtLabel
									? ` (${entry.serverUpdatedAtLabel})`
									: "";

								return (
									<article
										key={entry.id}
										data-testid={`${testId}-item-${entry.id}`}
										className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 space-y-4"
									>
										<div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[var(--line)]">
											<div className="flex items-center gap-2 min-w-0">
												<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--warn-fg)]" />
												<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">
													{entry.fieldLabel}
												</h4>
											</div>
											<DenteBadge tone="neutral">{entry.categoryLabel}</DenteBadge>
										</div>

										<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
											<div
												className={[
													"rounded-lg border p-3.5 space-y-2 transition-colors",
													activeChoice === "keep_local"
														? "border-[var(--primary)] bg-[var(--teal-surface)]"
														: "border-[var(--line)] bg-[var(--paper-soft)]",
												].join(" ")}
											>
												<div className="text-xs font-medium text-[var(--ink-muted)]">
													Ваша запись
												</div>
												<div className="text-sm leading-5 text-[var(--ink)] whitespace-pre-wrap break-words">
													{entry.localValue || "Не указано"}
												</div>
											</div>

											<div
												className={[
													"rounded-lg border p-3.5 space-y-2 transition-colors",
													activeChoice === "keep_server"
														? "border-[var(--primary)] bg-[var(--teal-surface)]"
														: "border-[var(--line)] bg-[var(--paper-soft)]",
												].join(" ")}
											>
												<div className="text-xs font-medium text-[var(--ink-muted)]">
													Запись с другого ПК{remoteTimeSuffix}
												</div>
												<div className="text-sm leading-5 text-[var(--ink)] whitespace-pre-wrap break-words">
													{entry.serverValue || "Не указано"}
												</div>
											</div>
										</div>

										{activeChoice === "combine_both" && canCombine ? (
											<div className="rounded-lg border border-[var(--primary)] bg-[var(--teal-surface)] p-3.5 space-y-2">
												<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]">
													<Layers className="w-3.5 h-3.5 shrink-0" />
													<span>Итог после объединения</span>
												</div>
												<div className="text-sm leading-5 text-[var(--ink)] whitespace-pre-wrap break-words">
													{resolveConflictEntryValue(entry, "combine_both")}
												</div>
											</div>
										) : null}

										<div
											role="group"
											aria-label={`Выбор версии для поля ${entry.fieldLabel}`}
											className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-[var(--line)]"
										>
											<DenteButton
												variant="secondary"
												size="sm"
												multiline={true}
												aria-pressed={activeChoice === "keep_local"}
												leftIcon={
													activeChoice === "keep_local" ? (
														<Check className="w-3.5 h-3.5 shrink-0" />
													) : undefined
												}
												className={
													activeChoice === "keep_local"
														? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--accent-text)] font-semibold"
														: ""
												}
												onClick={() => handleSelectChoice(entry.id, "keep_local")}
												data-testid={`${testId}-choice-local-${entry.id}`}
											>
												Оставить мою запись
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="sm"
												multiline={true}
												aria-pressed={activeChoice === "keep_server"}
												leftIcon={
													activeChoice === "keep_server" ? (
														<Check className="w-3.5 h-3.5 shrink-0" />
													) : undefined
												}
												className={
													activeChoice === "keep_server"
														? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--accent-text)] font-semibold"
														: ""
												}
												onClick={() => handleSelectChoice(entry.id, "keep_server")}
												data-testid={`${testId}-choice-server-${entry.id}`}
											>
												Оставить запись с другого ПК
											</DenteButton>

											{canCombine ? (
												<DenteButton
													variant="secondary"
													size="sm"
													multiline={true}
													aria-pressed={activeChoice === "combine_both"}
													leftIcon={
														activeChoice === "combine_both" ? (
															<Check className="w-3.5 h-3.5 shrink-0" />
														) : undefined
													}
													className={
														activeChoice === "combine_both"
															? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--accent-text)] font-semibold"
															: ""
													}
													onClick={() => handleSelectChoice(entry.id, "combine_both")}
													data-testid={`${testId}-choice-combine-${entry.id}`}
												>
													Объединить обе
												</DenteButton>
											) : null}
										</div>
									</article>
								);
							})}
						</div>
					</section>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
