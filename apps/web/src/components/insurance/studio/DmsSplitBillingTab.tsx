import React from "react";
import { Shield } from "lucide-react";
import type {
	DmsBillableItem,
	DmsSplitLineResult,
	PatientPaymentMethod,
} from "@dental/shared";
import { DenteButton, DenteEmptyState, DenteInput, DenteSegmented, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";

export interface DmsSplitBillingTabProps {
	readonly availableInsurers: ReadonlyArray<{ id: string; shortNameRu: string }>;
	readonly selectedInsurerId: string;
	readonly onSelectInsurerId: (id: string) => void;
	readonly letterRemainingLimitRub: number | null;
	readonly franchisePercent: number;
	readonly onSelectFranchisePercent: (pct: number) => void;
	readonly effectiveBillItems: readonly DmsBillableItem[];
	readonly lineItems: readonly DmsSplitLineResult[];
	readonly totalDmsCoveredRub: number;
	readonly totalPatientCoPayRub: number;
	readonly paymentMethod: PatientPaymentMethod;
	readonly onSelectPaymentMethod: (method: PatientPaymentMethod) => void;
	readonly mixedCashRubInput: string;
	readonly onChangeMixedCashRubInput: (val: string) => void;
	readonly mixedCardRub: number;
	readonly patientDueRub: number;
	readonly selectedInsurerTitle: string;
	readonly formatDisplayRub: (rub: number) => string;
	readonly onVerifyServerSplit?: (() => void) | undefined;
	readonly isVerifyingSplit?: boolean | undefined;
	readonly serverSplitSummary?: string | null | undefined;
}

export const DmsSplitBillingTab: React.FC<DmsSplitBillingTabProps> = ({
	availableInsurers,
	selectedInsurerId,
	onSelectInsurerId,
	letterRemainingLimitRub,
	franchisePercent,
	onSelectFranchisePercent,
	effectiveBillItems: _effectiveBillItems,
	lineItems,
	totalDmsCoveredRub,
	totalPatientCoPayRub,
	paymentMethod,
	onSelectPaymentMethod,
	mixedCashRubInput,
	onChangeMixedCashRubInput,
	mixedCardRub,
	patientDueRub,
	selectedInsurerTitle,
	formatDisplayRub,
	onVerifyServerSplit,
	isVerifyingSplit,
	serverSplitSummary,
}) => {
	const columns: readonly DenteVirtualColumn<DmsSplitLineResult>[] = [
		{
			key: "service",
			header: "Услуга",
			render: (item) => (
				<div>
					<div className="font-semibold text-[var(--ink)]">{item.serviceName}</div>
					<div className="text-xs text-[var(--ink-muted)]">{item.splitReason}</div>
				</div>
			),
		},
		{
			key: "tooth",
			header: "Зуб",
			widthClass: "w-[64px]",
			render: (item) => <span className="text-[var(--ink-muted)]">{item.toothNumber || "—"}</span>,
		},
		{
			key: "qty",
			header: "Кол-во",
			widthClass: "w-[72px]",
			render: (item) => <span className="font-mono tabular-nums">{item.quantity}</span>,
		},
		{
			key: "total",
			header: "Всего",
			align: "right",
			widthClass: "w-[110px]",
			render: (item) => <span className="dente-money font-sans tabular-nums font-semibold">{formatDisplayRub(item.totalPriceRub)}</span>,
		},
		{
			key: "dms",
			header: "Страховая",
			align: "right",
			widthClass: "w-[120px]",
			render: (item) => <span className="dente-money font-sans tabular-nums font-semibold text-[var(--primary-text)]">{formatDisplayRub(item.dmsCoveredRub)}</span>,
		},
		{
			key: "patient",
			header: "Пациент",
			align: "right",
			widthClass: "w-[120px]",
			render: (item) => <span className="dente-money font-sans tabular-nums font-semibold text-[var(--warn-fg)]">{formatDisplayRub(item.patientCoPayRub)}</span>,
		},
	];

	return (
		<div className="space-y-4">
			{/* Top Insurers Bar */}
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">Страховые компании:</span>
				{availableInsurers.map((ins) => {
					const active = selectedInsurerId === ins.id;
					return (
						<DenteButton
							key={ins.id}
							variant={active ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onSelectInsurerId(ins.id)}
							className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]" : ""}
						>
							{ins.shortNameRu}
						</DenteButton>
					);
				})}
			</div>

			{/* Franchise and Letter Limit bar */}
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5">
				<div>
					<div className="text-xs font-medium text-[var(--ink-muted)]">Остаток гарантийного письма</div>
					<div className="dente-money text-lg font-bold font-sans tabular-nums text-[var(--ink)] mt-0.5">
						{letterRemainingLimitRub !== null ? formatDisplayRub(letterRemainingLimitRub) : "Не ограничен"}
					</div>
					{serverSplitSummary && (
						<div className="text-xs text-[var(--primary-text)] mt-1">{serverSplitSummary}</div>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{onVerifyServerSplit && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							onClick={onVerifyServerSplit}
							disabled={Boolean(isVerifyingSplit)}
							clinicalAutonomy
							data-testid="btn-dms-verify-server-split"
						>
							{isVerifyingSplit ? "Проверяем покрытие" : "Проверить покрытие"}
						</DenteButton>
					)}
					<span className="text-xs font-medium text-[var(--ink-muted)] mr-1">Франшиза полиса:</span>
					{[0, 10, 20, 30, 50].map((pct) => {
						const active = franchisePercent === pct;
						return (
							<DenteButton
								key={pct}
								variant={active ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onSelectFranchisePercent(pct)}
								className={active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : ""}
							>
								{pct}%
							</DenteButton>
						);
					})}
				</div>
			</div>

			{lineItems.length === 0 ? (
				<div data-testid="dms-empty-bill-items">
					<DenteEmptyState
						icon={<Shield className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title="Нет услуг в счёте текущего визита для распределения ДМС"
					/>
				</div>
			) : (
				<DenteVirtualTable<DmsSplitLineResult>
					rows={[...lineItems]}
					columns={columns}
					getRowKey={(item) => item.serviceId}
					rowHeightPx={56}
					containerHeightPx={320}
					renderMobileCard={(item) => (
						<div className="space-y-1.5">
							<div className="font-semibold text-sm text-[var(--ink)]">{item.serviceName}</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{item.toothNumber ? `Зуб ${item.toothNumber} • ` : ""}
								Кол-во: {item.quantity} • {item.splitReason}
							</div>
							<div className="flex items-center justify-between gap-2 text-xs font-sans tabular-nums font-semibold pt-1">
								<span className="text-[var(--primary-text)]">ДМС: {formatDisplayRub(item.dmsCoveredRub)}</span>
								<span className="text-[var(--warn-fg)]">Пациент: {formatDisplayRub(item.patientCoPayRub)}</span>
							</div>
						</div>
					)}
				/>
			)}

			{/* Summary Totals & Payment Method */}
			<div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
				<div className="rounded-xl border border-[var(--primary)]/25 bg-[var(--success-soft)] p-3.5">
					<div className="text-xs font-semibold text-[var(--primary-text)]">Покрывается страховкой</div>
					<div className="dente-money text-2xl font-bold font-sans tabular-nums text-[var(--primary-text)] mt-1">
						{formatDisplayRub(totalDmsCoveredRub)}
					</div>
					<div className="text-xs text-[var(--ink-muted)] mt-1">
						Безналичное перечисление от {selectedInsurerTitle}
					</div>
				</div>

				<div className="rounded-xl border border-[var(--warn-fg)]/25 bg-[var(--warn-bg)] p-3.5 space-y-2.5">
					<div>
						<div className="text-xs font-semibold text-[var(--warn-fg)]">Доплата пациента на кассе</div>
						<div className="dente-money text-2xl font-bold font-sans tabular-nums text-[var(--warn-fg)] mt-1">
							{formatDisplayRub(totalPatientCoPayRub)}
						</div>
					</div>
					<DenteSegmented<PatientPaymentMethod>
						ariaLabel="Способ оплаты доплаты"
						size="sm"
						value={paymentMethod}
						onChange={onSelectPaymentMethod}
						options={[
							{ value: "card", label: "Карта" },
							{ value: "cash", label: "Наличные" },
							{ value: "mixed", label: "Смешанная" },
						]}
					/>
					{paymentMethod === "mixed" && (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span>Наличными (₽):</span>
							<DenteInput
								type="number"
								min={0}
								max={patientDueRub}
								value={mixedCashRubInput}
								onChange={(e) => onChangeMixedCashRubInput(e.target.value)}
								containerClassName="w-28"
							/>
							<span className="text-[var(--ink-muted)] font-sans tabular-nums">
								Картой: {formatDisplayRub(mixedCardRub)}
							</span>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};

DmsSplitBillingTab.displayName = "DmsSplitBillingTab";
