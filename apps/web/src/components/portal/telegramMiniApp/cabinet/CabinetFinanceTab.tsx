import React, { memo } from "react";
import { getCurrencySpec, type WorldCurrencyCode } from "@dental/shared";
import { Gift, Share2 } from "lucide-react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../ui/DenteButton";

export interface CabinetFinanceTabProps {
	readonly bonusBalance: number;
	readonly depositBalance: number;
	readonly isDemo: boolean;
	readonly onShareReferral?: (() => void) | undefined;
	readonly referralGiftAmount?: number | undefined;
	readonly referralRewardBonus?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CabinetFinanceTab: React.FC<CabinetFinanceTabProps> = memo(({
	bonusBalance,
	depositBalance,
	isDemo,
	onShareReferral,
	referralGiftAmount,
	referralRewardBonus,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
	};
	const fmt = (amount: number) => formatMajorDisplayMoney(amount, moneyOpts);
	const fmtPlain = (amount: number) =>
		effectiveCurrency === "RUB" ? fmt(amount).replace(/\u00a0/g, " ") : fmt(amount);
	const intlCount = new Intl.NumberFormat(
		effectiveLocale ?? getCurrencySpec(effectiveCurrency).defaultLocale,
	);
	const hasConfiguredReferralOffer =
		typeof referralGiftAmount === "number" &&
		referralGiftAmount > 0 &&
		typeof referralRewardBonus === "number" &&
		referralRewardBonus > 0;
	const giftLabel = hasConfiguredReferralOffer ? fmtPlain(referralGiftAmount) : null;
	const rewardLabel = hasConfiguredReferralOffer ? intlCount.format(referralRewardBonus) : null;

	return (
		<main className="tg-tab-content pb-24">
			<div className="tg-section-header">
				<div>
					<h2 className="tg-section-title">Финансы и бонусы</h2>
					<p className="tg-section-desc">
						Баланс клиники, кэшбэк и программа «Приведи друга»
					</p>
				</div>
			</div>

			{/* Карточка баланса */}
			<div className="tg-finance-balance-card">
				<div className="flex justify-between items-center mb-2">
					<span className="text-xs text-[var(--tg-text-muted)]">Бонусный счёт DENTE</span>
					<span className="text-xs font-bold text-[var(--primary-text)]">
						{effectiveCurrency === "RUB"
							? "1 бонус = 1 рубль"
							: `1 бонус = 1 ${getCurrencySpec(effectiveCurrency).symbol}`}
					</span>
				</div>
				<div className="text-3xl font-black text-[var(--tg-text)]">
					{fmt(bonusBalance)}
				</div>

				<div className="mt-4 pt-3 border-t border-[var(--tg-border)] flex justify-between items-center text-xs">
					<span className="text-[var(--tg-text-muted)]">Депозит клиники (аванс):</span>
					<span className="font-bold text-[var(--tg-text)]">{fmt(depositBalance)}</span>
				</div>
			</div>

			{/* Карточка акции приглашения друга */}
			{hasConfiguredReferralOffer && giftLabel && rewardLabel ? (
			<div className="tg-referral-card">
				<div className="flex items-center gap-2 mb-2">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold">
						<Gift size={16} aria-hidden="true" />
					</div>
					<div>
						<div className="text-sm font-bold text-[var(--tg-text)]">{`Подари другу ${giftLabel}`}</div>
						<div className="text-xs text-[var(--tg-text-muted)]">{`И получи +${rewardLabel} бонусов на счёт`}</div>
					</div>
				</div>
				<p className="text-xs text-[var(--tg-text-muted)] leading-relaxed mb-3">
					{`Ваш друг получит сертификат на ${giftLabel} на первый визит или комплексную чистку, а вы — ${rewardLabel} бонусов после его записи.`}
				</p>
				{onShareReferral ? (
					<DenteButton
						variant="primary"
						size="md"
						fullWidth
						onClick={onShareReferral}
						leftIcon={<Share2 className="w-4 h-4 shrink-0" />}
					>
						Отправить приглашение другу в Telegram
					</DenteButton>
				) : (
					<div className="text-xs text-[var(--tg-text-muted)] rounded-xl bg-[var(--tg-card-inner)] px-3 py-2">
						Реферальная ссылка появится после настройки Telegram-бота клиники.
					</div>
				)}
			</div>
			) : onShareReferral ? (
			<div className="tg-referral-card">
				<div className="flex items-center gap-2 mb-2">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold">
						<Gift size={16} aria-hidden="true" />
					</div>
					<div>
						<div className="text-sm font-bold text-[var(--tg-text)]">Пригласите друга в клинику</div>
						<div className="text-xs text-[var(--tg-text-muted)]">Условия бонусов определяются программой лояльности клиники</div>
					</div>
				</div>
				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					onClick={onShareReferral}
					leftIcon={<Share2 className="w-4 h-4 shrink-0" />}
				>
					Отправить приглашение другу в Telegram
				</DenteButton>
			</div>
			) : (
			<div className="tg-referral-card">
				<div className="text-xs text-[var(--tg-text-muted)] rounded-xl bg-[var(--tg-card-inner)] px-3 py-2">
					Реферальная ссылка появится после настройки программы лояльности и Telegram-бота клиники.
				</div>
			</div>
			)}

			{/* Детализация начислений и списаний */}
			<div className="tg-grouped-card p-4">
				<div className="text-xs font-semibold text-[var(--tg-text-muted)] mb-3">
					История начислений и операций:
				</div>

				{isDemo ? (
					<div className="space-y-3">
						<div className="flex justify-between items-center text-xs pb-2 border-b border-[var(--tg-border)]">
							<div>
								<div className="font-bold text-[var(--tg-text)]">{`+${fmtPlain(1250)} — Кэшбэк 5% за профгигиену`}</div>
								<div className="text-[11px] text-[var(--tg-text-muted)]">28 сентября 2026</div>
							</div>
							<span className="text-xs font-bold text-[var(--ok-fg)]">{`+${intlCount.format(1250)}`}</span>
						</div>

						<div className="flex justify-between items-center text-xs pb-2 border-b border-[var(--tg-border)]">
							<div>
								<div className="font-bold text-[var(--tg-text)]">{`+${fmtPlain(500)} — Бонус за друга (Михаил)`}</div>
								<div className="text-[11px] text-[var(--tg-text-muted)]">14 сентября 2026</div>
							</div>
							<span className="text-xs font-bold text-[var(--ok-fg)]">{`+${intlCount.format(500)}`}</span>
						</div>

						<div className="flex justify-between items-center text-xs pb-2 border-b border-[var(--tg-border)]">
							<div>
								<div className="font-bold text-[var(--tg-text)]">{`+${fmtPlain(1000)} — Приветственный бонус`}</div>
								<div className="text-[11px] text-[var(--tg-text-muted)]">01 сентября 2026</div>
							</div>
							<span className="text-xs font-bold text-[var(--ok-fg)]">{`+${intlCount.format(1000)}`}</span>
						</div>
					</div>
				) : (
					<div className="text-xs text-[var(--tg-text-muted)] py-3 text-center">
						Операций по программе лояльности пока не зарегистрировано
					</div>
				)}
			</div>
		</main>
	);
});

CabinetFinanceTab.displayName = "CabinetFinanceTab";
