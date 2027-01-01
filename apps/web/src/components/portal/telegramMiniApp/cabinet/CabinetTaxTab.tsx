import React, { memo } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { FileCheck2 } from "lucide-react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../ui/DenteButton";

export interface CabinetTaxTabProps {
	readonly taxYear: number;
	readonly totalYearExpense: number;
	readonly calculatedDeduction: number;
	readonly onOpenTaxSheet: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CabinetTaxTab: React.FC<CabinetTaxTabProps> = memo(({
	taxYear,
	totalYearExpense,
	calculatedDeduction,
	onOpenTaxSheet,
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
	const isRub = effectiveCurrency === "RUB";
	const rfMaxRefundFormatted = isRub
		? formatMajorDisplayMoney(19500, {
				currencyCode: "RUB",
				locale: "ru-RU",
				trimWholeFraction: true,
			})
		: "";

	if (!isRub) {
		return (
			<main className="tg-tab-content pb-24">
				<div className="tg-section-header">
					<div>
						<h2 className="tg-section-title">Документы об оплате</h2>
						<p className="tg-section-desc">
							Сводка фактических оплат за {taxYear} год для вашей налоговой службы
						</p>
					</div>
				</div>
				<div className="tg-tax-hero-card">
					<div className="flex items-center justify-between mb-3">
						<span className="tg-tax-period-tag">Период: {taxYear}</span>
						<span className="tg-fns-law-pill">Расчёт в {effectiveCurrency}</span>
					</div>
					<div className="text-xs text-[var(--tg-text-muted)]">Оплачено за лечение за {taxYear} год:</div>
					<div className="text-2xl font-black text-[var(--tg-text)] mt-0.5">
						{formatMajorDisplayMoney(totalYearExpense, moneyOpts)}
					</div>
					<p className="text-[11px] text-[var(--tg-text-muted)] mt-3">
						Правила и лимиты налогового вычета зависят от страны клиники. Уточните порядок подачи в местной налоговой службе.
					</p>
				</div>
			</main>
		);
	}

	return (
		<main className="tg-tab-content pb-24">
			<div className="tg-section-header">
				<div>
					<h2 className="tg-section-title">Налоговый вычет 13% (НДФЛ)</h2>
					<p className="tg-section-desc">
						{`Верните до ${rfMaxRefundFormatted} за стоматологическое лечение через налоговый вычет`}
					</p>
				</div>
			</div>

			{/* Главная карточка расчета вычета */}
			<div className="tg-tax-hero-card">
				<div className="flex items-center justify-between mb-3">
					<span className="tg-tax-period-tag">Налоговый период: {taxYear} год</span>
					<span className="tg-fns-law-pill">Официальная справка</span>
				</div>

				<div className="text-xs text-[var(--tg-text-muted)]">Оплачено за лечение за {taxYear} год:</div>
				<div className="text-2xl font-black text-[var(--tg-text)] mt-0.5">
					{formatMajorDisplayMoney(totalYearExpense, moneyOpts)}
				</div>

				<div className="tg-deduction-result-box mt-3">
					<div className="text-xs text-[var(--ok-fg)] font-bold">Сумма к возврату на карту (13%):</div>
					<div className="text-3xl font-black text-[var(--ok-fg)] mt-0.5">
						+{formatMajorDisplayMoney(calculatedDeduction, moneyOpts)}
					</div>
					<div className="text-[11px] text-[var(--tg-text-muted)] mt-1">
						Выплата поступает напрямую на ваш расчётный счёт в банке
					</div>
				</div>

				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					className="mt-4"
					onClick={onOpenTaxSheet}
					leftIcon={<FileCheck2 className="w-4 h-4 shrink-0" />}
				>
					Оформить справку для налоговой
				</DenteButton>
			</div>

			{/* Информационный гид в 3 шага */}
			<div className="tg-grouped-card p-4">
				<div className="text-xs font-semibold text-[var(--tg-text-muted)] mb-3">
					Как получить возврат 13% за 3 простых шага:
				</div>

				<div className="space-y-3">
					<div className="flex items-start gap-3">
						<div className="w-6 h-6 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center text-xs font-bold flex-shrink-0">
							1
						</div>
						<div>
							<div className="text-xs font-bold text-[var(--tg-text)]">Сформируйте справку здесь</div>
							<div className="text-[11px] text-[var(--tg-text-muted)]">
								Мы мгновенно подставим все чеки, лицензию клиники и электронную подпись главврача.
							</div>
						</div>
					</div>

					<div className="flex items-start gap-3">
						<div className="w-6 h-6 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center text-xs font-bold flex-shrink-0">
							2
						</div>
						<div>
							<div className="text-xs font-bold text-[var(--tg-text)]">Отправьте в Личный кабинет ФНС</div>
							<div className="text-[11px] text-[var(--tg-text-muted)]">
								Зайдите на nalog.gov.ru или приложение «Налоги ФЛ» и прикрепите готовый файл.
							</div>
						</div>
					</div>

					<div className="flex items-start gap-3">
						<div className="w-6 h-6 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center text-xs font-bold flex-shrink-0">
							3
						</div>
						<div>
							<div className="text-xs font-bold text-[var(--tg-text)]">Получите деньги на карту</div>
							<div className="text-[11px] text-[var(--tg-text-muted)]">
								ФНС проверит заявление в ускоренном порядке (до 30 дней) и переведёт средства.
							</div>
						</div>
					</div>
				</div>
			</div>
		</main>
	);
});

CabinetTaxTab.displayName = "CabinetTaxTab";
