import type {
	PricelistColumnTargetKey,
} from "@dental/shared";
import { AlertTriangle, Layers } from "lucide-react";
import React from "react";
import {
	DenteButton,
	DenteSegmented,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type { PricesMatchingReviewTableProps } from "./types";

export const PricesMatchingReviewTable: React.FC<
	PricesMatchingReviewTableProps
> = ({
	tabularAnalysis,
	availableSheets,
	selectedSheetIndex,
	customMapping,
	collisionStrategy,
	setCollisionStrategy,
	onSheetChange,
	onColumnMappingChange,
}) => {
	return (
		<>
			{/* Header with Vendor Badge */}
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					borderBottom: "1px solid var(--line)",
					paddingBottom: "12px",
					marginBottom: "16px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
					<span className="pricelist-vendor-badge">
						<Layers size={14} />
						Формат: {tabularAnalysis.vendorLabel}
					</span>
					{availableSheets.length > 1 && (
						<DenteSegmented
							size="sm"
							value={String(selectedSheetIndex)}
							onChange={(val) => onSheetChange(Number(val))}
							options={availableSheets.map((sheet, idx) => ({
								value: String(idx),
								label: sheet,
							}))}
							ariaLabel="Выбор листа таблицы"
						/>
					)}
				</div>

				<div style={{ display: "flex", gap: "16px", fontSize: "13px" }}>
					<span>
						Всего строк: <strong>{tabularAnalysis.totalRows}</strong>
					</span>
					<span style={{ color: "var(--teal-text)" }}>
						Корректных: <strong>{tabularAnalysis.validRowsCount}</strong>
					</span>
					{tabularAnalysis.errorRowsCount > 0 && (
						<span style={{ color: "var(--danger-color, #ef4444)" }}>
							С ошибками: <strong>{tabularAnalysis.errorRowsCount}</strong>
						</span>
					)}
				</div>
			</div>

			{/* Collision Strategy Selector */}
			<div className="mb-4">
				<span className="block text-[13px] font-semibold text-[var(--ink)] mb-1.5">
					Стратегия при совпадении с существующим прейскурантом:
				</span>
				<div
					id="collision-strategy-selector"
					className="pricelist-collision-group"
					role="radiogroup"
					aria-label="Стратегия при совпадении с существующим прейскурантом"
				>
					{(
						[
							{
								value: "update_existing",
								title: "Обновить цены существующих",
								desc: "(новые услуги добавляются, найденные по коду или названию обновляют цену)",
							},
							{
								value: "skip_duplicates",
								title: "Пропустить дубликаты",
								desc: "(добавить только новые услуги, не трогая текущие)",
							},
							{
								value: "create_new",
								title: "Создать новые копии",
								desc: "(создать новую позицию для каждой строки файла)",
							},
						] as const
					).map((opt) => {
						const active = collisionStrategy === opt.value;
						return (
							<DenteButton
								key={opt.value}
								type="button"
								variant="secondary"
								multiline
								role="radio"
								aria-checked={active}
								onClick={() => setCollisionStrategy(opt.value)}
								className={`pricelist-collision-option h-auto justify-start text-left ${
									active
										? "border-[var(--primary)] bg-[var(--primary-soft)]/40"
										: "border-[var(--line)]"
								}`}
							>
								<span className="text-xs leading-snug">
									<strong>{opt.title}</strong> {opt.desc}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Column Mapping Selectors & 10-Row Live Preview Table */}
			<div className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">
						Предпросмотр структуры колонок (первые 10 строк)
					</h4>
					<span className="text-xs text-[var(--muted)]">
						Выберите назначение колонок для точного сопоставления
					</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
					{tabularAnalysis.headers.map((hdr, colIdx) => {
						const mappedValue = (() => {
							if (customMapping.titleCol === colIdx) return "title";
							if (customMapping.priceCol === colIdx) return "priceRub";
							if (customMapping.codeCol === colIdx) return "code";
							if (customMapping.order804nCol === colIdx) return "order804nCode";
							if (customMapping.categoryCol === colIdx) return "category";
							if (customMapping.specialtyCol === colIdx) return "specialty";
							if (customMapping.costCol === colIdx) return "costRub";
							if (customMapping.durationCol === colIdx) return "durationMinutes";
							if (customMapping.warrantyCol === colIdx) return "warrantyMonths";
							return "ignore";
						})();
						return (
							<div
								key={`map-${hdr || colIdx}`}
								className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5"
							>
								<div className="text-xs font-semibold text-[var(--ink)] truncate">
									{hdr || `Колонка ${colIdx + 1}`}
								</div>
								<DenteSelect
									ariaLabel={`Назначение колонки ${hdr || colIdx + 1}`}
									value={mappedValue}
									onChange={(val) => {
										const targetMap: Readonly<Record<string, PricelistColumnTargetKey>> = {
											ignore: "ignore",
											title: "title",
											priceRub: "priceRub",
											code: "code",
											order804nCode: "order804nCode",
											category: "category",
											specialty: "specialty",
											costRub: "costRub",
											durationMinutes: "durationMinutes",
											warrantyMonths: "warrantyMonths",
										};
										const matched = targetMap[val];
										if (matched) {
											onColumnMappingChange(matched, colIdx);
										}
									}}
									options={[
										{ value: "ignore", label: "— Не импортировать —" },
										{ value: "title", label: "Наименование услуги (Обязательно)" },
										{ value: "priceRub", label: "Цена услуги в рублях (Обязательно)" },
										{ value: "code", label: "Артикул или код клиники" },
										{ value: "order804nCode", label: "Официальный код услуги (Номенклатура)" },
										{ value: "category", label: "Раздел или группа" },
										{ value: "specialty", label: "Специальность врача" },
										{ value: "costRub", label: "Себестоимость или расход" },
										{ value: "durationMinutes", label: "Длительность (мин)" },
										{ value: "warrantyMonths", label: "Гарантия (мес)" },
									]}
								/>
							</div>
						);
					})}
				</div>

				<DenteVirtualTable
					rows={tabularAnalysis.previewRows}
					getRowKey={(row) => String(row.rowNumber)}
					rowHeightPx={44}
					containerHeightPx={380}
					ariaLabel="Предпросмотр импорта прейскуранта"
					columns={[
						{
							key: "rowNumber",
							header: "№",
							widthClass: "w-12",
							render: (row) => <span className="text-[var(--muted)] font-semibold font-mono">{row.rowNumber}</span>,
						},
						...tabularAnalysis.headers.map<DenteVirtualColumn<(typeof tabularAnalysis.previewRows)[number]>>(
							(hdr, colIdx) => ({
								key: `col-${colIdx}`,
								header: hdr || `Колонка ${colIdx + 1}`,
								render: (row) => (
									<span title={row.rawCells[colIdx] || ""}>
										{row.rawCells[colIdx] || <span className="text-[var(--muted)] italic">—</span>}
									</span>
								),
							}),
						),
					]}
					renderMobileCard={(row) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
							<div className="font-mono font-semibold text-[var(--muted)]">Строка {row.rowNumber}</div>
							{tabularAnalysis.headers.map((hdr, colIdx) => (
								<div key={`mcell-${row.rowNumber}-${colIdx}`} className="flex justify-between gap-2">
									<span className="text-[var(--muted)]">{hdr || `Кол. ${colIdx + 1}`}:</span>
									<span className="font-medium text-[var(--ink)] truncate">{row.rawCells[colIdx] || "—"}</span>
								</div>
							))}
						</div>
					)}
				/>
			</div>

			{/* Actionable Error Box (if any) */}
			{tabularAnalysis.errors.length > 0 && (
				<div className="pricelist-error-box">
					<h4>
						<AlertTriangle size={16} />
						Предупреждения валидации строк ({tabularAnalysis.errors.length})
					</h4>
					<ul className="pricelist-error-list">
						{tabularAnalysis.errors.slice(0, 8).map((err) => (
							<li key={`err-${err.rowNumber}-${err.field}`}>
								<strong>Строка {err.rowNumber}:</strong> {err.message}
								{err.rawCell ? ` ("${err.rawCell}")` : ""}
							</li>
						))}
						{tabularAnalysis.errors.length > 8 && (
							<li>
								...и ещё {tabularAnalysis.errors.length - 8} строк с аналогичными
								замечаниями.
							</li>
						)}
					</ul>
				</div>
			)}
		</>
	);
};
