/**
 * DENTE POCKET CLINIC — EMR & PATIENT RETENTION TAB
 * (DOMAIN: Health Index, Next Visit, Referrals & NPS Survey)
 */

import React from "react";
import { getCurrencySpec, type WorldCurrencyCode } from "@dental/shared";
import { Check, Clock, Gift, Share2, Star } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DenteButton } from "../../ui/DenteButton";

export interface TelegramEmrVisitSummary {
	readonly dateLabel: string;
	readonly statusLabel?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly cabinetName?: string | undefined;
}

export interface TelegramEmrPlanItem {
	readonly label: string;
	readonly completed: boolean;
}

export interface TelegramEmrTabProps {
	npsScore: number | null;
	npsSubmitted: boolean;
	onRateNps: (score: number) => void;
	onShareReferral?: (() => void) | undefined;
	treatmentPlanProgressPercent?: number | undefined;
	treatmentPlanItems?: readonly TelegramEmrPlanItem[] | undefined;
	upcomingVisit?: TelegramEmrVisitSummary | null | undefined;
	onBookAppointment?: (() => void) | undefined;
	referralGiftAmount?: number | undefined;
	referralRewardBonus?: number | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

const DEMO_PLAN_ITEMS: readonly TelegramEmrPlanItem[] = [
	{ label: "Профгигиена полости рта (завершено)", completed: true },
	{ label: "Терапия кариеса зубов 16, 26 (завершено)", completed: true },
	{ label: "Контрольный осмотр и герметизация (ожидает)", completed: false },
];

export const TelegramEmrTab: React.FC<TelegramEmrTabProps> = ({
	npsScore,
	npsSubmitted,
	onRateNps,
	onShareReferral,
	treatmentPlanProgressPercent,
	treatmentPlanItems,
	upcomingVisit,
	onBookAppointment,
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
	const isRuClinic =
		currencyCode !== undefined
			? currencyCode === "RUB"
			: clinicLocale.countryCode === "RU";
	const fmt = (amount: number) =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
		});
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
	const isDemo = isDemoShowcaseMode();
	const effectivePlanItems =
		treatmentPlanItems !== undefined
			? treatmentPlanItems
			: isDemo
				? DEMO_PLAN_ITEMS
				: [];
	const effectiveProgressPercent =
		treatmentPlanProgressPercent !== undefined
			? Math.max(0, Math.min(100, Math.round(treatmentPlanProgressPercent)))
			: effectivePlanItems.length > 0
				? Math.round(
						(effectivePlanItems.filter((item) => item.completed).length /
							effectivePlanItems.length) *
							100,
					)
				: null;
	const effectiveUpcomingVisit: TelegramEmrVisitSummary | null =
		upcomingVisit !== undefined
			? upcomingVisit
			: isDemo
				? {
						dateLabel: "Демо-визит · выберите удобную дату",
						statusLabel: "Демо-просмотр",
					}
				: null;

	return (
		<main className="tg-tab-content">
			<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
				<div className="flex items-center justify-between mb-2">
					<div className="text-xs font-medium text-[var(--tg-text-muted)]">План лечения</div>
					{effectiveProgressPercent !== null ? (
						<span className="text-xs font-bold text-[var(--primary-text)]">
							{effectiveProgressPercent}% выполнено
						</span>
					) : null}
				</div>
				{effectivePlanItems.length > 0 && effectiveProgressPercent !== null ? (
					<>
						<div className="w-full bg-[var(--tg-card-inner)] h-2.5 rounded-full overflow-hidden mb-3">
							<div
								className="bg-[var(--primary)] h-full rounded-full transition-all duration-500"
								style={{ width: `${effectiveProgressPercent}%` }}
							/>
						</div>
						<div className="text-xs text-[var(--tg-text-muted)] space-y-1">
							{effectivePlanItems.map((item) => (
								<div
									key={item.label}
									className={
										item.completed
											? "flex items-center gap-1.5 text-[var(--ok-fg)]"
											: "flex items-center gap-1.5 text-[var(--warn-fg)]"
									}
								>
									{item.completed ? <Check size={14} /> : <Clock size={14} />}
									<span>{item.label}</span>
								</div>
							))}
						</div>
					</>
				) : (
					<p className="text-xs text-[var(--tg-text-muted)] m-0 leading-relaxed">
						Этапы лечения появятся здесь после осмотра и согласования плана с врачом.
					</p>
				)}
			</div>

			<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
				<div className="flex items-center justify-between mb-2">
					<span className="text-xs font-medium text-[var(--primary-text)]">Ближайший визит</span>
					{effectiveUpcomingVisit?.statusLabel ? (
						<span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/30">
							{effectiveUpcomingVisit.statusLabel}
						</span>
					) : null}
				</div>
				{effectiveUpcomingVisit ? (
					<>
						<div className="text-base font-bold text-[var(--tg-text)]">
							{effectiveUpcomingVisit.dateLabel}
						</div>
						{effectiveUpcomingVisit.doctorName || effectiveUpcomingVisit.cabinetName ? (
							<div className="text-xs text-[var(--tg-text-muted)] mt-1">
								{[
									effectiveUpcomingVisit.doctorName
										? `Врач: ${effectiveUpcomingVisit.doctorName}`
										: null,
									effectiveUpcomingVisit.cabinetName ?? null,
								]
									.filter(Boolean)
									.join(" · ")}
							</div>
						) : null}
					</>
				) : (
					<div className="space-y-2.5">
						<p className="text-xs text-[var(--tg-text-muted)] m-0 leading-relaxed">
							Активных записей пока нет. Выберите удобное время для визита в клинику.
						</p>
						{onBookAppointment ? (
							<DenteButton variant="secondary" size="sm" onClick={onBookAppointment}>
								Записаться на приём
							</DenteButton>
						) : null}
					</div>
				)}
			</div>

		{hasConfiguredReferralOffer && giftLabel && rewardLabel ? (
		<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
			<div className="flex items-center gap-2 mb-2">
				<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold"><Gift size={16} aria-hidden="true" /></div>
				<div>
					<div className="text-sm font-bold text-[var(--tg-text)]">{`Подари другу ${giftLabel}`}</div>
					<div className="text-xs text-[var(--tg-text-muted)]">{`И получи +${rewardLabel} бонусов на свой счёт`}</div>
				</div>
			</div>
			<p className="text-xs text-[var(--tg-text-muted)] leading-relaxed mb-3">
				{`Сертификат на ${giftLabel} другу, а вам — ${rewardLabel} бонусов после его записи.`}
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
		<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
			<div className="flex items-center gap-2 mb-2">
				<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center font-bold"><Gift size={16} aria-hidden="true" /></div>
				<div>
					<div className="text-sm font-bold text-[var(--tg-text)]">Пригласите друга в клинику</div>
					<div className="text-xs text-[var(--tg-text-muted)]">Размер бонусов зависит от программы лояльности клиники</div>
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
		<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
			<div className="text-xs text-[var(--tg-text-muted)] rounded-xl bg-[var(--tg-card-inner)] px-3 py-2">
				Реферальная ссылка появится после настройки программы лояльности и Telegram-бота клиники.
			</div>
		</div>
		)}

		<div className="bg-[var(--tg-card-bg)] border border-[var(--tg-border)] rounded-2xl p-4 shadow-sm">
			<div className="text-sm font-bold text-[var(--tg-text)] mb-1">Оценка недавнего визита</div>
			<div className="text-xs text-[var(--tg-text-muted)] mb-3">Насколько вы довольны качеством лечения и сервисом?</div>

			{npsSubmitted ? (
				<div className="p-3 bg-[var(--tg-card-inner)] rounded-xl text-center space-y-2">
					<div className="text-xs text-[var(--primary-text)] font-bold">
						{npsScore === 5 ? "Спасибо за высшую оценку 5/5!" : "Спасибо за ваш отзыв!"}
					</div>
					<p className="text-[11px] text-[var(--tg-text-muted)]">
						{npsScore === 5
							? isRuClinic
								? "Поддержите клинику отзывом на картах Яндекс или 2GIS."
								: "Поддержите клинику отзывом на картах или в каталоге врачей."
							: "Руководство клиники уже уведомлено."}
					</p>
				</div>
			) : (
				<div className="flex justify-between gap-1.5">
					{[1, 2, 3, 4, 5].map((star) => (
						<DenteButton
							key={star}
							variant="secondary"
							size="sm"
							className="flex-1 h-auto py-2.5 flex-col gap-1"
							onClick={() => onRateNps(star)}
						>
							<Star size={18} className={star === 5 ? "text-[var(--warn-fg)] fill-[var(--warn-fg)]" : "text-[var(--tg-text-muted)]"} />
							<span className="text-xs font-bold">{star}</span>
						</DenteButton>
					))}
				</div>
			)}
		</div>
	</main>
	);
};
