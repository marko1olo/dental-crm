import { rublesToKopecks, formatInventoryUnitRu } from "@dental/shared";
import { AlertTriangle, CheckCircle2, Edit3, Plus, Trash2 } from "lucide-react";
import React, { useMemo } from "react";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type {
	ProcedureMaterialRuleViewItem,
	ServiceGroupViewItem,
} from "./materialBomTypes.js";

function computeRuleMetrics(rule: ProcedureMaterialRuleViewItem) {
	const qty = parseStrictFiniteNumber(rule.quantityToDeduct) ?? 0;
	const parsedUnitKop = parseStrictRublesToKopecks(rule.unitCostRub);
	const unitKopecks = parsedUnitKop !== null && parsedUnitKop > 0 ? parsedUnitKop : null;
	const lineKopecks = qty > 0 && unitKopecks !== null ? Math.round(qty * unitKopecks) : null;
	const stock = parseStrictFiniteNumber(rule.stockQuantity) ?? 0;
	const parsedThreshold = parseStrictFiniteNumber(rule.criticalThreshold);
	const isDeficit = stock < qty;
	const isLow = parsedThreshold !== null && parsedThreshold >= 0 && stock <= parsedThreshold;
	return { qty, unitKopecks, lineKopecks, stock, isDeficit, isLow, unitLabel: formatInventoryUnitRu(rule.unit) };
}

export interface MaterialBomServiceCardProps {
	readonly serviceGroup: ServiceGroupViewItem;
	readonly onAddMaterialToService: (serviceId: string) => void;
	readonly onEditRule: (rule: ProcedureMaterialRuleViewItem) => void;
	readonly onDeleteRule: (ruleId: string) => void;
}

export function MaterialBomServiceCard({
	serviceGroup,
	onAddMaterialToService,
	onEditRule,
	onDeleteRule,
}: MaterialBomServiceCardProps) {
	const totalKopecks = rublesToKopecks(Number(serviceGroup.totalCostRub || 0));

	const columns = useMemo<readonly DenteVirtualColumn<ProcedureMaterialRuleViewItem>[]>(
		() => [
			{
				key: "material",
				header: "Расходный материал",
				render: (rule) => (
					<strong className="text-[var(--ink)] font-semibold break-words">
						{rule.itemName}
					</strong>
				),
			},
			{
				key: "qty",
				header: "Норма списания",
				align: "right",
				render: (rule) => {
					const { qty } = computeRuleMetrics(rule);
					return (
						<span className="font-bold font-mono tabular-nums text-[var(--primary)]">
							{qty.toLocaleString("ru-RU", { maximumFractionDigits: 4 })}
						</span>
					);
				},
			},
			{
				key: "unit",
				header: "Ед. изм.",
				align: "center",
				render: (rule) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{formatInventoryUnitRu(rule.unit)}
					</span>
				),
			},
			{
				key: "unitPrice",
				header: "Цена ед.",
				align: "right",
				render: (rule) => {
					const { unitKopecks } = computeRuleMetrics(rule);
					return (
						<DenteMoney
							kopecks={unitKopecks}
							showKopecks
							size="xs"
						/>
					);
				},
			},
			{
				key: "lineCost",
				header: "Стоимость нормы",
				align: "right",
				render: (rule) => {
					const { lineKopecks } = computeRuleMetrics(rule);
					return <DenteMoney kopecks={lineKopecks} showKopecks size="sm" />;
				},
			},
			{
				key: "stock",
				header: "Остаток на складе",
				render: (rule) => {
					const { stock, isDeficit, isLow, unitLabel } = computeRuleMetrics(rule);
					return (
						<DenteBadge
							tone={isDeficit ? "danger" : isLow ? "warning" : "success"}
							icon={
								isDeficit ? (
									<AlertTriangle strokeWidth={1.75} />
								) : (
									<CheckCircle2 strokeWidth={1.75} />
								)
							}
						>
							{stock.toLocaleString("ru-RU", { maximumFractionDigits: 3 })} {unitLabel}
						</DenteBadge>
					);
				},
			},
			{
				key: "actions",
				header: "Действия",
				align: "right",
				widthClass: "w-[96px]",
				render: (rule) => (
					<div className="inline-flex items-center justify-end gap-1">
						<DenteButton
							variant="ghost"
							size="sm"
							leftIcon={<Edit3 strokeWidth={1.75} />}
							title="Изменить норму расхода"
							aria-label={`Изменить норму ${rule.itemName}`}
							onClick={(e) => {
								e.stopPropagation();
								onEditRule(rule);
							}}
						/>
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							leftIcon={<Trash2 strokeWidth={1.75} />}
							title="Удалить материал из нормы расхода"
							aria-label={`Удалить ${rule.itemName}`}
							onClick={(e) => {
								e.stopPropagation();
								onDeleteRule(rule.id);
							}}
						/>
					</div>
				),
			},
		],
		[onEditRule, onDeleteRule],
	);

	return (
		<DenteCard
			title={serviceGroup.serviceTitle}
			subtitle={`Код услуги: ${serviceGroup.serviceCode}`}
			headerActions={
				<div className="flex flex-wrap items-center gap-3">
					<span className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
						<span>Себестоимость материалов:</span>
						<DenteMoney kopecks={totalKopecks} showKopecks size="sm" />
					</span>
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<Plus strokeWidth={1.75} />}
						onClick={() => onAddMaterialToService(serviceGroup.serviceId)}
					>
						Добавить материал
					</DenteButton>
				</div>
			}
		>
			<DenteVirtualTable
				rows={serviceGroup.rules}
				columns={columns}
				getRowKey={(rule) => rule.id}
				rowHeightPx={48}
				containerHeightPx={320}
				ariaLabel={`Материалы для ${serviceGroup.serviceTitle}`}
				renderMobileCard={(rule) => {
					const { qty, stock, isDeficit, isLow, unitLabel, lineKopecks } = computeRuleMetrics(rule);

					return (
						<div className="flex flex-col gap-2 min-w-0 w-full">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0 flex-1">
									<div className="font-semibold text-sm text-[var(--ink)] break-words">
										{rule.itemName}
									</div>
									<div className="text-xs text-[var(--ink-muted)] mt-0.5 tabular-nums">
										Норма: <strong className="text-[var(--primary)]">{qty}</strong> {unitLabel}
									</div>
								</div>
								<DenteBadge tone={isDeficit ? "danger" : isLow ? "warning" : "success"}>
									{stock} {unitLabel}
								</DenteBadge>
							</div>
							<div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
								<DenteMoney kopecks={lineKopecks} showKopecks size="xs" />
								<div className="flex items-center gap-1">
									<DenteButton
										variant="ghost"
										size="sm"
										leftIcon={<Edit3 strokeWidth={1.75} />}
										onClick={() => onEditRule(rule)}
										aria-label={`Изменить ${rule.itemName}`}
									/>
									<DenteButton
										variant="destructive-ghost"
										size="sm"
										leftIcon={<Trash2 strokeWidth={1.75} />}
										onClick={() => onDeleteRule(rule.id)}
										aria-label={`Удалить ${rule.itemName}`}
									/>
								</div>
							</div>
						</div>
					);
				}}
			/>
		</DenteCard>
	);
}
