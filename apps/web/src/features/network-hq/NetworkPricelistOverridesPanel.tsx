/**
 * NetworkPricelistOverridesPanel.tsx — Пакетная настройка локальных цен филиала поверх общего прейскуранта сети.
 *
 * Показывает базовую цену сети и цену филиала с бейджами «Общий прайс» / «Цена филиала»,
 * поддерживает сброс к общему тарифу и пакетное сохранение в одной транзакции (PUT /api/network/pricelist/overrides/:clinicId).
 */

import React, { useMemo, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSkeleton,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../components/ui/index.js";
import type { BranchPriceCatalogEntry } from "./networkHqSchemas.js";
import {
	useNetworkPricelistOverridesQuery,
	useUpsertBranchPriceOverridesMutation,
} from "./useNetworkHqApi.js";

export interface NetworkPricelistOverridesPanelProps {
	readonly clinicId: string;
	readonly branchName: string;
	readonly searchQuery?: string | undefined;
	readonly categoryFilter?: string | undefined;
}

export const NetworkPricelistOverridesPanel: React.FC<
	NetworkPricelistOverridesPanelProps
> = ({ clinicId, branchName, searchQuery = "", categoryFilter = "all" }) => {
	const overridesQuery = useNetworkPricelistOverridesQuery(clinicId, Boolean(clinicId));
	const saveMutation = useUpsertBranchPriceOverridesMutation();

	// Черновики изменённых цен по serviceId: number | null (null = сбросить к общему прайсу)
	const [draftOverrides, setDraftOverrides] = useState<
		Record<string, number | null | undefined>
	>({});
	const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
	const [saveStatusMessage, setSaveStatusMessage] = useState<string | null>(null);

	const entries = overridesQuery.data?.items ?? [];

	const filteredEntries = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return entries.filter((entry) => {
			if (categoryFilter && categoryFilter !== "all" && entry.category !== categoryFilter) {
				return false;
			}
			if (!q) return true;
			return (
				entry.title.toLowerCase().includes(q) ||
				entry.code.toLowerCase().includes(q)
			);
		});
	}, [categoryFilter, entries, searchQuery]);

	const dirtyCount = Object.keys(draftOverrides).length;

	const handlePriceTextChange = (
		entry: BranchPriceCatalogEntry,
		rawValue: string,
	) => {
		setSaveStatusMessage(null);
		setDraftInputs((prev) => ({ ...prev, [entry.serviceId]: rawValue }));
		const normalized = rawValue.replace(/\s+/g, "").replace(",", ".");
		if (normalized === "") {
			setDraftOverrides((prev) => ({ ...prev, [entry.serviceId]: null }));
			return;
		}
		const rublesNum = Number(normalized);
		if (Number.isFinite(rublesNum) && rublesNum >= 0) {
			setDraftOverrides((prev) => ({
				...prev,
				[entry.serviceId]: rublesToKopecks(rublesNum),
			}));
		}
	};

	const handleResetRow = (serviceId: string) => {
		setSaveStatusMessage(null);
		setDraftOverrides((prev) => ({ ...prev, [serviceId]: null }));
		setDraftInputs((prev) => ({ ...prev, [serviceId]: "" }));
	};

	const handleBatchSave = async () => {
		const items = Object.entries(draftOverrides)
			.filter((pair): pair is [string, number | null] => pair[1] !== undefined)
			.map(([serviceId, priceKopecks]) => ({
				serviceId,
				priceKopecks,
			}));
		if (items.length === 0) return;
		const res = await saveMutation.mutateAsync({ clinicId, items });
		setDraftOverrides({});
		setDraftInputs({});
		if (res.status === "synced") {
			setSaveStatusMessage(`Сохранено позиций: ${res.data.upsertedCount}`);
		}
	};

	const columns: DenteVirtualColumn<BranchPriceCatalogEntry>[] = [
		{
			key: "title",
			header: "Услуга",
			widthClass: "min-w-[220px]",
			render: (row) => (
				<div className="min-w-0">
					<div className="text-sm font-medium text-[var(--ink)] truncate">
						{row.title}
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate">
						{row.code} · {row.category}
					</div>
				</div>
			),
		},
		{
			key: "basePrice",
			header: "Общий прайс",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.basePriceKopecks} />,
		},
		{
			key: "overridePrice",
			header: "Цена филиала (₽)",
			widthClass: "w-[170px]",
			render: (row) => {
				const draftVal = draftOverrides[row.serviceId];
				const effectiveKop =
					draftVal !== undefined
						? (draftVal ?? row.basePriceKopecks)
						: row.effectivePriceKopecks;
				const currentText =
					draftInputs[row.serviceId] ??
					(row.overridePriceKopecks !== null
						? String(Math.round(kopecksToRubles(row.overridePriceKopecks)))
						: "");
				return (
					<DenteInput
						aria-label={`Цена филиала для ${row.title}`}
						value={currentText}
						placeholder={String(Math.round(kopecksToRubles(effectiveKop)))}
						onChange={(e) => handlePriceTextChange(row, e.target.value)}
						className="h-8 text-right font-mono tabular-nums"
					/>
				);
			},
		},
		{
			key: "status",
			header: "Статус",
			render: (row) => {
				const draftVal = draftOverrides[row.serviceId];
				const isOverridden =
					draftVal !== undefined ? draftVal !== null : row.hasOverride;
				return (
					<div className="flex items-center gap-2">
						<DenteBadge tone={isOverridden ? "warning" : "neutral"}>
							{isOverridden ? "Цена филиала" : "Общий прайс"}
						</DenteBadge>
						{isOverridden && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => handleResetRow(row.serviceId)}
								title="Сбросить к общему прайсу"
								leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
							>
								Сбросить
							</DenteButton>
						)}
					</div>
				);
			},
		},
	];

	return (
		<div className="space-y-3" data-testid="network-pricelist-overrides-panel">
			<div className="flex flex-wrap items-center justify-between gap-2 px-1">
				<div className="text-xs text-[var(--ink-muted)]">
					Локальные цены для филиала{" "}
					<strong className="text-[var(--ink)]">{branchName}</strong>. Пустое поле — используется общий прайс сети.
				</div>

				<div className="flex items-center gap-2">
					{saveStatusMessage && (
						<DenteBadge tone="success">{saveStatusMessage}</DenteBadge>
					)}
					{dirtyCount > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={saveMutation.isPending}
							className="border-[var(--primary)] text-[var(--primary-text)]"
							leftIcon={<Save className="w-3.5 h-3.5" />}
							onClick={() => void handleBatchSave()}
							data-testid="btn-save-branch-price-overrides"
						>
							Сохранить цены ({dirtyCount})
						</DenteButton>
					)}
				</div>
			</div>

			{overridesQuery.isError && (
				<DenteCard className="p-3 flex items-center justify-between gap-2 bg-[var(--danger-soft)]">
					<span className="text-xs text-[var(--danger)]">
						{overridesQuery.error?.message || "Ошибка загрузки цен филиала"}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void overridesQuery.refetch()}
					>
						Повторить
					</DenteButton>
				</DenteCard>
			)}

			{overridesQuery.isLoading ? (
				<DenteSkeleton variant="row" lines={4} />
			) : (
				<DenteVirtualTable
					rows={filteredEntries}
					columns={columns}
					getRowKey={(row) => row.serviceId}
					containerHeightPx={420}
					emptyState={
						<DenteEmptyState
							title="Услуги не найдены"
							description="Измените строку поиска или выберите другую категорию"
						/>
					}
					renderMobileCard={(row) => {
						const draftVal = draftOverrides[row.serviceId];
						const isOverridden =
							draftVal !== undefined ? draftVal !== null : row.hasOverride;
						const currentText =
							draftInputs[row.serviceId] ??
							(row.overridePriceKopecks !== null
								? String(Math.round(kopecksToRubles(row.overridePriceKopecks)))
								: "");
						return (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2">
								<div className="flex items-center justify-between gap-2">
									<span className="text-sm font-medium text-[var(--ink)]">
										{row.title}
									</span>
									<DenteBadge tone={isOverridden ? "warning" : "neutral"}>
										{isOverridden ? "Цена филиала" : "Общий прайс"}
									</DenteBadge>
								</div>
								<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
									<span>Общий прайс</span>
									<DenteMoney kopecks={row.basePriceKopecks} />
								</div>
								<div className="flex items-center gap-2">
									<DenteInput
										aria-label={`Цена филиала для ${row.title}`}
										value={currentText}
										placeholder={String(Math.round(kopecksToRubles(row.basePriceKopecks)))}
										onChange={(e) => handlePriceTextChange(row, e.target.value)}
										className="font-mono tabular-nums"
									/>
									{isOverridden && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => handleResetRow(row.serviceId)}
										>
											Сбросить
										</DenteButton>
									)}
								</div>
							</div>
						);
					}}
				/>
			)}
		</div>
	);
};
