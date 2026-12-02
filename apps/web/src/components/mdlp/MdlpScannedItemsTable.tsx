import React, { useMemo } from "react";
import { Scan, Trash2 } from "lucide-react";
import { type ChestnyZnakScannedItem, rublesToKopecks } from "@dental/shared";
import {
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import { MdlpStatusBadge } from "./MdlpStatusBadge.js";

export interface MdlpScannedItemsTableProps {
	readonly scannedItems: readonly ChestnyZnakScannedItem[];
	readonly onRemoveItem: (id: string) => void;
}

export const MdlpScannedItemsTable: React.FC<MdlpScannedItemsTableProps> = ({
	scannedItems,
	onRemoveItem,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<ChestnyZnakScannedItem>[]>(
		() => [
			{
				key: "index",
				header: "№",
				widthClass: "w-[48px]",
				render: (_item, idx) => (
					<span className="font-bold text-[var(--ink-muted)] tabular-nums">
						{scannedItems.length - idx}
					</span>
				),
			},
			{
				key: "name",
				header: "Препарат / Номенклатура",
				render: (item) => (
					<div>
						<div className="font-bold text-[var(--ink)]">{item.tradeName}</div>
						<div className="text-xs text-[var(--muted)]">
							{item.inn} · {item.dosageForm}
						</div>
					</div>
				),
			},
			{
				key: "gtin",
				header: "GTIN / SGTIN",
				render: (item) => (
					<div>
						<div className="font-mono text-xs text-[var(--ink)]">
							{item.gtin || "—"}
						</div>
						<div className="font-mono text-[10px] text-[var(--muted)] truncate max-w-[180px]">
							{item.serialNumber ? `SN: ${item.serialNumber}` : "—"}
						</div>
					</div>
				),
			},
			{
				key: "series",
				header: "Серия",
				render: (item) => (
					<span className="font-mono text-xs text-[var(--ink)]">
						{item.series || "—"}
					</span>
				),
			},
			{
				key: "exp",
				header: "Срок годности",
				render: (item) => (
					<div>
						<div className="font-mono text-xs text-[var(--ink)]">
							{item.expirationDate || "—"}
						</div>
						{item.isExpired && (
							<div className="text-[10px] text-[var(--danger-ink)] font-semibold">Истек</div>
						)}
						{item.isExpiringSoon && (
							<div className="text-[10px] text-[var(--warning-ink)] font-semibold">
								{item.daysUntilExpiration} дн.
							</div>
						)}
					</div>
				),
			},
			{
				key: "status",
				header: "Статус маркировки",
				render: (item) => <MdlpStatusBadge item={item} />,
			},
			{
				key: "cost",
				header: "Сумма",
				align: "right",
				render: (item) =>
					item.costRub != null ? (
						<DenteMoney kopecks={rublesToKopecks(item.costRub)} size="xs" />
					) : (
						<span className="text-xs text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "actions",
				header: "Действия",
				align: "center",
				widthClass: "w-[88px]",
				render: (item) => (
					<DenteButton
						variant="destructive-ghost"
						size="sm"
						onClick={() => onRemoveItem(item.id)}
						title="Удалить из списка"
						aria-label="Удалить из списка"
						data-testid={`delete-item-${item.id}`}
						leftIcon={<Trash2 className="w-4 h-4" />}
					/>
				),
			},
		],
		[onRemoveItem, scannedItems.length],
	);

	if (scannedItems.length === 0) {
		return (
			<div className="mdlp-table-container" data-testid="mdlp-empty-state">
				<DenteEmptyState
					icon={<Scan className="w-8 h-8" />}
					title="Нет отсканированных упаковок"
					description="Поднесите 2D-сканер к коду DataMatrix на упаковке"
				/>
			</div>
		);
	}

	return (
		<div className="mdlp-table-container" data-testid="mdlp-scanned-table">
			<DenteVirtualTable
				rows={scannedItems}
				columns={columns}
				getRowKey={(item) => item.id}
				rowHeightPx={64}
				containerHeightPx={380}
				ariaLabel="Отсканированные упаковки маркировки"
				renderMobileCard={(item, index) => (
					<div className="flex flex-col gap-2" data-testid={`mdlp-mobile-card-${item.id}`}>
						<div className="flex items-start justify-between gap-2">
							<div className="flex items-center gap-2 min-w-0">
								<span className="w-5 h-5 rounded-full bg-[var(--paper-soft)] text-[var(--muted)] text-[11px] font-bold flex items-center justify-center shrink-0">
									{scannedItems.length - index}
								</span>
								<div className="min-w-0">
									<div className="font-bold text-xs text-[var(--ink)] leading-snug truncate">
										{item.tradeName}
									</div>
									<div className="text-[11px] text-[var(--muted)] truncate">
										{item.inn} · {item.dosageForm}
									</div>
								</div>
							</div>
							<MdlpStatusBadge item={item} />
						</div>

						<div className="grid grid-cols-2 gap-2 text-[11px] bg-[var(--paper-soft)] p-2 rounded-lg border border-[var(--line)]">
							<div>
								<span className="text-[var(--muted)] block text-[10px]">GTIN:</span>
								<span className="font-mono text-[var(--ink)]">{item.gtin || "—"}</span>
							</div>
							<div>
								<span className="text-[var(--muted)] block text-[10px]">Серия / Годен:</span>
								<span className="font-mono text-[var(--ink)]">
									{item.series || "—"} · {item.expirationDate || "—"}
								</span>
							</div>
						</div>

						<div className="flex items-center justify-between pt-1 border-t border-[var(--line)]">
							{item.costRub != null ? (
								<DenteMoney
									kopecks={rublesToKopecks(item.costRub)}
									size="xs"
									emphasize="positive"
								/>
							) : (
								<span className="text-xs text-[var(--muted)]">—</span>
							)}
							<DenteButton
								variant="destructive-ghost"
								size="sm"
								onClick={() => onRemoveItem(item.id)}
								data-testid={`delete-item-mobile-${item.id}`}
								title="Удалить позицию"
								leftIcon={<Trash2 className="w-4 h-4" />}
							>
								Удалить
							</DenteButton>
						</div>
					</div>
				)}
			/>
		</div>
	);
};
