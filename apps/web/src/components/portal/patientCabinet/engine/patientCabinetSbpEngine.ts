import { SbpQrEngine, formatShortEntityCode, generateQrCodeSvg, isValidUuid, rublesToKopecks } from "@dental/shared";
import type { PatientInvoiceItem, SbpBankMember, SbpQrPayload } from "./patientCabinetTypes.js";

export const SBP_POPULAR_BANKS: readonly SbpBankMember[] = [
	{ id: "sber", nameRu: "СберБанк Онлайн", schemaPrefix: "sberpay://qr/sub?qrId=", brandColorHex: "#21a038", popular: true },
	{ id: "tbank", nameRu: "Т-Банк (Тинькофф)", schemaPrefix: "tinkoffbank://qr?id=", brandColorHex: "#ffdd2d", popular: true },
	{ id: "alfa", nameRu: "Альфа-Банк", schemaPrefix: "alfabank://qr/pay?qrId=", brandColorHex: "#ef3124", popular: true },
	{ id: "vtb", nameRu: "ВТБ Онлайн", schemaPrefix: "vtb://sbp/pay?qrId=", brandColorHex: "#0a2896", popular: true },
	{ id: "sbp_generic", nameRu: "Другой банк (СБП)", schemaPrefix: "https://qr.nspk.ru/", brandColorHex: "#1a56db", popular: false },
];

export function buildAvailableSbpBanks(
	qrId: string,
	sbpNspkPayloadString: string,
): readonly SbpBankMember[] {
	const encodedQrId = encodeURIComponent(qrId);
	return SBP_POPULAR_BANKS.map((bank) => ({
		...bank,
		schemaPrefix:
			bank.id === "sbp_generic"
				? sbpNspkPayloadString
				: `${bank.schemaPrefix}${encodedQrId}`,
	}));
}

export function generateSbpQrPayload(
	invoice: PatientInvoiceItem,
	clinicDetails?: {
		legalName?: string;
		inn?: string;
		account?: string;
		bic?: string;
		sbpBankId?: string;
	},
): SbpQrPayload {
	const recipientLegalName = clinicDetails?.legalName?.trim();
	const recipientInn = clinicDetails?.inn?.trim();
	const recipientAccount = clinicDetails?.account?.trim() || "";
	const bankBic = clinicDetails?.bic?.trim() || "";
	const sbpBankId = clinicDetails?.sbpBankId?.trim() || "";

	if (!recipientLegalName || !recipientInn) {
		throw new Error(
			"Банковские реквизиты клиники для СБП не настроены. Обратитесь к администратору клиники.",
		);
	}
	const amountRub = invoice.remainingAmountRub > 0 ? invoice.remainingAmountRub : invoice.totalAmountRub;
	const amountKopecks = rublesToKopecks(amountRub);
	const qrId = `SBPA${Date.now().toString(36).toUpperCase()}${invoice.invoiceNumber.replace(/\D/g, "")}`;
	const paymentPurpose = `Оплата стоматологических услуг по счету № ${invoice.invoiceNumber} (НДС не облагается)`;

	const sbpNspkPayloadString = sbpBankId
		? SbpQrEngine.buildNspkDynamicPayload({
				operationId: qrId,
				bankMemberId: sbpBankId,
				amountKopecks,
				currency: "RUB",
			}).payloadUrl
		: (() => {
				const bicSegment = bankBic ? `&bic=${encodeURIComponent(bankBic)}` : "";
				const baseQuery = `https://qr.nspk.ru/${qrId}?type=02${bicSegment}&sum=${amountKopecks}&cur=RUB`;
				const crc16 = SbpQrEngine.computeCrc16Ccitt(baseQuery);
				return `${baseQuery}&crc=${crc16}`;
			})();
	const qrSvg = generateQrCodeSvg(sbpNspkPayloadString, { size: 180 });

	const expiresDate = new Date(Date.now() + 72 * 3_600_000);

	return {
		qrId,
		invoiceNumber: invoice.invoiceNumber,
		amountRub,
		amountKopecks,
		recipientLegalName,
		recipientInn,
		recipientAccount,
		bankBic,
		paymentPurpose,
		sbpNspkPayloadString,
		qrSvg,
		expiresAtIso: expiresDate.toISOString(),
		availableBanks: buildAvailableSbpBanks(qrId, sbpNspkPayloadString),
	};
}

export function processSbpPayment(
	invoice: PatientInvoiceItem,
	transactionId?: string,
	receiptNumber?: string,
): PatientInvoiceItem {
	const nowIso = new Date().toISOString();
	const sourceId = (transactionId || invoice.id || "").trim();
	const trailingDigits = sourceId.replace(/\D/g, "").slice(-6);
	const shortReceiptCode = isValidUuid(sourceId)
		? formatShortEntityCode(sourceId, 6)
		: trailingDigits
			? trailingDigits.padStart(6, "0")
			: formatShortEntityCode(sourceId, 6);
	const receiptNum = receiptNumber || `ФД-${shortReceiptCode || "100001"}`;

	return {
		...invoice,
		status: "paid",
		paidAmountRub: invoice.totalAmountRub,
		remainingAmountRub: 0,
		paymentMethod: "sbp",
		paidAtIso: nowIso,
		fiscalReceiptNumber: receiptNum,
		fiscalReceiptUrl: undefined,
	};
}
