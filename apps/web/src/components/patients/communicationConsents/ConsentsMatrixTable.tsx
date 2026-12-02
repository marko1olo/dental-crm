import React from "react";
import { DenteButton, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import {
	CHANNELS,
	SCOPES,
	cellKey,
	type Channel,
	type ConsentMatrix,
	type Scope,
} from "./types";

interface ConsentsMatrixTableProps {
	readonly matrix: ConsentMatrix;
	readonly saving: boolean;
	readonly onToggle: (channel: Channel, scope: Scope) => void;
}

type ChannelOption = (typeof CHANNELS)[number];

export function ConsentsMatrixTable({
	matrix,
	saving,
	onToggle,
}: ConsentsMatrixTableProps) {
	const columns: readonly DenteVirtualColumn<ChannelOption>[] = [
		{
			key: "channel",
			header: "Канал",
			widthClass: "min-w-[140px]",
			render: (ch) => <span className="text-[var(--ink)] font-medium">{ch.label}</span>,
		},
		...SCOPES.map<DenteVirtualColumn<ChannelOption>>((sc) => ({
			key: sc.value,
			header: sc.label,
			align: "center",
			widthClass: "min-w-[120px]",
			render: (ch) => {
				const k = cellKey(ch.value, sc.value);
				const state = matrix[k] ?? "revoked";
				const on = state === "granted";
				return (
					<DenteButton
						type="button"
						variant={on ? "secondary" : "ghost"}
						size="sm"
						data-testid={`patient-comm-consent-${ch.value}-${sc.value}`}
						aria-pressed={on}
						onClick={() => onToggle(ch.value, sc.value)}
						disabled={saving}
						className={
							on
								? "!bg-[var(--teal-surface)] !text-[var(--primary-text,var(--accent-text))] !border-[var(--primary)] font-semibold min-w-[96px]"
								: "min-w-[96px] border border-[var(--line)] text-[var(--muted)]"
						}
					>
						{on ? "Разрешено" : "Запрещено"}
					</DenteButton>
				);
			},
		})),
	];

	return (
		<div className="space-y-2" data-testid="patient-comm-consents-matrix">
			<DenteVirtualTable
				rows={CHANNELS}
				columns={columns}
				getRowKey={(ch) => ch.value}
				rowHeightPx={52}
				containerHeightPx={220}
				ariaLabel="Матрица согласий на коммуникации"
				renderMobileCard={(ch) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2">
						<div className="text-sm font-semibold text-[var(--ink)]">{ch.label}</div>
						<div className="flex flex-wrap gap-2">
							{SCOPES.map((sc) => {
								const k = cellKey(ch.value, sc.value);
								const on = (matrix[k] ?? "revoked") === "granted";
								return (
									<DenteButton
										key={sc.value}
										type="button"
										variant={on ? "secondary" : "ghost"}
										size="sm"
										data-testid={`patient-comm-consent-mobile-${ch.value}-${sc.value}`}
										aria-pressed={on}
										onClick={() => onToggle(ch.value, sc.value)}
										disabled={saving}
										className={on ? "!bg-[var(--teal-surface)] !text-[var(--primary-text,var(--accent-text))] !border-[var(--primary)] font-semibold" : "border border-[var(--line)]"}
									>
										{`${sc.label}: ${on ? "Разрешено" : "Запрещено"}`}
									</DenteButton>
								);
							})}
						</div>
					</div>
				)}
			/>
			<p className="mt-2 text-xs text-[var(--muted)] leading-relaxed">
				По умолчанию служебные — разрешены, реклама — запрещена, пока администратор не зафиксирует иное.
			</p>
		</div>
	);
}
