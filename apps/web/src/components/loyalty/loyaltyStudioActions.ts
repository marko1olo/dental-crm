/**
 * DENTE Dental CRM — Экшены и API-мутации Студии Лояльности (LOYALTY ACTIONS SSOT)
 * Мандат 8b (Декомпозиция хука <= 300 строк), Мандат 8bm (rublesToKopecks, kopecksToRubles).
 */

import { generateUuidV7, rublesToKopecks, kopecksToRubles } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { getEffectiveClinicTimezoneFromStore } from "../../lib/effectiveClinicTimezone";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../i18n/formatDisplayMoney";
import { clientLogger } from "../../services/logging/clientLogger";
import { getCachedActiveStaffUser } from "../../services/offline/offlineStorage";
import {
	parseStrictFiniteNumber,
	parseStrictKopecksBigInt,
} from "../../utils/strictNumberParsing";
import { showToast } from "../GlobalToast";
import {
	validateGiftCertificateSerial,
	redeemGiftCertificate,
	debitFamilySharedBalance,
	type Fiscal54FzSplitResult,
	type LoyaltyLedgerEntry,
	type FamilyMember,
	type TierProgressionResult,
	type LoyaltyRedemptionResult,
} from "./loyaltyCatalogData";

function formatLoyaltyMoneyMinor(minorUnits: number | bigint): string {
	return formatMinorDisplayMoney(minorUnits, { trimWholeFraction: true });
}

function formatLoyaltyMoneyMajor(majorAmount: number): string {
	return formatMajorDisplayMoney(majorAmount, { trimWholeFraction: true });
}

export function resolveLoyaltyStaffName(explicitStaffName?: string | null): string {
	const explicit = typeof explicitStaffName === "string" ? explicitStaffName.trim() : "";
	if (explicit) return explicit;
	const cached = getCachedActiveStaffUser();
	if (cached && typeof cached === "object") {
		const fullName = Reflect.get(cached, "fullName");
		if (typeof fullName === "string" && fullName.trim().length > 0) {
			return fullName.trim();
		}
	}
	return "";
}

export function resolveLoyaltyTransactionStaffName(
	txRecord: Record<string, unknown>,
	txType: string,
): string {
	for (const key of ["staffNameRu", "staffName", "performedByName", "actorName"]) {
		const raw = txRecord[key];
		if (typeof raw === "string" && raw.trim().length > 0) {
			return raw.trim();
		}
	}
	if (txType === "expired") return "Автоматическое списание";
	if (
		txType === "auto_accrual" ||
		txType === "cashback_accrual" ||
		txType === "referral_accrual" ||
		txType === "welcome_bonus"
	) {
		return "Автоматическое начисление";
	}
	return "";
}

export function resolveLoyaltyClinicTimezone(): string {
	return getEffectiveClinicTimezoneFromStore();
}

export function formatLoyaltyTimestampInClinicTz(
	instant: Date | string | number = new Date(),
): string {
	const ms = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
	if (!Number.isFinite(ms)) return "";
	return formatInClinicTz(ms, resolveLoyaltyClinicTimezone(), "DD.MM.YYYY HH:mm");
}

export function formatLoyaltyDateInClinicTz(
	rawDate: string | Date | number | null | undefined,
): string {
	if (rawDate === null || rawDate === undefined || rawDate === "") return "";
	const ms = rawDate instanceof Date ? rawDate.getTime() : typeof rawDate === "number" ? rawDate : Date.parse(rawDate);
	if (!Number.isFinite(ms)) return "";
	return formatInClinicTz(ms, resolveLoyaltyClinicTimezone(), "DD.MM.YYYY");
}

export const postLoyaltyJson = (url: string, body: unknown) =>
	fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify(body),
	});

export function toLoyaltyRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(Object.entries(value));
}

export function unwrapLoyaltyDataRecord(raw: Record<string, unknown>): Record<string, unknown> {
	return raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)
		? toLoyaltyRecord(raw.data)
		: raw;
}

export async function readLoyaltyResponseJson(res: Response): Promise<Record<string, unknown>> {
	try {
		const text = await res.text();
		if (!text.trim()) return {};
		const parsed: unknown = JSON.parse(text);
		return toLoyaltyRecord(parsed);
	} catch (err) {
		clientLogger.warn("[LoyaltyStudioActions] Failed to parse JSON response", err, {
			module: "loyaltyStudioActions",
			status: res.status,
		});
		return {};
	}
}

export function extractLoyaltyErrorMessage(errJson: Record<string, unknown>, fallback: string): string {
	const msg = errJson.message ?? errJson.error;
	return typeof msg === "string" && msg.trim().length > 0 ? msg : fallback;
}

export function parseLoyaltyStrictFiniteField(raw: unknown, fieldName: string): number | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "string" && raw.trim() === "") return null;
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn("[LoyaltyStudioActions] Некорректное числовое поле в ответе сервера", {
			fieldName,
			raw: typeof raw === "string" ? raw : String(raw),
		});
		return null;
	}
	return parsed;
}

export function parseLoyaltyStrictKopecksField(raw: unknown, fieldName: string): number | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "string" && raw.trim() === "") return null;
	if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "bigint") {
		clientLogger.warn("[LoyaltyStudioActions] Некорректный тип копеечного поля", {
			fieldName,
			rawType: typeof raw,
		});
		return null;
	}
	const parsedBig = parseStrictKopecksBigInt(raw);
	if (parsedBig === null) {
		clientLogger.warn("[LoyaltyStudioActions] Повреждённое копеечное поле в ответе сервера", {
			fieldName,
			raw: String(raw),
		});
		return null;
	}
	const asNum = Number(parsedBig);
	if (!Number.isSafeInteger(asNum)) {
		clientLogger.warn("[LoyaltyStudioActions] Выход копеечного поля за пределы целого числа", {
			fieldName,
			raw: String(raw),
		});
		return null;
	}
	return asNum;
}

export interface ResolvedCertificateMoneyState {
	readonly nominalKop: number;
	readonly nominalRub: number;
	readonly currentBalanceKop: number;
	readonly currentBalanceRub: number;
}

export function resolveCertificateMoneyState(
	cert: Record<string, unknown>,
): ResolvedCertificateMoneyState | null {
	const parsedNomKop = parseLoyaltyStrictKopecksField(cert.nominalKop, "certificate.nominalKop");
	const parsedNomRub = parseLoyaltyStrictFiniteField(cert.nominalRub, "certificate.nominalRub");
	const parsedBalKop = parseLoyaltyStrictKopecksField(
		cert.currentBalanceKop,
		"certificate.currentBalanceKop",
	);
	const parsedBalRub = parseLoyaltyStrictFiniteField(
		cert.currentBalanceRub,
		"certificate.currentBalanceRub",
	);

	let nominalKop: number;
	let nominalRub: number;
	if (parsedNomKop !== null) {
		nominalKop = parsedNomKop;
		nominalRub = parsedNomRub ?? kopecksToRubles(parsedNomKop);
	} else if (parsedNomRub !== null) {
		nominalKop = rublesToKopecks(parsedNomRub);
		nominalRub = parsedNomRub;
	} else {
		return null;
	}

	let currentBalanceKop: number;
	let currentBalanceRub: number;
	if (parsedBalKop !== null) {
		currentBalanceKop = parsedBalKop;
		currentBalanceRub = parsedBalRub ?? kopecksToRubles(parsedBalKop);
	} else if (parsedBalRub !== null) {
		currentBalanceKop = rublesToKopecks(parsedBalRub);
		currentBalanceRub = parsedBalRub;
	} else {
		return null;
	}

	return {
		nominalKop,
		nominalRub,
		currentBalanceKop,
		currentBalanceRub,
	};
}

export interface VerifiedCertState {
	readonly id: string;
	readonly serialNumber: string;
	readonly nominalRub: number;
	readonly currentBalanceRub: number;
	readonly currentBalanceKop: number;
	readonly status: string;
}

export async function actionApplyPoints(params: {
	readonly patientId: string | undefined;
	readonly patientName: string;
	readonly medicalCardNumber: string;
	readonly currentInvoiceAmountKop: number;
	readonly activeEffectiveBalanceRub: number;
	readonly pointsBalance: number;
	readonly isDoctorOverride: boolean;
	readonly hasFamilyGroup: boolean;
	readonly selectedFamilyMemberId: string | null;
	readonly familyMembers: readonly FamilyMember[];
	readonly familyGroupId: string;
	readonly familyName: string;
	readonly totalPooledPoints: number;
	readonly redemption: LoyaltyRedemptionResult;
	readonly progression: TierProgressionResult;
	readonly setPointsBalance: (b: number | ((prev: number) => number)) => void;
	readonly setLedger: (fn: (prev: readonly LoyaltyLedgerEntry[]) => readonly LoyaltyLedgerEntry[]) => void;
	readonly onRedeemSuccess?: ((redeemedPointsRub: number, fiscalSplit: Fiscal54FzSplitResult) => void) | undefined;
	readonly staffNameRu?: string | undefined;
}): Promise<void> {
	const {
		patientId, patientName, medicalCardNumber, currentInvoiceAmountKop,
		activeEffectiveBalanceRub, pointsBalance, isDoctorOverride, hasFamilyGroup,
		selectedFamilyMemberId, familyMembers, familyGroupId, familyName, totalPooledPoints,
		redemption, progression, setPointsBalance, setLedger, onRedeemSuccess, staffNameRu,
	} = params;
	const resolvedStaffNameRu = resolveLoyaltyStaffName(staffNameRu);

	if (redemption.actualRedeemedPointsRub <= 0) {
		if (currentInvoiceAmountKop <= 0) showToast("Сумма счета не указана. Введите чек к оплате", "info");
		else if (activeEffectiveBalanceRub <= 0 && !isDoctorOverride) showToast("На балансе нет бонусов. Включите гарантию врача для 100% покрытия", "info");
		else showToast("Укажите сумму бонусов для списания", "warning");
		return;
	}

	const prevPointsBalance = pointsBalance;

	if (hasFamilyGroup && selectedFamilyMemberId) {
		const member = familyMembers.find((m) => m.patientId === selectedFamilyMemberId);
		const famResult = debitFamilySharedBalance({
			familyGroupId,
			familyName,
			sponsorPatientId: patientId || "",
			sponsorFullName: patientName,
			targetPatientId: member?.patientId ?? patientId ?? "",
			targetPatientName: member?.fullName ?? patientName,
			targetRoleRu: member?.roleRu ?? "Член семьи",
			invoiceAmountKop: currentInvoiceAmountKop,
			availableFamilyPointsRub: totalPooledPoints,
			requestedPointsRub: redemption.actualRedeemedPointsRub,
			allowFullCoverage: isDoctorOverride,
			...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}),
		});
		setPointsBalance(famResult.remainingFamilyBalanceRub);
		let prevLedger: readonly LoyaltyLedgerEntry[] = [];
		setLedger((prev) => {
			prevLedger = prev;
			return [famResult.ledgerEntry, ...prev];
		});
		try {
			const res = await postLoyaltyJson("/api/loyalty/family/debit", {
				sponsorPatientId: patientId,
				targetPatientId: member?.patientId ?? patientId,
				pointsToDebit: famResult.debitedPointsRub,
				description: `Списание из семейного кошелька за ${member?.fullName ?? patientName}`,
			});
			if (!res.ok) {
				const errJson = await readLoyaltyResponseJson(res);
				showToast(extractLoyaltyErrorMessage(errJson, "Ошибка списания баллов с семейного счета"), "error");
				setPointsBalance(prevPointsBalance);
				setLedger(() => prevLedger);
				return;
			}
			showToast(famResult.messageRu, "success");
			if (onRedeemSuccess) onRedeemSuccess(famResult.debitedPointsRub, famResult.fiscal54FzSplit);
		} catch (err) {
			clientLogger.error("[LoyaltyStudioActions] Family debit failed", err, { module: "loyaltyStudioActions" });
			showToast("Сетевой сбой при списании семейных баллов", "error");
			setPointsBalance(prevPointsBalance);
			setLedger(() => prevLedger);
		}
	} else {
		const newBal = pointsBalance - redemption.actualRedeemedPointsRub;
		setPointsBalance(newBal);
		const entry: LoyaltyLedgerEntry = {
			id: `tx-${Date.now().toString().slice(-4)}`,
			timestampIso: formatLoyaltyTimestampInClinicTz(),
			patientId: patientId || "",
			patientName,
			medicalCardNumber,
			operationType: "redemption",
			operationTypeRu: isDoctorOverride ? "Списание (Гарантия врача 100%)" : `Оплата бонусами (${progression.currentTier.nameRu})`,
			invoiceAmountKop: currentInvoiceAmountKop,
			pointsDeltaRub: -redemption.actualRedeemedPointsRub,
			balanceAfterRub: newBal,
			paymentMethodRu: "Бонусы + Касса",
			...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}),
			noteRu: `Списание ${formatLoyaltyMoneyMajor(redemption.actualRedeemedPointsRub)} бонусов по счёту`,
		};
		let prevLedger: readonly LoyaltyLedgerEntry[] = [];
		setLedger((prev) => {
			prevLedger = prev;
			return [entry, ...prev];
		});
		try {
			const invoiceRub = currentInvoiceAmountKop > 0 ? kopecksToRubles(currentInvoiceAmountKop) : redemption.actualRedeemedPointsRub;
			const amountKop = currentInvoiceAmountKop > 0 ? currentInvoiceAmountKop : rublesToKopecks(redemption.actualRedeemedPointsRub);
			const res = await postLoyaltyJson("/api/loyalty/redeem", {
				patientId,
				amountKopecks: amountKop,
				invoiceAmountKopecks: amountKop,
				invoiceAmountRub: invoiceRub,
				pointsToRedeem: redemption.actualRedeemedPointsRub,
				allowFullCoverage: isDoctorOverride,
			});
			if (!res.ok) {
				const errJson = await readLoyaltyResponseJson(res);
				showToast(extractLoyaltyErrorMessage(errJson, "Не удалось списать бонусы в базе данных"), "error");
				setPointsBalance(prevPointsBalance);
				setLedger(() => prevLedger);
				return;
			}
			const raw = await readLoyaltyResponseJson(res);
			const data = unwrapLoyaltyDataRecord(raw);
			if (typeof data.activePoints === "number") setPointsBalance(data.activePoints);
			showToast(`Списали ${redemption.actualRedeemedPointsRub} бонусов. К оплате: ${formatLoyaltyMoneyMinor(redemption.remainingPayableKop)}`, "success");
			if (onRedeemSuccess) onRedeemSuccess(redemption.actualRedeemedPointsRub, redemption.fiscal54FzSplit);
		} catch (err) {
			clientLogger.error("[LoyaltyStudioActions] Redeem call failed", err, { module: "loyaltyStudioActions" });
			showToast("Сетевой сбой при списании бонусов. Проверьте соединение", "error");
			setPointsBalance(prevPointsBalance);
			setLedger(() => prevLedger);
		}
	}
}

export async function actionAccruePoints(params: {
	readonly patientId: string | undefined;
	readonly patientName: string;
	readonly medicalCardNumber: string;
	readonly pointsBalance: number;
	readonly accrueInputRub: string;
	readonly setPointsBalance: (b: number | ((prev: number) => number)) => void;
	readonly setLedger: (fn: (prev: readonly LoyaltyLedgerEntry[]) => readonly LoyaltyLedgerEntry[]) => void;
	readonly setAccrueInputRub: (v: string) => void;
	readonly setIsAccrueOpen: (v: boolean) => void;
	readonly staffNameRu?: string | undefined;
}): Promise<void> {
	const {
		patientId, patientName, medicalCardNumber, pointsBalance,
		accrueInputRub, setPointsBalance, setLedger, setAccrueInputRub, setIsAccrueOpen, staffNameRu,
	} = params;
	const resolvedStaffNameRu = resolveLoyaltyStaffName(staffNameRu);

	const parsedAmount = parseStrictFiniteNumber(accrueInputRub);
	if (parsedAmount === null || parsedAmount <= 0) {
		showToast("Укажите сумму бонусов цифрами, больше 0", "warning");
		return;
	}
	const amount = parsedAmount;
	const prevPointsBalance = pointsBalance;
	const newBal = pointsBalance + amount;
	setPointsBalance(newBal);
	let prevLedger: readonly LoyaltyLedgerEntry[] = [];
	setLedger((prev) => {
		prevLedger = prev;
		return [
			{
				id: `acc-${Date.now().toString().slice(-4)}`,
				timestampIso: formatLoyaltyTimestampInClinicTz(),
				patientId: patientId || "",
				patientName,
				medicalCardNumber,
				operationType: "accrual",
				operationTypeRu: "Начисление бонусов",
				invoiceAmountKop: 0,
				pointsDeltaRub: amount,
				balanceAfterRub: newBal,
				paymentMethodRu: "Программа лояльности",
				...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}),
				noteRu: `Начислено ${amount} бонусов пациенту ${patientName}`,
			},
			...prev,
		];
	});
	try {
		const res = await postLoyaltyJson("/api/loyalty/accrue", {
			patientId,
			amountPoints: amount,
			description: "Ручное начисление бонусов",
		});
		if (!res.ok) {
			const errJson = await readLoyaltyResponseJson(res);
			showToast(extractLoyaltyErrorMessage(errJson, "Ошибка начисления бонусов"), "error");
			setPointsBalance(prevPointsBalance);
			setLedger(() => prevLedger);
			return;
		}
		const raw = await readLoyaltyResponseJson(res);
		const data = unwrapLoyaltyDataRecord(raw);
		const actualBal = typeof data.activePoints === "number" ? data.activePoints : newBal;
		if (typeof data.activePoints === "number") setPointsBalance(data.activePoints);
		showToast(`Начислено ${amount} бонусов. Новый баланс: ${formatLoyaltyMoneyMajor(actualBal)}`, "success");
		setAccrueInputRub("");
		setIsAccrueOpen(false);
	} catch (err) {
		clientLogger.error("[LoyaltyStudioActions] Accrue call failed", err, { module: "loyaltyStudioActions" });
		showToast("Сетевой сбой при начислении бонусов", "error");
		setPointsBalance(prevPointsBalance);
		setLedger(() => prevLedger);
	}
}

export async function actionRedeemCertificate(params: {
	readonly verifiedCertificate: VerifiedCertState | null;
	readonly currentInvoiceAmountKop: number;
	readonly patientId: string | undefined;
	readonly patientName: string;
	readonly medicalCardNumber: string;
	readonly pointsBalance: number;
	readonly setCertFeedback: (v: string | null) => void;
	readonly setVerifiedCertificate: (v: VerifiedCertState | null) => void;
	readonly setCertSerial: (v: string) => void;
	readonly setLedger: (fn: (prev: readonly LoyaltyLedgerEntry[]) => readonly LoyaltyLedgerEntry[]) => void;
	readonly onRedeemSuccess?: ((redeemedPointsRub: number, fiscalSplit: Fiscal54FzSplitResult) => void) | undefined;
	readonly staffNameRu?: string | undefined;
}): Promise<void> {
	const {
		verifiedCertificate, currentInvoiceAmountKop, patientId, patientName,
		medicalCardNumber, pointsBalance, setCertFeedback, setVerifiedCertificate,
		setCertSerial, setLedger, onRedeemSuccess, staffNameRu,
	} = params;
	const resolvedStaffNameRu = resolveLoyaltyStaffName(staffNameRu);

	if (!verifiedCertificate) return;
	try {
		const invoiceRub =
			currentInvoiceAmountKop > 0
				? kopecksToRubles(currentInvoiceAmountKop)
				: verifiedCertificate.currentBalanceRub;
		const amountToRedeemRub = Math.min(verifiedCertificate.currentBalanceRub, invoiceRub);
		const amountKop = currentInvoiceAmountKop > 0
			? Math.min(verifiedCertificate.currentBalanceKop, currentInvoiceAmountKop)
			: verifiedCertificate.currentBalanceKop;

		const res = await postLoyaltyJson("/api/loyalty/certificates/redeem", {
			serialNumber: verifiedCertificate.serialNumber,
			invoiceAmountRub: invoiceRub,
			amountToRedeemRub,
			amountKopecks: amountKop,
			patientId,
			description: `Погашение сертификата ${verifiedCertificate.serialNumber} в Студии лояльности`,
		});
		if (!res.ok) {
			const err = await readLoyaltyResponseJson(res);
			showToast(extractLoyaltyErrorMessage(err, "Не удалось списать сертификат"), "warning");
			return;
		}
		const raw = await readLoyaltyResponseJson(res);
		const data = unwrapLoyaltyDataRecord(raw);
		const parsedRedeemedRub = parseLoyaltyStrictFiniteField(data.redeemedAmountRub, "redeem.redeemedAmountRub");
		const parsedNewBalanceRub = parseLoyaltyStrictFiniteField(data.newBalanceRub, "redeem.newBalanceRub");
		const parsedRedeemedKop = parseLoyaltyStrictKopecksField(data.redeemedAmountKopecks, "redeem.redeemedAmountKopecks");
		const redeemedKop =
			parsedRedeemedKop !== null
				? parsedRedeemedKop
				: parsedRedeemedRub !== null
					? rublesToKopecks(parsedRedeemedRub)
					: amountKop;
		const redeemedAmountRub = parsedRedeemedRub ?? kopecksToRubles(redeemedKop);
		const newBalanceRub =
			parsedNewBalanceRub ?? kopecksToRubles(Math.max(0, verifiedCertificate.currentBalanceKop - redeemedKop));
		showToast(`Сертификат зачтён на сумму ${formatLoyaltyMoneyMajor(redeemedAmountRub)}.`, "success");
		setCertFeedback(`Зачтено ${formatLoyaltyMoneyMajor(redeemedAmountRub)}. Новый остаток: ${formatLoyaltyMoneyMajor(newBalanceRub)}`);
		setVerifiedCertificate(null);
		setCertSerial("");
		setLedger((prev) => [
			{
				id: `redeem-cert-${Date.now().toString().slice(-4)}`,
				timestampIso: formatLoyaltyTimestampInClinicTz(),
				patientId: patientId || "",
				patientName,
				medicalCardNumber,
				operationType: "redemption",
				operationTypeRu: "Зачёт сертификата",
				invoiceAmountKop: redeemedKop,
				pointsDeltaRub: 0,
				balanceAfterRub: pointsBalance,
				paymentMethodRu: "Сертификат (аванс 1215)",
				fiscalReceiptNumber: `CERT-${Date.now().toString().slice(-6)}`,
				...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}),
				noteRu: `Погашение сертификата ${verifiedCertificate.serialNumber} на ${formatLoyaltyMoneyMajor(redeemedAmountRub)}`,
			},
			...prev,
		]);
		if (onRedeemSuccess) {
			onRedeemSuccess(0, {
				tag1031CashKop: 0,
				tag1081ElectronicCardKop: Math.max(0, currentInvoiceAmountKop - redeemedKop),
				tag1215AdvancePrepaymentBonusKop: redeemedKop,
				tag1043DiscountKop: 0,
				totalGrossKop: currentInvoiceAmountKop || redeemedKop,
				totalNetPayableKop: Math.max(0, currentInvoiceAmountKop - redeemedKop),
			});
		}
	} catch (err) {
		clientLogger.error("[LoyaltyStudioActions] Redeem certificate call failed", err, { module: "loyaltyStudioActions" });
		showToast("Ошибка сети при списании сертификата", "error");
	}
}

export async function actionIssueCertificate(params: {
	readonly nominalKop?: number;
	readonly nominalRub?: number;
	readonly title: string;
	readonly patientId: string | undefined;
	readonly patientName: string;
	readonly medicalCardNumber: string;
	readonly pointsBalance: number;
	readonly setCertSerial: (v: string) => void;
	readonly setCertFeedback: (v: string | null) => void;
	readonly setLedger: (fn: (prev: readonly LoyaltyLedgerEntry[]) => readonly LoyaltyLedgerEntry[]) => void;
	readonly staffNameRu?: string | undefined;
}): Promise<void> {
	const {
		nominalKop, nominalRub, title, patientId, patientName, medicalCardNumber,
		pointsBalance, setCertSerial, setCertFeedback, setLedger, staffNameRu,
	} = params;
	const resolvedStaffNameRu = resolveLoyaltyStaffName(staffNameRu);

	try {
		const nominalKopecks = typeof nominalKop === "number" ? nominalKop : rublesToKopecks(nominalRub ?? 0);
		const effectiveRub = typeof nominalRub === "number" ? nominalRub : kopecksToRubles(nominalKopecks);
		const res = await postLoyaltyJson("/api/loyalty/certificates/issue", {
			purchaserPatientId: patientId,
			purchaserName: patientName,
			nominalRub: effectiveRub,
			nominalKopecks,
			expiresInDays: 365,
			notes: `Продажа сертификата «${title}» для ${patientName}`,
		});
		if (!res.ok) {
			const errJson = await readLoyaltyResponseJson(res);
			const msg = extractLoyaltyErrorMessage(errJson, "Не удалось оформить сертификат");
			setCertFeedback(msg);
			showToast(msg, "warning");
			return;
		}
		const raw = await readLoyaltyResponseJson(res);
		const data = unwrapLoyaltyDataRecord(raw);
		const certRecord = toLoyaltyRecord(data.certificate);
		const serial = typeof certRecord.serialNumber === "string" && certRecord.serialNumber.trim().length > 0
			? certRecord.serialNumber.trim()
			: "—";
		setCertSerial(serial);
		setCertFeedback(`Оформлен сертификат ${serial} на сумму ${formatLoyaltyMoneyMinor(nominalKopecks)}`);
		showToast(`Сертификат на ${formatLoyaltyMoneyMinor(nominalKopecks)} оформлен. Номер: ${serial}`, "success");
		setLedger((prev) => [
			{
				id: `cert-${Date.now().toString().slice(-4)}`,
				timestampIso: formatLoyaltyTimestampInClinicTz(),
				patientId: patientId || "",
				patientName,
				medicalCardNumber,
				operationType: "accrual",
				operationTypeRu: "Продажа сертификата",
				invoiceAmountKop: nominalKopecks,
				pointsDeltaRub: 0,
				balanceAfterRub: pointsBalance,
				paymentMethodRu: "Касса клиники",
				...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}),
				noteRu: `Оформлен сертификат ${serial} (${formatLoyaltyMoneyMinor(nominalKopecks)})`,
			},
			...prev,
		]);
	} catch (err) {
		clientLogger.error("[LoyaltyStudioActions] Issue certificate call failed", err, { module: "loyaltyStudioActions" });
		showToast("Ошибка сети при оформлении сертификата", "error");
	}
}

export async function actionVerifyCertificate(params: {
	readonly certSerial: string;
	readonly currentInvoiceAmountKop: number;
	readonly setCertFeedback: (v: string | null) => void;
	readonly setVerifiedCertificate: (v: VerifiedCertState | null) => void;
}): Promise<void> {
	const { certSerial, currentInvoiceAmountKop, setCertFeedback, setVerifiedCertificate } = params;
	const serial = certSerial.trim();
	if (!serial) {
		showToast("Введите номер подарочного сертификата", "warning");
		return;
	}
	if (!validateGiftCertificateSerial(serial)) {
		setCertFeedback("Номер сертификата недействителен (ошибка контрольной суммы)");
		showToast("Ошибка контрольной суммы сертификата", "warning");
		return;
	}
	try {
		const res = await postLoyaltyJson("/api/loyalty/certificates/validate", { serialNumber: serial });
		if (res.ok) {
			const raw = await readLoyaltyResponseJson(res);
			const certData = unwrapLoyaltyDataRecord(raw);
			const cert = toLoyaltyRecord(certData.certificate);
			const certId = typeof cert.id === "string" ? cert.id : "";
			const certSerialValue = typeof cert.serialNumber === "string" ? cert.serialNumber : serial;
			const certStatus =
				cert.status === "depleted" || cert.status === "cancelled" || cert.status === "expired" || cert.status === "active"
					? cert.status
					: null;
			if (certId && certStatus) {
				if (certStatus === "depleted") {
					setCertFeedback("Баланс сертификата полностью исчерпан");
					showToast("Баланс сертификата исчерпан", "warning");
					setVerifiedCertificate(null);
					return;
				}
				if (certStatus === "cancelled") {
					setCertFeedback("Сертификат аннулирован администрацией клиники");
					showToast("Сертификат аннулирован", "warning");
					setVerifiedCertificate(null);
					return;
				}
				if (certStatus === "expired") {
					setCertFeedback("Срок действия сертификата истек");
					showToast("Срок действия сертификата истек", "warning");
					setVerifiedCertificate(null);
					return;
				}
				const clinicTimezone = resolveLoyaltyClinicTimezone();
				const moneyState = resolveCertificateMoneyState(cert);
				if (!moneyState) {
					clientLogger.warn("[LoyaltyStudioActions] Сертификат без валидного номинала или баланса", {
						certId,
						serialNumber: certSerialValue,
					});
					setCertFeedback("Данные суммы сертификата повреждены — проверьте запись в базе клиники");
					setVerifiedCertificate(null);
					showToast("Не удалось прочитать сумму сертификата", "warning");
					return;
				}
				const {
					nominalKop: nomKop,
					nominalRub: resolvedNominalRub,
					currentBalanceKop: balKop,
					currentBalanceRub: resolvedBalanceRub,
				} = moneyState;
				const issuedAtIso = typeof cert.issuedAtIso === "string" ? cert.issuedAtIso : "";
				const expiresAtIso = typeof cert.expiresAtIso === "string" ? cert.expiresAtIso : "";
				const redeemRes = redeemGiftCertificate(
					{
						id: certId,
						serialNumber: certSerialValue,
						nominalKop: nomKop,
						nominalRub: resolvedNominalRub,
						initialBalanceKop: nomKop,
						currentBalanceKop: balKop,
						currentBalanceRub: resolvedBalanceRub,
						status: certStatus,
						issuedAtIso,
						expiresAtIso,
					},
					currentInvoiceAmountKop,
					undefined,
					clinicTimezone,
				);
				const coveredMsg =
					redeemRes.coveredInvoiceAmountKop > 0
						? `, к зачёту: ${formatLoyaltyMoneyMinor(redeemRes.coveredInvoiceAmountKop)}`
						: "";
				setCertFeedback(
					`Сертификат подтвержден. Номинал: ${formatLoyaltyMoneyMinor(nomKop)}, баланс: ${formatLoyaltyMoneyMinor(balKop)}${coveredMsg}`,
				);
				setVerifiedCertificate({
					id: certId,
					serialNumber: certSerialValue,
					nominalRub: resolvedNominalRub,
					currentBalanceRub: resolvedBalanceRub,
					currentBalanceKop: balKop,
					status: certStatus,
				});
				showToast("Сертификат подтвержден через базу клиники", "success");
				return;
			}
		}
		const err = await readLoyaltyResponseJson(res);
		const msg = extractLoyaltyErrorMessage(err, "Сертификат не найден в базе клиники или аннулирован");
		setCertFeedback(msg);
		setVerifiedCertificate(null);
		showToast(msg, "warning");
	} catch (err) {
		clientLogger.warn("[LoyaltyStudioActions] Verify certificate call failed", err, { module: "loyaltyStudioActions" });
		setCertFeedback("Сертификат не найден в базе клиники или аннулирован");
		setVerifiedCertificate(null);
		showToast("Сертификат не найден в базе клиники или аннулирован", "warning");
	}
}
