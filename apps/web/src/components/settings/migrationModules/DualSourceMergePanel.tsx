/**
 * apps/web/src/components/settings/migrationModules/DualSourceMergePanel.tsx
 *
 * Объединение основной базы с дополнительной CRM, 1С или прайсом
 * с защитой семейных номеров и передачей спорных общих телефонов на ручной разбор.
 */

import type {
	MigrationBundleSummary,
	MigrationSourceBundleRole,
	MigrationSourceMergeSummary,
} from "@dental/shared";
import { GitMerge, Users } from "lucide-react";
import React, { useMemo, useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
	type DenteSelectOption,
} from "../../ui";

export interface DualSourceMergePanelProps {
	readonly secondaryBundles: readonly MigrationBundleSummary[];
	readonly summary: MigrationSourceMergeSummary | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly onRunMerge: (params: {
		secondaryBundleId: string;
		secondarySourceType: MigrationSourceBundleRole;
		familyBirthYearDiff: number;
	}) => void;
	readonly onOpenQuarantine?: (() => void) | undefined;
}

const SOURCE_ROLE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "secondary_crm", label: "Доп. CRM (звонки и запись)" },
	{ value: "accounting_1c", label: "База 1С (оплаты и остатки)" },
	{ value: "excel_pricelist", label: "Прайс-лист из таблицы" },
	{ value: "primary_mis", label: "Архив медкарт" },
];

function isSourceRole(value: string): value is MigrationSourceBundleRole {
	return (
		value === "primary_mis" ||
		value === "secondary_crm" ||
		value === "excel_pricelist" ||
		value === "accounting_1c"
	);
}

export const DualSourceMergePanel: React.FC<DualSourceMergePanelProps> = ({
	secondaryBundles,
	summary,
	loading,
	error,
	onRunMerge,
	onOpenQuarantine,
}) => {
	const [selectedBundleId, setSelectedBundleId] = useState<string>("");
	const [sourceRole, setSourceRole] = useState<MigrationSourceBundleRole>("secondary_crm");
	const [familyYearDiffText, setFamilyYearDiffText] = useState<string>("15");

	const bundleOptions: readonly DenteSelectOption[] = useMemo(
		() =>
			secondaryBundles.map((bundle) => {
				const tableCount = bundle.fkGraph?.topologicalOrder.length ?? 0;
				const labelBase =
					bundle.title || bundle.detectedVendorCode || "Загруженная база";
				return {
					value: bundle.id,
					label: labelBase,
					...(tableCount > 0 ? { description: `Таблиц: ${tableCount}` } : {}),
				};
			}),
		[secondaryBundles],
	);

	const activeBundleId =
		selectedBundleId && secondaryBundles.some((b) => b.id === selectedBundleId)
			? selectedBundleId
			: (secondaryBundles[0]?.id ?? "");

	const parsedDiff = Number.parseInt(familyYearDiffText, 10);
	const clampedDiff = Number.isFinite(parsedDiff)
		? Math.min(40, Math.max(10, parsedDiff))
		: 15;

	const manualReviewNeededCount = summary
		? summary.sharedPhoneQuarantinedCount + summary.queuedForManualReviewCount
		: 0;

	return (
		<DenteCard
			title="Объединение со второй базой и общие семейные номера"
			subtitle="Сопоставление пациентов с дополнительной CRM или 1С без склейки разных членов семьи с одним номером"
		>
			<div className="space-y-3" data-testid="m7-dual-source-merge-panel">
				{summary && (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--paper-soft)] px-3 py-2">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							Результат объединения баз
						</span>
						<DenteBadge
							tone={summary.status === "completed" ? "success" : "warning"}
						>
							{summary.status === "completed"
								? "Базы объединены"
								: "Есть записи для проверки"}
						</DenteBadge>
					</div>
				)}
				{error && <DenteStatusBanner tone="warning" message={error} />}

				{secondaryBundles.length === 0 ? (
					<div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)] p-3.5 flex items-start gap-2.5 text-xs text-[var(--muted)]">
						<Users className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
						<span>
							Для склейки с другой системой сначала загрузите второй пакет выгрузки (например, из старой CRM или 1С). Одиночный перенос работает без объединения.
						</span>
					</div>
				) : (
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
						<DenteSelect
							label="Второй источник данных"
							options={bundleOptions}
							value={activeBundleId}
							onChange={(val) => setSelectedBundleId(val)}
							testId="m7-merge-secondary-bundle-select"
						/>
						<DenteSelect
							label="Роль второй базы"
							options={SOURCE_ROLE_OPTIONS}
							value={sourceRole}
							onChange={(val) => {
								if (isSourceRole(val)) setSourceRole(val);
							}}
							testId="m7-merge-role-select"
						/>
						<DenteInput
							label="Порог разницы возраста для семьи (лет)"
							type="number"
							min={10}
							max={40}
							value={familyYearDiffText}
							onChange={(e) => setFamilyYearDiffText(e.target.value)}
							data-testid="m7-merge-family-diff-input"
						/>
					</div>
				)}

				{secondaryBundles.length > 0 && (
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							variant="secondary"
							size="sm"
							leftIcon={<GitMerge className="w-3.5 h-3.5" />}
							loading={loading}
							disabled={!activeBundleId}
							onClick={() => {
								if (!activeBundleId) return;
								onRunMerge({
									secondaryBundleId: activeBundleId,
									secondarySourceType: sourceRole,
									familyBirthYearDiff: clampedDiff,
								});
							}}
							data-testid="m7-run-dual-merge-btn"
						>
							Объединить базы
						</DenteButton>
					</div>
				)}

				{summary && (
					<div className="space-y-2.5" data-testid="m7-merge-summary-grid">
						<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									Совпало по телефону
								</div>
								<div className="text-base font-bold text-[var(--ink)] tabular-nums">
									{summary.matchedExactPhoneCount}
								</div>
							</div>
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									Совпало по ФИО и дате
								</div>
								<div className="text-base font-bold text-[var(--ink)] tabular-nums">
									{summary.matchedFuzzyNameBirthdateCount}
								</div>
							</div>
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									Семейных номеров защищено
								</div>
								<div className="text-base font-bold text-[var(--primary-text)] tabular-nums">
									{summary.familyCollisionGuardedCount}
								</div>
							</div>
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									Общих номеров в карантине
								</div>
								<div className="text-base font-bold text-[var(--warn-fg)] tabular-nums">
									{summary.sharedPhoneQuarantinedCount}
								</div>
							</div>
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									На ручном разборе
								</div>
								<div className="text-base font-bold text-[var(--warn-fg)] tabular-nums">
									{summary.queuedForManualReviewCount}
								</div>
							</div>
							<div className="rounded-lg bg-[var(--paper-soft)] px-3 py-2">
								<div className="text-[11px] text-[var(--muted)]">
									Создано новых карт
								</div>
								<div className="text-base font-bold text-[var(--ink)] tabular-nums">
									{summary.newPatientsCreatedCount}
								</div>
							</div>
						</div>

						{manualReviewNeededCount > 0 && (
							<DenteStatusBanner
								tone="warning"
								message={`Найдено спорных совпадений с общим номером: ${manualReviewNeededCount}`}
								detail="Такие записи не склеиваются автоматически, чтобы не смешать карточки родственников."
								actionLabel={
									onOpenQuarantine ? "Разобрать общие номера" : undefined
								}
								onAction={onOpenQuarantine}
							/>
						)}
					</div>
				)}
			</div>
		</DenteCard>
	);
};

export default DualSourceMergePanel;
