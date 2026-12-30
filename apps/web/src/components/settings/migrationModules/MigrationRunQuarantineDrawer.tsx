/**
 * apps/web/src/components/settings/migrationModules/MigrationRunQuarantineDrawer.tsx
 *
 * Drawer showing rows requiring review for a historical migration run
 * (GET /api/migration/runs/:runId/quarantine) with honest loading, 404,
 * error/retry, empty, real CSV export (escapeCsvCell SSOT), optional handoff
 * to the interactive bundle resolver, and severity-differentiated badges/icons.
 */

import {
	type MigrationQuarantineItem,
	type MigrationRunSummary,
	escapeCsvCell,
	formatShortEntityCode,
	migrationQuarantineReasonTitles,
} from "@dental/shared";
import { CheckCircle2, Download, FileWarning, Wrench } from "lucide-react";
import React, { useMemo, useState } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { triggerBrowserBlobDownload } from "../../../services/settingsApi";
import {
	DenteBadge,
	DenteButton,
	DenteDrawer,
	DenteEmptyState,
	DenteSkeleton,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import {
	humanizeQuarantineCopy,
	labelForQuarantineRowStatus,
	toneForQuarantineRowStatus,
} from "./migrationWizardLabels";
import { labelForBundleEntity } from "./migrationWizardTypes";

export interface MigrationRunQuarantineDrawerProps {
	readonly open: boolean;
	readonly run: MigrationRunSummary | null;
	readonly items: readonly MigrationQuarantineItem[];
	readonly cursor: string | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly isNotFound: boolean;
	readonly onClose: () => void;
	readonly onRetry: () => void;
	readonly onLoadMore: () => void;
	readonly onOpenInteractiveResolver?: (() => void) | undefined;
}

export function buildQuarantineCsv(
	items: readonly MigrationQuarantineItem[],
	opts?: { readonly readOnly?: boolean | undefined },
): string {
	const header = [
		"Раздел",
		"Строка",
		"Статус",
		"Причина",
		"Описание",
		"Подсказка",
	]
		.map((cell) => escapeCsvCell(cell, { delimiter: ";" }))
		.join(";");

	const lines = items.map((item) =>
		[
			labelForBundleEntity(item.entityKind),
			item.sourceRowNumber ?? "",
			labelForQuarantineRowStatus(item),
			migrationQuarantineReasonTitles[item.reason],
			humanizeQuarantineCopy(item.message, opts),
			item.suggestedFix ? humanizeQuarantineCopy(item.suggestedFix, opts) : "",
		]
			.map((cell) => escapeCsvCell(cell, { delimiter: ";" }))
			.join(";"),
	);

	return `\uFEFF${[header, ...lines].join("\r\n")}`;
}

export function MigrationRunQuarantineDrawer({
	open,
	run,
	items,
	cursor,
	loading,
	error,
	isNotFound,
	onClose,
	onRetry,
	onLoadMore,
	onOpenInteractiveResolver,
}: MigrationRunQuarantineDrawerProps): React.ReactElement {
	const [exportError, setExportError] = useState<string | null>(null);
	const isReadOnly = !onOpenInteractiveResolver;

	const { blockingOpenCount, warningOpenCount } = useMemo(() => {
		let blocking = 0;
		let warning = 0;
		for (const item of items) {
			if (item.resolution !== "open") continue;
			if (item.blocking) blocking += 1;
			else warning += 1;
		}
		return { blockingOpenCount: blocking, warningOpenCount: warning };
	}, [items]);

	const handleDownloadCsv = async () => {
		if (items.length === 0) return;
		setExportError(null);
		try {
			const csv = buildQuarantineCsv(items, { readOnly: isReadOnly });
			const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
			const suffix = run ? formatShortEntityCode(run.runId, 8) || "export" : "export";
			await triggerBrowserBlobDownload(blob, `stroki-proverki-${suffix}.csv`);
		} catch (err: unknown) {
			clientLogger.warn("[MigrationRunQuarantineDrawer] CSV export failed:", err);
			setExportError("Не удалось сохранить файл. Попробуйте ещё раз.");
		}
	};

	const columns: Array<DenteVirtualColumn<MigrationQuarantineItem>> = useMemo(
		() => [
			{
				key: "entity",
				header: "Раздел",
				widthClass: "w-[132px]",
				render: (item) => {
					const showSourceTable =
						Boolean(item.sourceTable) && item.sourceTable !== run?.sourceName;
					return (
						<div className="min-w-0">
							<div className="font-medium text-[var(--ink)]">
								{labelForBundleEntity(item.entityKind)}
							</div>
							{showSourceTable && (
								<div className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
									{item.sourceTable}
								</div>
							)}
						</div>
					);
				},
			},
			{
				key: "row",
				header: "Строка",
				align: "right",
				widthClass: "w-[68px]",
				render: (item) => (
					<span className="tabular-nums text-xs text-[var(--ink-2)]">
						{item.sourceRowNumber !== null ? item.sourceRowNumber : "—"}
					</span>
				),
			},
			{
				key: "reason",
				header: "Причина",
				render: (item) => (
					<div className="space-y-0.5 min-w-0">
						<div className="text-xs font-medium text-[var(--ink)]">
							{migrationQuarantineReasonTitles[item.reason]}
						</div>
						<div className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
							{humanizeQuarantineCopy(item.message, { readOnly: isReadOnly })}
						</div>
						{item.suggestedFix && (
							<div className="text-xs text-[var(--ink-2)] [overflow-wrap:anywhere]">
								{`Подсказка: ${humanizeQuarantineCopy(item.suggestedFix, { readOnly: isReadOnly })}`}
							</div>
						)}
					</div>
				),
			},
			{
				key: "status",
				header: "Статус",
				align: "right",
				widthClass: "w-[146px]",
				render: (item) => (
					<DenteBadge tone={toneForQuarantineRowStatus(item)}>
						{labelForQuarantineRowStatus(item)}
					</DenteBadge>
				),
			},
		],
		[isReadOnly, run?.sourceName],
	);

	const subtitle = (() => {
		if (!run) return "Строки переноса";
		if (loading && items.length === 0) {
			return run.quarantinedRows > 0
				? `К правке: ${run.quarantinedRows}`
				: "Загружаем список";
		}
		if (blockingOpenCount > 0 && warningOpenCount > 0) {
			return `Не перенесено: ${blockingOpenCount} · С замечанием: ${warningOpenCount}`;
		}
		if (blockingOpenCount > 0) {
			return `Не перенесено: ${blockingOpenCount}`;
		}
		if (warningOpenCount > 0) {
			return `С замечанием: ${warningOpenCount}`;
		}
		return `Записей: ${items.length}`;
	})();

	const hasFooterActions =
		items.length > 0 || Boolean(cursor) || Boolean(onOpenInteractiveResolver);

	return (
		<DenteDrawer
			open={open}
			onClose={onClose}
			title="Строки, требующие проверки"
			subtitle={subtitle}
			panelClassName="w-[620px] max-w-[100vw]"
			testId="migration-run-quarantine-drawer"
			footer={
				hasFooterActions ? (
					<div className="flex flex-wrap items-center justify-end gap-2 w-full max-md:flex-col-reverse max-md:items-stretch">
						{cursor && (
							<DenteButton
								variant="ghost"
								size="md"
								loading={loading}
								onClick={onLoadMore}
								className="max-md:w-full"
							>
								Показать ещё
							</DenteButton>
						)}
						{items.length > 0 && (
							<DenteButton
								variant="secondary"
								size="md"
								leftIcon={<Download className="w-4 h-4" />}
								onClick={() => void handleDownloadCsv()}
								className="max-md:w-full"
								data-testid="migration-quarantine-export-csv-btn"
							>
								Скачать список (CSV)
							</DenteButton>
						)}
						{onOpenInteractiveResolver && (
							<DenteButton
								variant="primary"
								size="md"
								clinicalAutonomy
								leftIcon={<Wrench className="w-4 h-4" />}
								onClick={onOpenInteractiveResolver}
								className="max-md:w-full"
								data-testid="migration-quarantine-open-resolver-btn"
							>
								Исправить записи
							</DenteButton>
						)}
					</div>
				) : undefined
			}
		>
			<div className="space-y-3" data-testid="migration-run-quarantine-content">
				{run && (
					<div className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
						{`Источник: ${run.sourceName}`}
					</div>
				)}

				<DenteStatusBanner
					visible={Boolean(exportError)}
					tone="warning"
					message={exportError}
					actionLabel="Закрыть"
					onAction={() => setExportError(null)}
				/>

				<DenteStatusBanner
					visible={Boolean(error)}
					tone="warning"
					message={error}
					actionLabel={isNotFound ? undefined : "Повторить"}
					onAction={isNotFound ? undefined : onRetry}
				/>

				{loading && items.length === 0 ? (
					<div className="space-y-2 py-2" aria-label="Загрузка строк на проверку">
						<DenteSkeleton variant="line" className="h-14 w-full" />
						<DenteSkeleton variant="line" className="h-14 w-full" />
						<DenteSkeleton variant="line" className="h-14 w-full" />
					</div>
				) : items.length === 0 && !error ? (
					<DenteEmptyState
						icon={
							<CheckCircle2 className="w-9 h-9 text-[var(--primary-text)]" />
						}
						title="Все строки перенесены без замечаний"
						description="В этом переносе нет записей, требующих ручной проверки."
					/>
				) : items.length > 0 ? (
					<DenteVirtualTable
						rows={items}
						columns={columns}
						getRowKey={(item) => item.id}
						rowHeightPx={96}
						containerHeightPx={Math.min(680, Math.max(460, items.length * 160))}
						ariaLabel="Строки переноса, требующие проверки"
						renderMobileCard={(item) => {
							const showSourceTable =
								Boolean(item.sourceTable) &&
								item.sourceTable !== run?.sourceName;
							const iconToneClass =
								item.resolution !== "open"
									? "text-[var(--muted)]"
									: item.blocking
										? "text-[var(--bad-fg)]"
										: "text-[var(--warn-fg)]";
							return (
								<div className="w-full min-w-0 space-y-1.5 py-1">
									<div className="flex items-start justify-between gap-2">
										<div className="flex items-center gap-1.5 min-w-0">
											<FileWarning className={`w-4 h-4 shrink-0 ${iconToneClass}`} />
											<span className="text-sm font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
												{migrationQuarantineReasonTitles[item.reason]}
											</span>
										</div>
										<DenteBadge tone={toneForQuarantineRowStatus(item)}>
											{labelForQuarantineRowStatus(item)}
										</DenteBadge>
									</div>
									<div className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
										{labelForBundleEntity(item.entityKind)}
										{showSourceTable ? ` · ${item.sourceTable}` : ""}
										{item.sourceRowNumber !== null
											? ` · Строка ${item.sourceRowNumber}`
											: ""}
									</div>
									<div className="text-xs text-[var(--ink-2)] [overflow-wrap:anywhere]">
										{humanizeQuarantineCopy(item.message, {
											readOnly: isReadOnly,
										})}
									</div>
									{item.suggestedFix && (
										<div className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
											{`Подсказка: ${humanizeQuarantineCopy(item.suggestedFix, {
												readOnly: isReadOnly,
											})}`}
										</div>
									)}
								</div>
							);
						}}
					/>
				) : null}
			</div>
		</DenteDrawer>
	);
}
