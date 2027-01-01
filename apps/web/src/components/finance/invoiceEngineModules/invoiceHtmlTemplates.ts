import {
	escapeHtml,
	getCurrencySpec,
	majorToMinorUnits,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	formatMinorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../../i18n/formatDisplayMoney";
import { compileCompletedWorksAct } from "./invoiceActCompiler";
import { invoicePrintStyles } from "./invoiceHtmlStyles";
import type { CompletedWorksActParams } from "./invoiceTypes";

function toExactMinorUnits(amount: number, currencyCode: WorldCurrencyCode): bigint {
	if (!Number.isFinite(amount)) return 0n;
	const spec = getCurrencySpec(currencyCode);
	const fixed = amount.toFixed(spec.minorUnitDigits);
	const normalized = /^-0(?:\.0+)?$/.test(fixed) ? "0" : fixed;
	return majorToMinorUnits(normalized, currencyCode);
}

function multiplyMinorByQuantity(unitMinor: bigint, quantity: number): bigint {
	if (!Number.isFinite(quantity) || quantity <= 0) return 0n;
	if (Number.isInteger(quantity)) return unitMinor * BigInt(quantity);
	const raw = quantity.toString();
	const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
	if (!match) {
		const fallbackFixed = quantity.toFixed(6);
		const fm = /^(\d+)(?:\.(\d+))?$/.exec(fallbackFixed);
		if (!fm) return 0n;
		const fracStr = fm[2] ?? "";
		const denom = 10n ** BigInt(fracStr.length);
		const num = BigInt(`${fm[1]}${fracStr}`);
		return (unitMinor * num + denom / 2n) / denom;
	}
	const fracStr = match[2] ?? "";
	const denom = 10n ** BigInt(fracStr.length);
	const num = BigInt(`${match[1]}${fracStr}`);
	return (unitMinor * num + denom / 2n) / denom;
}

/**
 * Generates official printable HTML for Act of Completed Works & Warranty Certificate (A4).
 */
export function generateCompletedActAndWarrantyHtml(
	params: CompletedWorksActParams,
	options?: FormatDisplayMoneyOptions,
): string {
	const summary = compileCompletedWorksAct(params);
	const currencyCode: WorldCurrencyCode = options?.currencyCode ?? "RUB";
	const spec = getCurrencySpec(currencyCode);
	const moneyOpts: FormatDisplayMoneyOptions = {
		currencyCode,
		...(options?.locale !== undefined ? { locale: options.locale } : {}),
	};
	const unitSymbol = spec.symbol;
	let totalNetMinor = 0n;
	const itemRowsHtml = summary.items
		.map((it, idx) => {
			const unitMinor = toExactMinorUnits(it.priceRub, currencyCode);
			const grossMinor = multiplyMinorByQuantity(unitMinor, it.quantity);
			const discMinor = it.discountRub && it.discountRub > 0 ? toExactMinorUnits(it.discountRub, currencyCode) : 0n;
			const netMinor = it.isWarranty ? 0n : grossMinor > discMinor ? grossMinor - discMinor : 0n;
			totalNetMinor += netMinor;
			const safeName = escapeHtml(it.name);
			const nameDisplay = it.isWarranty
				? `${safeName} <span style="color: #0f766e; font-weight: bold;">[ГАРАНТИЙНАЯ ПЕРЕДЕЛКА 100%]</span>`
				: safeName;
			return `<tr><td class="num-cell">${idx + 1}</td><td class="num-cell">${escapeHtml(it.code804n || "—")}</td><td class="num-cell font-bold">${escapeHtml(it.toothNumber || "—")}</td><td>${nameDisplay}</td><td class="num-cell">${escapeHtml(it.quantity)}</td><td class="money-cell">${escapeHtml(formatMinorDisplayMoney(unitMinor, moneyOpts))}</td><td class="money-cell">${escapeHtml(formatMinorDisplayMoney(netMinor, moneyOpts))}</td></tr>`;
		})
		.join("");
	const formattedTotalNet =
		currencyCode === "RUB"
			? formatMinorDisplayMoney(summary.totalNetKopecks, moneyOpts)
			: formatMinorDisplayMoney(totalNetMinor, moneyOpts);
	const actDateStr = params.actDateIso ? new Date(params.actDateIso).toLocaleDateString("ru-RU") : new Date().toLocaleDateString("ru-RU");
	const contractDateStr = params.contractDateIso ? new Date(params.contractDateIso).toLocaleDateString("ru-RU") : actDateStr;

	const innKppLine = params.clinic.inn
		? `ИНН: ${escapeHtml(params.clinic.inn)}${params.clinic.kpp?.trim() ? ` / КПП: ${escapeHtml(params.clinic.kpp.trim())}` : ""}`
		: params.clinic.kpp?.trim()
			? `КПП: ${escapeHtml(params.clinic.kpp.trim())}`
			: "";
	const ogrnLine = params.clinic.ogrn?.trim() ? `<div>ОГРН: ${escapeHtml(params.clinic.ogrn.trim())}</div>` : "";
	const phoneLine = params.clinic.phone?.trim() ? `<div>Телефон: <strong>${escapeHtml(params.clinic.phone.trim())}</strong></div>` : "";

	return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="UTF-8"><title>Акт выполненных работ и гарантийный талон № ${escapeHtml(params.actNumber)}</title>
<style>${invoicePrintStyles}</style></head>
<body>
	<table class="header-table">
		<tr>
			<td style="width: 60%;">
				<div class="clinic-title">${escapeHtml(params.clinic.legalName || params.clinic.name)}</div>
				${params.clinic.licenseNumber?.trim() ? `<div>Лицензия № ${escapeHtml(params.clinic.licenseNumber.trim())}${params.clinic.licenseDate?.trim() ? ` от ${escapeHtml(params.clinic.licenseDate.trim())} г.` : ""}</div>` : ""}
				<div>Адрес: ${escapeHtml(params.clinic.address)}</div>
			</td>
			<td style="width: 40%; text-align: right;">
				${innKppLine ? `<div>${innKppLine}</div>` : ""}
				${ogrnLine}
				${phoneLine}
			</td>
		</tr>
	</table>
	<div class="doc-title">АКТ ВЫПОЛНЕННЫХ РАБОТ И ГАРАНТИЙНЫЙ ТАЛОН № ${escapeHtml(params.actNumber)}</div>
	<div class="doc-subtitle">к Договору на оказание платных медицинских услуг № ${escapeHtml(params.contractNumber)} от ${escapeHtml(contractDateStr)} г. • Дата составления: <strong>${escapeHtml(actDateStr)} г.</strong></div>
	<table class="requisites-grid">
		<tr>
			<td class="lbl">Исполнитель:</td><td>${escapeHtml(params.clinic.legalName)}, ИНН ${escapeHtml(params.clinic.inn)}</td>
			<td class="lbl">Пациент (Заказчик):</td><td><strong>${escapeHtml(params.patient.fullName)}</strong>${params.patient.birthDate ? ` (${escapeHtml(new Date(params.patient.birthDate).toLocaleDateString("ru-RU"))} г.р.)` : ""}</td>
		</tr>
		<tr>
			<td class="lbl">Лечащий врач:</td><td>${escapeHtml(params.doctor.fullName)}${params.doctor.specialty ? ` (${escapeHtml(params.doctor.specialty)})` : ""}</td>
			<td class="lbl">Паспорт / Документ:</td><td>${escapeHtml(params.patient.passportData || "Предъявлен при первичном приёме")}</td>
		</tr>
		<tr>
			<td class="lbl">Медкарта №:</td><td>${escapeHtml(params.patient.medicalCardNumber || "—")} (ID: ${escapeHtml(params.patient.id || "—")})</td>
			<td class="lbl">Контактный телефон:</td><td>${escapeHtml(params.patient.phone || "—")}</td>
		</tr>
	</table>
	<table class="items-table">
		<thead>
			<tr><th style="width: 25px;">№</th><th style="width: 75px;">Код услуги</th><th style="width: 45px;">Зуб</th><th>Наименование оказанной медицинской услуги / работы</th><th style="width: 40px;">Кол.</th><th style="width: 70px;">Цена, ${escapeHtml(unitSymbol)}</th><th style="width: 80px;">Сумма, ${escapeHtml(unitSymbol)}</th></tr>
		</thead>
		<tbody>
			${itemRowsHtml}
			<tr style="background-color: #f5f5f5; font-weight: bold;"><td colspan="6" style="text-align: right;">Итого оказано услуг (Без НДС, ст. 149 НК РФ):</td><td class="money-cell" style="font-size: 11pt;">${escapeHtml(formattedTotalNet)}</td></tr>
		</tbody>
	</table>
	<div style="font-size: 9.5pt; margin-bottom: 10px;"><strong>Сумма прописью:</strong> <em>${escapeHtml(summary.totalInWords)}</em>.</div>
	<div class="warranty-box">
		<div class="warranty-title">ГАРАНТИЙНЫЙ ТАЛОН И ОБЯЗАТЕЛЬСТВА КЛИНИКИ (СтАР и Закон РФ № 2300-1)</div>
		<table class="items-table" style="margin-bottom: 4px; background: #fff;">
			<thead><tr><th>Категория работы / Область</th><th>Зубы</th><th>Гарантийный срок</th><th>Срок службы</th><th>Условия сохранения гарантии</th></tr></thead>
			<tbody>
				${summary.warrantyTerms.map((w) => `<tr><td style="font-weight: bold;">${escapeHtml(w.categoryName)}</td><td class="num-cell">${escapeHtml(w.teethDisplay)}</td><td style="color: #047857; font-weight: bold;">${escapeHtml(w.warrantyPeriodText)}</td><td>${escapeHtml(w.serviceLifeText)}</td><td style="font-size: 8.5pt;">${escapeHtml(w.conditionsText)}</td></tr>`).join("")}
			</tbody>
		</table>
		<div class="legal-text">
			1. Услуги выполнены в полном объёме, надлежащего качества и в установленный срок в соответствии с клиническими рекомендациями Минздрава РФ. Заказчик претензий по объёму, качеству и срокам к Исполнителю не имеет.<br>
			2. Гарантия сохраняется при условии соблюдения гигиены полости рта и прохождения бесплатных профилактических осмотров и профессиональной гигиены 1 раз в 6 месяцев.
		</div>
	</div>
	<table class="signatures">
		<tr>
			<td>
				<div><strong>Исполнитель:</strong> ${escapeHtml(params.clinic.legalName)}</div>
				<div>Главный врач / Лечащий врач: <strong>${escapeHtml(params.doctor.fullName)}</strong></div>
				<div class="sign-line"><span>Подпись: __________________</span><span>/ ${escapeHtml(params.doctor.fullName)} /</span></div>
				<div style="display: flex; gap: 15px; align-items: center; margin-top: 10px;"><div class="paid-badge">ОПЛАЧЕНО</div><div class="stamp-place">М.П.<br>Клиники</div></div>
			</td>
			<td>
				<div><strong>Пациент (Заказчик):</strong></div><div>ФИО: <strong>${escapeHtml(params.patient.fullName)}</strong></div>
				<div class="sign-line"><span>Подпись: __________________</span><span>/ ${escapeHtml(params.patient.fullName)} /</span></div>
				<div style="font-size: 8pt; color: #555; margin-top: 12px; line-height: 1.3;">С объемом, стоимостью оказанных услуг и условиями гарантийного обслуживания ознакомлен и согласен. Работу принял.</div>
			</td>
		</tr>
	</table>
</body></html>`;
}
