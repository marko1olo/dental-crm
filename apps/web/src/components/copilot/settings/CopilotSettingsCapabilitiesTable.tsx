/**
 * @file CopilotSettingsCapabilitiesTable.tsx
 * @description Visual comparative matrix for DENTE Copilot environments:
 * Web Browser vs Desktop PC Workstation vs Mobile / Chairside Tablet.
 * (Mandate 8b <= 150 lines, Mandate 8e, Mandate 8x).
 */

import React, { useMemo } from "react";
import { Check, Monitor, Smartphone } from "lucide-react";
import { DenteBadge, DenteCard, DenteVirtualTable, type DenteVirtualColumn } from "../../ui/index.js";
import {
	ENVIRONMENT_CAPABILITIES_MATRIX,
	type EnvironmentCapability,
	type CapabilityStatus,
} from "../copilotCatalogData";
import type { CopilotRuntimeEnvironment } from "../../../store/copilotStore";

export interface CopilotSettingsCapabilitiesTableProps {
	runtimeMode: CopilotRuntimeEnvironment;
}

export function renderCapabilityStatusBadge(status: CapabilityStatus) {
	if (status === "available") {
		return (
			<DenteBadge tone="success" icon={<Check size={10} />}>
				Доступно
			</DenteBadge>
		);
	}
	if (status === "desktop_required") {
		return (
			<DenteBadge tone="neutral" icon={<Monitor size={10} />}>
				Требуется приложение для ПК
			</DenteBadge>
		);
	}
	if (status === "mobile_specific") {
		return (
			<DenteBadge tone="accent" icon={<Smartphone size={10} />}>
				Специфика мобильного планшета
			</DenteBadge>
		);
	}
	return <span className="text-xs text-[var(--ink-muted)]">—</span>;
}

export function CopilotSettingsCapabilitiesTable({ runtimeMode }: CopilotSettingsCapabilitiesTableProps) {
	const currentLabel =
		runtimeMode === "web_browser"
			? "Веб-браузер"
			: runtimeMode === "desktop_native"
				? "Десктоп ПК"
				: runtimeMode === "android_capacitor"
					? "Android-приложение"
					: "Планшет у кресла";

	const columns = useMemo<readonly DenteVirtualColumn<EnvironmentCapability>[]>(
		() => [
			{
				key: "name",
				header: "Функция / Возможность",
				render: (cap) => (
					<div>
						<div className="font-bold text-[var(--ink)] text-xs">{cap.name}</div>
						<div className="text-xs text-[var(--ink-muted)]">{cap.description}</div>
					</div>
				),
			},
			{
				key: "web",
				header: "Браузер",
				align: "center",
				render: (cap) => renderCapabilityStatusBadge(cap.web),
			},
			{
				key: "desktop",
				header: "Десктоп ПК",
				align: "center",
				render: (cap) => renderCapabilityStatusBadge(cap.desktop),
			},
			{
				key: "mobile",
				header: "Android / Планшет",
				align: "center",
				render: (cap) => renderCapabilityStatusBadge(cap.mobile),
			},
		],
		[],
	);

	return (
		<div className="space-y-3 text-xs" data-testid="copilot-capabilities-matrix">
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
				<div>
					<h4 className="font-bold text-[var(--ink)]">Сравнительная матрица сред DENTE</h4>
					<p className="text-xs text-[var(--ink-muted)]">Честное разделение возможностей без скрытых эмуляций</p>
				</div>
				<DenteBadge tone="accent">
					{`Текущая: ${currentLabel}`}
				</DenteBadge>
			</div>

			<DenteVirtualTable
				rows={ENVIRONMENT_CAPABILITIES_MATRIX}
				columns={columns}
				getRowKey={(cap) => cap.id}
				rowHeightPx={52}
				containerHeightPx={420}
				ariaLabel="Сравнительная матрица сред DENTE"
				renderMobileCard={(cap) => (
					<DenteCard padding="sm" data-testid="copilot-capabilities-mobile-cards">
						<div className="space-y-2">
							<div>
								<div className="font-bold text-[var(--ink)] text-xs">{cap.name}</div>
								<div className="text-xs text-[var(--ink-muted)] mt-0.5 leading-tight">{cap.description}</div>
							</div>
							<div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[var(--line)]/60 text-xs">
								<div className="flex flex-col items-center gap-1 text-center p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/40">
									<span className="text-xs font-semibold text-[var(--ink-muted)]">Браузер</span>
									{renderCapabilityStatusBadge(cap.web)}
								</div>
								<div className="flex flex-col items-center gap-1 text-center p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/40">
									<span className="text-xs font-semibold text-[var(--ink-muted)]">Десктоп</span>
									{renderCapabilityStatusBadge(cap.desktop)}
								</div>
								<div className="flex flex-col items-center gap-1 text-center p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/40">
									<span className="text-xs font-semibold text-[var(--ink-muted)]">Android</span>
									{renderCapabilityStatusBadge(cap.mobile)}
								</div>
							</div>
						</div>
					</DenteCard>
				)}
			/>
		</div>
	);
}
