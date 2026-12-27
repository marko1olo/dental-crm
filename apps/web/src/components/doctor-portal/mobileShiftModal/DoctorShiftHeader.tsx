import React from "react";
import {
	FileCheck2,
	Repeat,
	Smartphone,
	Sparkles,
	Zap,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteSegmented,
} from "../../ui";
import type { ChairStatusType, DoctorShiftHeaderProps } from "./types";

const CHAIR_STATUS_OPTIONS: ReadonlyArray<{
	readonly value: ChairStatusType;
	readonly label: string;
	readonly testId: string;
}> = [
	{ value: "free", label: "Свободно", testId: "chair-status-free-btn" },
	{ value: "in_chair", label: "В кресле", testId: "chair-status-in-chair-btn" },
	{ value: "delayed", label: "Задержка", testId: "chair-status-delayed-btn" },
];

function formatUnsignedCardsLabel(count: number): string {
	const mod100 = Math.abs(count) % 100;
	const mod10 = mod100 % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${count} медицинских карт требуют подписи`;
	if (mod10 === 1) return `${count} медицинская карта требует подписи`;
	if (mod10 >= 2 && mod10 <= 4) return `${count} медицинские карты требуют подписи`;
	return `${count} медицинских карт требуют подписи`;
}

export const DoctorShiftHeader: React.FC<DoctorShiftHeaderProps> = ({
	isSoloDoctor = false,
	hasConfiguredCommission,
	earnings,
	unsignedAppointmentIds,
	chairStatus = "free",
	onChangeChairStatus,
	onSessionPepSigning,
	onInitiateBatchSigning,
	onOpenWallet,
	rebookingRetentionRatePercent,
}) => {
	const hasWalletLink = !isSoloDoctor && Boolean(onOpenWallet);
	const chairDotColor =
		chairStatus === "in_chair"
			? "var(--ok-fg)"
			: chairStatus === "delayed"
				? "var(--bad-fg)"
				: "var(--primary)";
	const chairLabelRu =
		chairStatus === "in_chair"
			? "Пациент в кресле"
			: chairStatus === "delayed"
				? "Задержка приёма"
				: "Свободно";

	return (
		<div className="doctor-pwa-header">
			{/* Shift earnings / revenue summary card first for clean hierarchy */}
			<DenteCard
				padding="sm"
				interactive={hasWalletLink}
				data-testid="doctor-shift-earnings-card"
				onClick={hasWalletLink ? onOpenWallet : undefined}
				onKeyDown={
					hasWalletLink
						? (e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									onOpenWallet?.();
								}
							}
						: undefined
				}
				role={hasWalletLink ? "button" : undefined}
				tabIndex={hasWalletLink ? 0 : undefined}
				aria-label={
					hasWalletLink
						? "Открыть подробный расчёт сдельной оплаты и вычетов ЗТЛ"
						: undefined
				}
				className="bg-[var(--paper-soft)]"
			>
				<div className="doctor-earnings-counter-label">
					<span>
						{isSoloDoctor || hasConfiguredCommission === false
							? "Выручка за смену"
							: "Заработано за смену (сделка %)"}
					</span>
					<div className="flex items-center gap-1.5 flex-wrap">
						{!isSoloDoctor && hasConfiguredCommission === false && earnings.grossRevenueKop > 0 ? (
							<DenteBadge tone="warning">
								<span data-testid="doctor-commission-unset-badge">
									Ставка не задана
								</span>
							</DenteBadge>
						) : null}
						{rebookingRetentionRatePercent !== undefined ? (
							<DenteBadge
								tone="success"
								icon={<Repeat className="w-3 h-3" aria-hidden="true" />}
							>
								<span data-testid="doctor-rebooking-retention-badge">
									Удержание: {rebookingRetentionRatePercent}%
								</span>
							</DenteBadge>
						) : null}
						<DenteBadge
							tone="success"
							icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
						>
							{earnings.completedAppointmentsCount} из{" "}
							{earnings.totalAppointmentsCount} приёмов
						</DenteBadge>
					</div>
				</div>
				<div
					className="doctor-earnings-counter-value mt-1"
					data-testid="doctor-earned-deal-amount"
				>
					<DenteMoney
						kopecks={
							isSoloDoctor || hasConfiguredCommission === false
								? earnings.grossRevenueKop
								: earnings.totalEarnedDealKop
						}
						size="hero"
						align="left"
					/>
				</div>
				<div className="doctor-earnings-breakdown-row mt-2">
					{!isSoloDoctor ? (
						<span className="inline-flex items-center gap-1">
							Выручка:{" "}
							<DenteMoney kopecks={earnings.grossRevenueKop} size="xs" />
						</span>
					) : null}
					<span className="inline-flex items-center gap-1">
						ЗТЛ лаб:{" "}
						<DenteMoney
							kopecks={-earnings.totalLabDeductionsKop}
							size="xs"
							emphasize={earnings.totalLabDeductionsKop > 0 ? "debt" : "muted"}
						/>
					</span>
					<span className="inline-flex items-center gap-1">
						Материалы:{" "}
						<DenteMoney
							kopecks={-earnings.totalMaterialDeductionsKop}
							size="xs"
							emphasize={
								earnings.totalMaterialDeductionsKop > 0 ? "debt" : "muted"
							}
						/>
					</span>
				</div>
			</DenteCard>

			{/* Compact chair status strip */}
			<div
				className="doctor-pwa-chair-status-strip flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
				data-testid="chair-status-strip"
			>
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
					<span
						className="inline-block w-2 h-2 rounded-full shrink-0"
						style={{ backgroundColor: chairDotColor }}
					/>
					<span>Кресло</span>
					<span className="sr-only" data-testid="active-chair-status-label">
						{chairLabelRu}
					</span>
				</div>

				<DenteSegmented
					size="sm"
					value={chairStatus}
					onChange={(next) => onChangeChairStatus?.(next)}
					options={CHAIR_STATUS_OPTIONS}
					ariaLabel="Статус стоматологического кресла"
				/>
			</div>

			{/* Batch electronic signing banner */}
			{unsignedAppointmentIds.length > 0 ? (
				<DenteCard
					padding="sm"
					className="border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40"
					data-testid="batch-pep-banner"
				>
					<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--warn-fg)]">
							<FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
							<span>
								{formatUnsignedCardsLabel(unsignedAppointmentIds.length)}
							</span>
						</div>
						<span className="text-xs text-[var(--ink-muted)]">
							Простая электронная подпись врача
						</span>
					</div>
					<div className="flex flex-col sm:flex-row items-stretch gap-2">
						<DenteButton
							variant="primary"
							size="md"
							clinicalAutonomy
							className="min-w-[180px]"
							onClick={() => onSessionPepSigning(unsignedAppointmentIds)}
							data-testid="session-pep-sign-btn"
							leftIcon={<Zap className="w-4 h-4" />}
						>
							Подписать ПЭП ({unsignedAppointmentIds.length})
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							className="shrink-0 whitespace-nowrap"
							onClick={onInitiateBatchSigning}
							data-testid="sign-all-cards-btn"
							title="Подписать через СМС-код подтверждения"
							leftIcon={<Smartphone className="w-4 h-4" />}
						>
							Через СМС
						</DenteButton>
					</div>
				</DenteCard>
			) : null}
		</div>
	);
};
