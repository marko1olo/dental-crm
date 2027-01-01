/**
 * DENTE Dental CRM — Каноническая Студия Управления Программой Лояльности (LOYALTY SSOT)
 * Sweet Spot Архитектура (Мандаты 8b <= 250 строк, 8e, 8n, 8wy, 8ze, 8am, 8bm).
 * Ровно ОДНА Primary CTA кнопка (var(--primary)), кнопки НИКОГДА НЕ disabled, 0px горизонтального скролла.
 */

import React, { useState } from "react";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { Sparkles, Users, Award, Gift, FileText, Check, Download, Plus, Copy, QrCode, Layers } from "lucide-react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../i18n";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../i18n/formatDisplayMoney";
import { LoyaltyAbonementsTab } from "./LoyaltyAbonementsTab";
import { LoyaltyAdvancedBonusPanel } from "./LoyaltyAdvancedBonusPanel";
import { LoyaltyReferralActionsCard } from "./LoyaltyReferralActionsCard";
import {
	GIFT_CERTIFICATE_CATALOG, REFERRAL_HYGIENE_1000_PRESET, QUICK_REDEMPTION_PRESETS_RUB,
	type Fiscal54FzSplitResult, type LoyaltyLedgerEntry,
} from "./loyaltyCatalogData";
import { useIsMobile } from "../../hooks/useIsMobile";
import { formatLoyaltyDateInClinicTz } from "./loyaltyStudioActions";
import { useLoyaltyStudioState } from "./useLoyaltyStudioState";
import {
	DenteButton,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
	DenteSelect,
	DenteVirtualTable,
	ResponsiveModalSurface,
	type DenteVirtualColumn,
} from "../ui";
import "./loyaltyStudio.css";

export interface LoyaltyStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly clinicName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly medicalCardNumber?: string | undefined;
	readonly initialPointsBalance?: number | undefined;
	readonly initialLifetimeSpentKop?: number | undefined;
	readonly currentInvoiceAmountKop?: number | undefined;
	readonly contextLabel?: string | undefined;
	readonly onRedeemSuccess?: ((redeemedPointsRub: number, fiscalSplit: Fiscal54FzSplitResult) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

function formatLoyaltyTierTitle(nameRu: string): string {
	return nameRu.replace(/\s*\([^)]*\)\s*$/, "").trim() || nameRu;
}

function formatLoyaltyPointsCount(points: number, locale: string): string {
	if (!Number.isFinite(points)) return "0";
	return new Intl.NumberFormat(locale, {
		maximumFractionDigits: Number.isInteger(points) ? 0 : 2,
	}).format(points);
}

export function resolveLoyaltyCertificateDisplayTitle(
	cert: { readonly titleRu: string; readonly nominalKop: number },
	currencyCode: WorldCurrencyCode,
	formatMinor: (minorUnits: number | bigint) => string,
): string {
	return currencyCode === "RUB"
		? cert.titleRu
		: `Подарочный сертификат ${formatMinor(cert.nominalKop)}`;
}

export const LoyaltyStudioModal: React.FC<LoyaltyStudioModalProps> = (props) => {
	const {
		isOpen, onClose, clinicName = "", patientId,
		patientName = "", medicalCardNumber = "", currentInvoiceAmountKop = 0, contextLabel,
	} = props;
	const clinicLabel = clinicName.trim() ? `${clinicName.trim()} · ` : "";
	const resolvedContextLabel = contextLabel?.trim()
		? contextLabel.trim()
		: medicalCardNumber.trim() && medicalCardNumber.trim() !== "№ —"
			? `Медкарта ${medicalCardNumber.trim()}`
			: "Касса";

	const isCompactPhone = useIsMobile(480);
	const clinicLocale = useClinicLocale();
	const { countryCode } = clinicLocale;
	const effectiveCurrency = props.currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		props.locale ??
		(props.currencyCode !== undefined && props.currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const pointsLocale = effectiveLocale ?? "ru-RU";
	const formatMoneyMinor = (minorUnits: number | bigint) =>
		formatMinorDisplayMoney(minorUnits, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const formatMoneyMajor = (majorAmount: number) =>
		formatMajorDisplayMoney(majorAmount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const samplePhonePlaceholder = getSamplePhoneForCountry(countryCode);
	const [showAllIssuedCerts, setShowAllIssuedCerts] = useState(false);
	const state = useLoyaltyStudioState(props);
	const nearestExpirationDateLabel = formatLoyaltyDateInClinicTz(state.nearestExpirationDate);
	const visibleIssuedCerts = showAllIssuedCerts
		? state.issuedCertificates
		: state.issuedCertificates.slice(0, 10);
	const familyTierCashback =
		state.serverCashbackPercent !== null && state.hasFamilyGroup
			? state.serverCashbackPercent
			: null;

	if (!isOpen) return null;
	if (!patientId) {
		return (
			<ResponsiveModalSurface
				open={isOpen}
				onClose={onClose}
				title="Программа лояльности и скидок"
				subtitle={`${clinicLabel}Карточка не выбрана`}
				size="md"
				testId="loyalty-studio-modal"
			>
				<DenteEmptyState
					icon={<Users className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
					title="Пациент не выбран"
					description="Для просмотра баланса бонусов и семейного счёта выберите пациента в расписании или картотеке."
					actionLabel="Закрыть окно"
					onAction={onClose}
				/>
			</ResponsiveModalSurface>
		);
	}

	const ledgerColumns: readonly DenteVirtualColumn<LoyaltyLedgerEntry>[] = [
		{
			key: "date",
			header: "Дата",
			widthClass: "w-[130px]",
			render: (tx) => <span className="font-mono tabular-nums text-xs">{tx.timestampIso}</span>,
		},
		{
			key: "op",
			header: "Операция",
			render: (tx) => <span className="text-[var(--ink)]">{tx.operationTypeRu}</span>,
		},
		{
			key: "invoice",
			header: "Сумма чека",
			align: "right",
			render: (tx) => <span className="dente-money font-sans tabular-nums">{formatMoneyMinor(tx.invoiceAmountKop)}</span>,
		},
		{
			key: "points",
			header: "Баллы",
			align: "right",
			render: (tx) => (
				<span
					className="font-mono tabular-nums font-semibold"
					style={{ color: tx.operationType === "expired" ? "var(--bad-fg)" : tx.pointsDeltaRub >= 0 ? "var(--ok-fg)" : "var(--warn-fg)" }}
				>
					{tx.pointsDeltaRub >= 0 ? `+${tx.pointsDeltaRub}` : tx.pointsDeltaRub}
				</span>
			),
		},
		{
			key: "balance",
			header: "Баланс",
			align: "right",
			render: (tx) => <span className="dente-money font-sans tabular-nums">{formatMoneyMajor(tx.balanceAfterRub)}</span>,
		},
		{
			key: "note",
			header: "Примечание",
			render: (tx) => <span className="text-xs text-[var(--ink-muted)]">{tx.noteRu}</span>,
		},
	];

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Программа лояльности и скидок"
			subtitle={`${clinicLabel}${[patientName.trim(), resolvedContextLabel].filter(Boolean).join(" · ")}`}
			size="xl"
			testId="loyalty-studio-modal"
			footer={
				state.activeTab === "balance" ? (
					<div className="w-full flex items-center justify-end gap-2 sm:gap-3 pb-[env(safe-area-inset-bottom)] sm:pb-0">
						<DenteButton
							variant="secondary"
							size="lg"
							onClick={onClose}
							className="shrink-0"
						>
							Отмена
						</DenteButton>
						<DenteButton
							variant="primary"
							size="lg"
							data-testid="loyalty-execute-redemption-btn"
							className="loyalty-primary-cta flex-1 sm:flex-none px-3 sm:px-6 max-sm:text-sm [&>span]:overflow-visible"
							onClick={state.handleApplyPoints}
							leftIcon={<Check className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						>
							{isCompactPhone ? "Применить бонусы" : "Применить бонусы к оплате"}
						</DenteButton>
					</div>
				) : undefined
			}
		>
			<div className="space-y-3">
				<div className="min-[769px]:hidden w-full">
					<DenteSelect
						ariaLabel="Разделы программы лояльности"
						className="[&>button]:max-[769px]:min-h-[44px] [&>button]:max-[769px]:h-11"
						value={state.activeTab}
						onChange={(val) => {
							if (
								val === "balance" ||
								val === "abonements" ||
								val === "family" ||
								val === "certificates" ||
								val === "referrals" ||
								val === "history"
							) {
								state.setActiveTab(val);
							}
						}}
						options={[
							{ value: "balance", label: "Баланс и бонусы" },
							{ value: "abonements", label: "Абонементы" },
							{ value: "family", label: "Семейный счёт" },
							{ value: "certificates", label: "Сертификаты" },
							{ value: "referrals", label: "Приведи друга" },
							{ value: "history", label: "История операций" },
						]}
						testId="loyalty-mobile-tab-select"
					/>
				</div>

				<div className="hidden min-[769px]:block">
					<DenteSegmented<typeof state.activeTab>
						ariaLabel="Разделы программы лояльности"
						size="sm"
						className="w-full overflow-x-auto flex-nowrap dente-tabs-scroll"
						value={state.activeTab}
						onChange={state.setActiveTab}
						options={[
							{ value: "balance", label: "Бонусы", icon: <Sparkles className="w-4 h-4" strokeWidth={1.75} /> },
							{ value: "abonements", label: "Абонементы", icon: <Layers className="w-4 h-4" strokeWidth={1.75} /> },
							{ value: "family", label: "Семейный счёт", icon: <Users className="w-4 h-4" strokeWidth={1.75} /> },
							{ value: "certificates", label: "Сертификаты", icon: <Gift className="w-4 h-4" strokeWidth={1.75} /> },
							{ value: "referrals", label: "Рекомендации", icon: <Award className="w-4 h-4" strokeWidth={1.75} /> },
							{ value: "history", label: "История", icon: <FileText className="w-4 h-4" strokeWidth={1.75} /> },
						]}
					/>
				</div>

				{state.loyaltyLoadError && (
					<div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--ink)]">
						<span>{state.loyaltyLoadError}</span>
						<DenteButton variant="secondary" size="sm" onClick={state.retryLoadLoyalty}>
							Повторить
						</DenteButton>
					</div>
				)}

				{state.activeTab === "balance" && (
					<div className="loyalty-grid-2">
						<div className="loyalty-card">
							<div className="loyalty-card-title">
								<span>Текущий баланс и статус</span>
								<span className="loyalty-tier-badge" style={{ color: state.progression.currentTier.accentColor }}>
									{state.progression.currentTier.badgeLabelRu}
								</span>
							</div>
							<div className="loyalty-hero-balance">
								<span className="loyalty-hero-points font-sans tabular-nums">{formatLoyaltyPointsCount(state.pointsBalance, pointsLocale)}</span>
								<span className="loyalty-hero-unit font-sans tabular-nums whitespace-nowrap">
									{state.serverPointRateRub !== null
										? `бонусов (1 бонус = ${formatMoneyMajor(state.serverPointRateRub)})`
										: "бонусов"}
								</span>
							</div>
							{state.nearestExpiringPoints > 0 && state.daysUntilExpiration !== null && (
								<div className="loyalty-expiring-badge">
									<span className="loyalty-expiring-dot" />
									<span>Сгорит {state.nearestExpiringPoints} бонусов через {state.daysUntilExpiration} дн.{nearestExpirationDateLabel ? ` (${nearestExpirationDateLabel})` : ""}</span>
								</div>
							)}
							{state.lifetimeExpiredPoints > 0 && (
								<div className="loyalty-expired-stat">
									Сгорело по сроку за всё время: {formatLoyaltyPointsCount(state.lifetimeExpiredPoints, pointsLocale)} бонусов
								</div>
							)}
							<p className="loyalty-toggle-desc">{state.progression.currentTier.descriptionRu}</p>
							<div className="flex gap-2">
								<DenteButton
									variant="secondary"
									size="sm"
									className="max-[769px]:min-h-[44px] max-[769px]:h-11"
									onClick={() => state.setIsAccrueOpen(!state.isAccrueOpen)}
									leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
								>
									Начислить бонусы
								</DenteButton>
							</div>
							{state.isAccrueOpen && (
								<div className="flex flex-wrap items-center gap-2 mt-1">
									<DenteInput
										type="number"
										value={state.accrueInputRub}
										onChange={(e) => state.setAccrueInputRub(e.target.value)}
										placeholder="Сумма бонусов (напр. 500)"
										className="max-[769px]:min-h-[44px] max-[769px]:h-11"
										containerClassName="flex-1 min-w-[160px]"
									/>
									<DenteButton
										variant="secondary"
										size="md"
										className="max-[769px]:min-h-[44px] max-[769px]:h-11"
										onClick={state.handleAccruePoints}
									>
										Начислить
									</DenteButton>
								</div>
							)}
							{state.progression.nextTier && (
								<div>
									<div className="loyalty-fiscal-row mb-1">
										<span>До уровня «{formatLoyaltyTierTitle(state.progression.nextTier.nameRu)}»</span>
										<span className="dente-money font-sans tabular-nums whitespace-nowrap">{formatMoneyMinor(state.progression.remainingToNextTierKop)}</span>
									</div>
									<div className="loyalty-progress-track">
										<div className="loyalty-progress-bar" style={{ width: `${state.progression.progressPercent}%` }} />
									</div>
								</div>
							)}
							<div className="loyalty-toggle-row gap-3">
								<div className="loyalty-toggle-label min-w-0 flex-1">
									<span className="loyalty-toggle-title">Врачебная гарантия и скидка 100%</span>
									<span className="loyalty-toggle-desc">Разрешить списание бонусов до 100% суммы счёта</span>
								</div>
								<DenteCheckbox
									checked={state.isDoctorOverride}
									onCheckedChange={state.setIsDoctorOverride}
									containerClassName="shrink-0"
									className="shrink-0 [&_span[aria-hidden=true]]:border-[var(--ink-2)] [&_span[aria-hidden=true]]:border-[1.5px] [&_span[aria-hidden=true]]:shrink-0"
									aria-label="Врачебная гарантия и скидка 100%"
								/>
							</div>
						</div>

						<div className="loyalty-card">
							<div className="loyalty-card-title">
								<span>Оплата бонусами на кассе</span>
								<span className="text-xs text-[var(--ink-muted)] font-sans tabular-nums">
									Счёт: {formatMoneyMinor(currentInvoiceAmountKop)}
								</span>
							</div>
							<div className="grid grid-cols-3 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-2">
								{QUICK_REDEMPTION_PRESETS_RUB.map((amt) => (
									<DenteButton
										key={amt}
										variant="secondary"
										size="sm"
										className={`w-full px-1.5 whitespace-nowrap max-[769px]:min-h-[44px] max-[769px]:h-11 [&>span]:overflow-visible ${
											state.requestedPointsRub === amt
												? "bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold"
												: ""
										}`}
										onClick={() => state.setRequestedPointsRub(amt)}
									>
										<span className="dente-money font-sans tabular-nums whitespace-nowrap">
											{formatMoneyMajor(amt)}
										</span>
									</DenteButton>
								))}
								<DenteButton
									variant="secondary"
									size="sm"
									className="col-span-2 sm:col-span-1 w-full sm:w-auto px-3 whitespace-nowrap shrink-0 max-[769px]:min-h-[44px] max-[769px]:h-11 [&>span]:overflow-visible"
									onClick={() => state.setRequestedPointsRub(state.redemption.maxAllowedRedemptionRub)}
								>
									Максимум
								</DenteButton>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<DenteInput
									type="number"
									value={state.requestedPointsRub || ""}
									onChange={(e) => state.setRequestedPointsRub(Math.max(0, Number(e.target.value)))}
									placeholder="Сумма бонусов"
									className="max-[769px]:min-h-[44px] max-[769px]:h-11"
									containerClassName="flex-1 min-w-[140px]"
								/>
								<span className="text-sm font-semibold text-[var(--ink-muted)] font-sans tabular-nums">
									из {formatMoneyMajor(state.activeEffectiveBalanceRub)}
								</span>
							</div>
							<div className="loyalty-fiscal-box">
								<div className="loyalty-fiscal-row">
									<span>Счёт до скидки:</span>
									<span className="dente-money font-sans tabular-nums">{formatMoneyMinor(currentInvoiceAmountKop)}</span>
								</div>
								<div className="loyalty-fiscal-row">
									<span>Оплата бонусами в чеке:</span>
									<span className="dente-money text-[var(--primary-text)] font-semibold font-sans tabular-nums">
										{state.redemption.actualRedeemedPointsKop > 0
											? `${RU_MONEY_MINUS}${formatMoneyMinor(state.redemption.actualRedeemedPointsKop)}`
											: formatMoneyMinor(0)}
									</span>
								</div>
								<div className="loyalty-fiscal-row total">
									<span>К оплате картой или наличными:</span>
									<span className="dente-money font-sans tabular-nums">{formatMoneyMinor(state.redemption.remainingPayableKop)}</span>
								</div>
							</div>
						</div>
						<div className="md:col-span-2">
							<LoyaltyAdvancedBonusPanel
								patientId={patientId}
								currentInvoiceAmountKop={currentInvoiceAmountKop}
								activeHolds={state.activeHolds}
								paidPayments={state.paidPayments}
								serverCashbackPercent={state.serverCashbackPercent}
								onBalanceChanged={state.retryLoadLoyalty}
							/>
						</div>
					</div>
				)}

				{state.activeTab === "abonements" && (
					<LoyaltyAbonementsTab
						patientId={patientId}
						onMutated={state.retryLoadLoyalty}
						currencyCode={effectiveCurrency}
						locale={effectiveLocale}
					/>
				)}

				{state.activeTab === "family" && (
					<div className="loyalty-card">
						{state.hasFamilyGroup && state.familyMembers.length > 0 ? (
							<>
								<div className="loyalty-card-title">
									<span>Семейный баланс: «{state.familyPool.familyName}»</span>
									<span className="loyalty-hero-points text-2xl font-sans tabular-nums">
										{formatLoyaltyPointsCount(state.familyPool.totalPooledPoints, pointsLocale)} бонусов
									</span>
								</div>
								<p className="loyalty-toggle-desc">Единый кошелёк семьи позволяет оплачивать лечение любого родственника без комиссии.</p>
								<div className="loyalty-family-list">
									{state.familyPool.members.map((m) => (
										<div
											key={m.patientId}
											className={`loyalty-family-item ${state.selectedFamilyMemberId === m.patientId ? "selected" : ""}`}
										>
											<div>
												<div className="font-semibold text-[var(--ink)]">{m.fullName}</div>
												<div className="text-xs text-[var(--ink-muted)]">
													{m.roleRu} • Баланс: {formatMoneyMajor(m.individualPointsBalance)}
												</div>
											</div>
											<DenteButton
												variant={state.selectedFamilyMemberId === m.patientId ? "secondary" : "ghost"}
												size="sm"
												onClick={() => state.setSelectedFamilyMemberId(state.selectedFamilyMemberId === m.patientId ? null : m.patientId)}
											>
												{state.selectedFamilyMemberId === m.patientId ? "Выбран для списания" : "Выбрать для списания"}
											</DenteButton>
										</div>
									))}
								</div>
								<div className="flex gap-2 mt-2">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => state.setIsCreateFamilyOpen(!state.isCreateFamilyOpen)}
										leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
									>
										Привязать родственника
									</DenteButton>
								</div>
								{state.isCreateFamilyOpen && (
									<div className="loyalty-create-family-form">
										<div className="loyalty-card-title"><span>Привязка родственника</span></div>
										<div className="flex flex-wrap items-center gap-2">
											<DenteInput
												type="text"
												value={state.relativePatientIdInput}
												onChange={(e) => state.setRelativePatientIdInput(e.target.value)}
												placeholder="Телефон или ФИО родственника"
												containerClassName="flex-1 min-w-[180px]"
											/>
											<DenteSelect
												ariaLabel="Степень родства"
												value={state.relativeRoleInput}
												onChange={state.setRelativeRoleInput}
												className="w-44 max-md:w-full shrink-0"
												options={[
													{ value: "Супруг / Супруга", label: "Супруг / Супруга" },
													{ value: "Ребёнок", label: "Ребёнок" },
													{ value: "Родитель", label: "Родитель" },
													{ value: "Член семьи", label: "Член семьи" },
												]}
											/>
											<DenteButton variant="secondary" size="md" onClick={state.handleLinkRelative}>
												Привязать
											</DenteButton>
										</div>
									</div>
								)}
							</>
						) : (
							<DenteEmptyState
								icon={<Users className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
								title="Пациент не состоит в семейной группе"
								description={`Объедините родственников в общий семейный счёт, чтобы оплачивать лечение близких с единого накопительного баланса${familyTierCashback !== null ? ` с повышенным кэшбэком ${familyTierCashback}%` : ""}.`}
								actionLabel={!state.isCreateFamilyOpen ? "Создать семейный счёт" : undefined}
								onAction={!state.isCreateFamilyOpen ? () => state.setIsCreateFamilyOpen(true) : undefined}
								actionIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
							>
								{state.isCreateFamilyOpen && (
									<div className="loyalty-create-family-form w-full max-w-md mt-2">
										<div className="flex flex-wrap items-center gap-2">
											<DenteInput
												type="text"
												value={state.newFamilyGroupName}
												onChange={(e) => state.setNewFamilyGroupName(e.target.value)}
												placeholder={patientName.trim() ? `Например: Семья ${patientName.trim().split(" ")[0]}` : "Название семейного кошелька"}
												containerClassName="flex-1 min-w-[180px]"
											/>
											<DenteButton variant="secondary" size="md" onClick={state.handleCreateFamilyGroup}>
												Создать группу
											</DenteButton>
										</div>
									</div>
								)}
							</DenteEmptyState>
						)}
					</div>
				)}

				{state.activeTab === "certificates" && (
					<div className="loyalty-grid-2">
						<div className="loyalty-card">
							<div className="loyalty-card-title"><span>Активация подарочного сертификата</span></div>
							<div className="flex flex-wrap items-center gap-2">
								<DenteInput
									type="text"
									value={state.certSerial}
									onChange={(e) => state.setCertSerial(e.target.value)}
									placeholder="XXXX-XXXX-XXXX-XXXX"
									containerClassName="flex-1 min-w-[180px]"
								/>
								<DenteButton variant="secondary" size="md" onClick={state.handleVerifyCertificate}>
									Проверить
								</DenteButton>
							</div>
							{state.certFeedback && (
								<div className="text-xs font-semibold text-[var(--primary-text)]">{state.certFeedback}</div>
							)}
							{state.verifiedCertificate && state.verifiedCertificate.currentBalanceKop > 0 && (
								<div className="mt-3 pt-3 border-t border-[var(--line)]">
									<DenteButton
										variant="primary"
										size="md"
										className="loyalty-primary-cta w-full"
										onClick={state.handleRedeemCertificate}
									>
										Зачесть сертификат в счёт ({formatMoneyMinor(currentInvoiceAmountKop > 0 ? Math.min(state.verifiedCertificate.currentBalanceKop, currentInvoiceAmountKop) : state.verifiedCertificate.currentBalanceKop)})
									</DenteButton>
									<div className="text-xs text-[var(--ink-muted)] text-center mt-1">
										Зачёт номинала сертификата при оформлении чека
									</div>
								</div>
							)}
						</div>
						<div className="loyalty-card">
							<div className="loyalty-card-title"><span>Номиналы сертификатов в клинике</span></div>
							<p className="loyalty-toggle-desc mb-2">Оформление продажи сертификата через кассу клиники или прямой выпуск.</p>
							<div className="flex flex-col gap-2">
								{GIFT_CERTIFICATE_CATALOG.filter((c) => !c.isCustomNominal).map((c) => {
									const displayCertTitle = resolveLoyaltyCertificateDisplayTitle(
										c,
										effectiveCurrency,
										formatMoneyMinor,
									);
									return (
										<div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
											<div className="min-w-0">
												<div className="font-semibold text-[var(--ink)] text-sm truncate">{displayCertTitle}</div>
												<div className="text-xs text-[var(--ink-muted)] truncate">{c.descriptionRu}</div>
											</div>
											<div className="flex items-center gap-2.5 shrink-0">
												<span className="dente-money text-[var(--primary-text)] font-semibold font-sans tabular-nums">{formatMoneyMinor(c.nominalKop)}</span>
												<DenteButton variant="secondary" size="sm" onClick={() => state.handleIssueCertificate(c.nominalKop, displayCertTitle)}>
													Оформить
												</DenteButton>
											</div>
										</div>
									);
								})}
								{GIFT_CERTIFICATE_CATALOG.filter((c) => c.isCustomNominal).map((c) => (
									<div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-[var(--paper-soft)] rounded-lg border border-dashed border-[var(--line)]">
										<div className="min-w-0">
											<div className="font-semibold text-[var(--ink)] text-sm truncate">{c.titleRu}</div>
											<div className="text-xs text-[var(--ink-muted)] truncate">{c.descriptionRu}</div>
										</div>
										<span className="text-xs text-[var(--ink-muted)] shrink-0">Сумма на кассе</span>
									</div>
								))}
							</div>
						</div>
						{state.issuedCertificates.length > 0 && (
							<div className="loyalty-card mt-3">
								<div className="loyalty-card-title"><span>Выпущенные сертификаты ({state.issuedCertificates.length})</span></div>
								<div className="flex flex-col gap-2">
									{visibleIssuedCerts.map((cert) => (
										<div key={cert.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-[var(--paper)] rounded-lg border border-[var(--line)] text-sm">
											<span className="font-mono tabular-nums text-[var(--ink)]">{cert.serialNumber}</span>
											<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)]">{formatMoneyMinor(cert.currentBalanceKop)}</span>
										</div>
									))}
									{state.issuedCertificates.length > 10 && (
										<DenteButton
											variant="ghost"
											size="sm"
											className="self-start max-[769px]:min-h-[44px]"
											onClick={() => setShowAllIssuedCerts((prev) => !prev)}
											data-testid="loyalty-certs-show-all-btn"
										>
											{showAllIssuedCerts
												? "Свернуть список"
												: `Показать все (${state.issuedCertificates.length})`}
										</DenteButton>
									)}
								</div>
							</div>
						)}
					</div>
				)}

				{state.activeTab === "referrals" && (
					<div className="loyalty-grid-2">
						<div className="loyalty-card">
							<div className="loyalty-card-title"><span>{REFERRAL_HYGIENE_1000_PRESET.titleRu}</span></div>
							<p className="loyalty-toggle-desc">{REFERRAL_HYGIENE_1000_PRESET.descriptionRu}</p>
							<div className="loyalty-referral-link-box mt-2">
								<span className="text-xs font-semibold text-[var(--ink-muted)]">Персональная реферальная ссылка:</span>
								<div className="flex items-center gap-2 mt-1">
									<DenteInput type="text" readOnly value={state.patientReferralLink || state.referralShareCode} placeholder="Загрузка персональной ссылки" containerClassName="flex-1" />
									<DenteButton
										variant="secondary"
										size="md"
										onClick={state.handleCopyReferralLink}
										title="Копировать ссылку"
										aria-label="Копировать ссылку"
										className="max-[769px]:min-h-[44px] max-[769px]:h-11 max-[769px]:min-w-[44px]"
										leftIcon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
									/>
								</div>
							</div>
							<div className="loyalty-qr-card">
								<div className="loyalty-qr-badge"><QrCode className="w-9 h-9 text-[var(--primary-text)]" strokeWidth={1.5} /></div>
								<div>
									<div className="text-sm font-semibold text-[var(--ink)]">QR-код рекомендации</div>
									<div className="text-xs text-[var(--ink-muted)]">Пациент может отсканировать код прямо с экрана смартфона</div>
								</div>
							</div>
						</div>
						<div className="loyalty-card">
							<div className="loyalty-card-title"><span>Пригласить друга по SMS или мессенджеру</span></div>
							<p className="loyalty-toggle-desc">
								{state.referralCampaignTerms
									? `Подарите другу ${formatLoyaltyPointsCount(state.referralCampaignTerms.refereeWelcomePoints, pointsLocale)} бонусов на первый визит. При оплате от ${formatMoneyMajor(state.referralCampaignTerms.minFirstSpendThresholdRub)} вы получите ${formatLoyaltyPointsCount(state.referralCampaignTerms.referrerTier1Points, pointsLocale)} бонусов.`
									: "Бонусы приглашённому другу и рекомендателю начисляются автоматически по условиям активной программы клиники."}
							</p>
							<div className="flex flex-wrap items-center gap-2 mt-2">
								<DenteInput
									type="text"
									value={state.refFriendName}
									onChange={(e) => state.setRefFriendName(e.target.value)}
									placeholder="Имя друга"
									containerClassName="flex-1 min-w-[140px]"
								/>
								<DenteInput
									type="tel"
									value={state.refFriendPhone}
									onChange={(e) => state.setRefFriendPhone(e.target.value)}
									placeholder={samplePhonePlaceholder}
									containerClassName="flex-1 min-w-[150px]"
								/>
								<DenteButton variant="secondary" size="md" onClick={state.handleSendReferralInvite}>
									Подарить
								</DenteButton>
							</div>
							{state.referralsList.length > 0 && (
								<div className="mt-3 pt-3 border-t border-[var(--line)] space-y-1.5">
									<div className="text-xs font-semibold text-[var(--ink-muted)]">Приглашённые пациенты</div>
									{state.referralsList.map((ref) => (
										<div key={ref.id} className="flex items-center justify-between gap-2 text-xs">
											<span className="text-[var(--ink)] truncate">{ref.invitedPatientName}</span>
											<span className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--ink-muted)] shrink-0">
												{ref.isRewardCredited
													? ref.rewardRub !== null
														? `Начислено ${formatMoneyMajor(ref.rewardRub)}`
														: "Бонус начислен"
													: "Ожидает оплаты"}
											</span>
										</div>
									))}
								</div>
							)}
						</div>
						<div className="md:col-span-2">
							<LoyaltyReferralActionsCard
								patientId={patientId}
								paidPayments={state.paidPayments}
								onReferralUpdated={state.retryLoadLoyalty}
							/>
						</div>
					</div>
				)}

				{state.activeTab === "history" && (
					<div className="loyalty-card space-y-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-sm font-semibold text-[var(--ink)]">Реестр начислений и списаний</span>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={state.handleDownloadCsv}
								leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
							>
								Выгрузить CSV
							</DenteButton>
						</div>
						<DenteVirtualTable<LoyaltyLedgerEntry>
							rows={[...state.ledger]}
							columns={ledgerColumns}
							getRowKey={(tx) => tx.id}
							rowHeightPx={52}
							containerHeightPx={360}
							emptyState={
								<DenteEmptyState
									icon={<FileText className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
									title="Операций с бонусами пока нет"
								/>
							}
							renderMobileCard={(tx) => (
								<div className="space-y-1.5">
									<div className="flex items-center justify-between gap-2">
										<span className="font-semibold text-sm text-[var(--ink)]">{tx.operationTypeRu}</span>
										<span
											className="font-mono tabular-nums text-sm font-semibold"
											style={{ color: tx.operationType === "expired" ? "var(--bad-fg)" : tx.pointsDeltaRub >= 0 ? "var(--ok-fg)" : "var(--warn-fg)" }}
										>
											{tx.pointsDeltaRub >= 0 ? `+${tx.pointsDeltaRub}` : tx.pointsDeltaRub}
										</span>
									</div>
									<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] tabular-nums">
										<span className="font-mono">{tx.timestampIso}</span>
										<span className="font-sans tabular-nums">Баланс: {formatMoneyMajor(tx.balanceAfterRub)}</span>
									</div>
									{tx.noteRu ? <div className="text-xs text-[var(--ink-muted)]">{tx.noteRu}</div> : null}
								</div>
							)}
						/>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default LoyaltyStudioModal;
