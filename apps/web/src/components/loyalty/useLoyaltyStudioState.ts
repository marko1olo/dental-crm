/**
 * DENTE Dental CRM — Хук Состояния Студии Лояльности (LOYALTY STATE SSOT)
 * Мандат 8b (Декомпозиция хука <= 280 строк), Мандат 8bm (Целочисленные копейки).
 * Запрет сырых * 100 и / 100 — строго rublesToKopecks и kopecksToRubles.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { kopecksToRubles } from "@dental/shared";
import { isAbortError } from "../../lib/abortError";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	createFamilyGroupApi,
} from "../../services/patientsApi";
import {
	fetchPatientPaidPaymentsApi,
	type LoyaltyPaidPaymentOption,
} from "../../services/loyaltyApi";
import type { LoyaltyActiveHoldOption } from "./LoyaltyAdvancedBonusPanel";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import {
	calculateTierProgression,
	calculateLoyaltyRedemption,
	calculateFamilyPoolBalance,
	exportLoyaltyLedgerToCsv,
	type Fiscal54FzSplitResult,
	type LoyaltyLedgerEntry,
	type FamilyMember,
} from "./loyaltyCatalogData";
import {
	formatLoyaltyTimestampInClinicTz,
	postLoyaltyJson,
	readLoyaltyResponseJson,
	toLoyaltyRecord,
	unwrapLoyaltyDataRecord,
	extractLoyaltyErrorMessage,
	parseLoyaltyStrictFiniteField,
	parseLoyaltyStrictKopecksField,
	resolveLoyaltyTransactionStaffName,
	type VerifiedCertState,
	actionApplyPoints,
	actionAccruePoints,
	actionRedeemCertificate,
	actionIssueCertificate,
	actionVerifyCertificate,
} from "./loyaltyStudioActions";

export interface UseLoyaltyStudioStateParams {
	readonly isOpen: boolean;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly medicalCardNumber?: string | undefined;
	readonly initialPointsBalance?: number | undefined;
	readonly initialLifetimeSpentKop?: number | undefined;
	readonly currentInvoiceAmountKop?: number | undefined;
	readonly onRedeemSuccess?: ((redeemedPointsRub: number, fiscalSplit: Fiscal54FzSplitResult) => void) | undefined;
}

export function resolveInitialRequestedPointsRub(
	invoiceAmountKop: number,
	availablePointsRub: number,
): number {
	if (!Number.isFinite(invoiceAmountKop) || invoiceAmountKop <= 0) return 0;
	if (!Number.isFinite(availablePointsRub) || availablePointsRub <= 0) return 0;
	const maxInvoiceRub = Math.floor(kopecksToRubles(invoiceAmountKop));
	return Math.max(0, Math.min(500, Math.floor(availablePointsRub), maxInvoiceRub));
}

export function useLoyaltyStudioState(params: UseLoyaltyStudioStateParams) {
	const {
		isOpen, patientId, patientName = "", medicalCardNumber = "№ —",
		initialPointsBalance = 0, initialLifetimeSpentKop = 0, currentInvoiceAmountKop = 0, onRedeemSuccess,
	} = params;

	const [activeTab, setActiveTab] = useState<
		"balance" | "abonements" | "family" | "certificates" | "referrals" | "history"
	>("balance");
	const [pointsBalance, setPointsBalance] = useState<number>(initialPointsBalance);
	const [lifetimeSpentKop, setLifetimeSpentKop] = useState<number>(initialLifetimeSpentKop);
	const [nearestExpiringPoints, setNearestExpiringPoints] = useState<number>(0);
	const [nearestExpirationDate, setNearestExpirationDate] = useState<string | null>(null);
	const [daysUntilExpiration, setDaysUntilExpiration] = useState<number | null>(null);
	const [lifetimeExpiredPoints, setLifetimeExpiredPoints] = useState<number>(0);
	const [requestedPointsRub, setRequestedPointsRubRaw] = useState<number>(() =>
		resolveInitialRequestedPointsRub(currentInvoiceAmountKop, initialPointsBalance),
	);
	const hasUserEditedRequestedPointsRef = useRef<boolean>(false);
	const setRequestedPointsRub = useCallback((value: number) => {
		hasUserEditedRequestedPointsRef.current = true;
		setRequestedPointsRubRaw(value);
	}, []);
	const [isDoctorOverride, setIsDoctorOverride] = useState<boolean>(false);
	const [selectedFamilyMemberId, setSelectedFamilyMemberId] = useState<string | null>(null);
	const [familyMembers, setFamilyMembers] = useState<readonly FamilyMember[]>([]);
	const [familyName, setFamilyName] = useState<string>("");
	const [familyGroupId, setFamilyGroupId] = useState<string | null>(null);
	const [hasFamilyGroup, setHasFamilyGroup] = useState<boolean>(false);
	const [isCreateFamilyOpen, setIsCreateFamilyOpen] = useState<boolean>(false);
	const [newFamilyGroupName, setNewFamilyGroupName] = useState<string>("");
	const [relativePatientIdInput, setRelativePatientIdInput] = useState<string>(""), [relativeRoleInput, setRelativeRoleInput] = useState<string>("Супруг / Супруга");
	const [certSerial, setCertSerial] = useState<string>(""), [certFeedback, setCertFeedback] = useState<string | null>(null);
	const [verifiedCertificate, setVerifiedCertificate] = useState<VerifiedCertState | null>(null);
	const [refFriendName, setRefFriendName] = useState<string>(""), [refFriendPhone, setRefFriendPhone] = useState<string>("");
	const [referralInviteUrl, setReferralInviteUrl] = useState<string>("");
	const [referralShareCode, setReferralShareCode] = useState<string>("");
	const [serverCashbackPercent, setServerCashbackPercent] = useState<number | null>(null);
	const [serverMaxCoveragePercent, setServerMaxCoveragePercent] = useState<number | null>(null);
	const [serverPointRateRub, setServerPointRateRub] = useState<number | null>(null);
	const [referralCampaignTerms, setReferralCampaignTerms] = useState<{
		readonly isConfigured: boolean;
		readonly referrerTier1Points: number;
		readonly refereeWelcomePoints: number;
		readonly minFirstSpendThresholdRub: number;
	} | null>(null);
	const [activeHolds, setActiveHolds] = useState<readonly LoyaltyActiveHoldOption[]>([]);
	const [paidPayments, setPaidPayments] = useState<readonly LoyaltyPaidPaymentOption[]>([]);
	const [referralsList, setReferralsList] = useState<readonly {
		readonly id: string;
		readonly invitedPatientName: string;
		readonly status: string;
		readonly rewardRub: number | null;
		readonly isRewardCredited: boolean;
		readonly note: string;
		readonly createdAt: string;
	}[]>([]);
	const [issuedCertificates, setIssuedCertificates] = useState<readonly {
		readonly id: string;
		readonly serialNumber: string;
		readonly currentBalanceKop: number;
		readonly status: string;
	}[]>([]);
	const [loyaltyLoadError, setLoyaltyLoadError] = useState<string | null>(null);
	const [loyaltyReloadTick, setLoyaltyReloadTick] = useState<number>(0);
	const [accrueInputRub, setAccrueInputRub] = useState<string>(""), [isAccrueOpen, setIsAccrueOpen] = useState<boolean>(false);
	const [ledger, setLedger] = useState<readonly LoyaltyLedgerEntry[]>([]);

	const initialPropsRef = useRef({
		initialPointsBalance,
		initialLifetimeSpentKop,
		currentInvoiceAmountKop,
		patientName,
		medicalCardNumber,
	});
	initialPropsRef.current = {
		initialPointsBalance,
		initialLifetimeSpentKop,
		currentInvoiceAmountKop,
		patientName,
		medicalCardNumber,
	};
	const hasLoadedLiveBalanceRef = useRef<boolean>(false);
	const pointsBalanceRef = useRef<number>(pointsBalance);
	pointsBalanceRef.current = pointsBalance;
	const inFlightRef = useRef<boolean>(false);
	const runGuardedMutation = useCallback(async (action: () => Promise<void>): Promise<void> => {
		if (inFlightRef.current) return;
		inFlightRef.current = true;
		try {
			await action();
		} finally {
			inFlightRef.current = false;
		}
	}, []);

	// Reset draft & loaded patient state strictly on patient change or modal open/close (Mandate 8bn / 8zq)
	useEffect(() => {
		const snap = initialPropsRef.current;
		hasLoadedLiveBalanceRef.current = false;
		setActiveTab("balance");
		setPointsBalance(snap.initialPointsBalance);
		setLifetimeSpentKop(snap.initialLifetimeSpentKop);
		setNearestExpiringPoints(0);
		setNearestExpirationDate(null);
		setDaysUntilExpiration(null);
		setLifetimeExpiredPoints(0);
		hasUserEditedRequestedPointsRef.current = false;
		setRequestedPointsRubRaw(
			resolveInitialRequestedPointsRub(snap.currentInvoiceAmountKop, snap.initialPointsBalance),
		);
		setIsDoctorOverride(false);
		setSelectedFamilyMemberId(null);
		setFamilyMembers([]);
		setFamilyName("");
		setFamilyGroupId(null);
		setHasFamilyGroup(false);
		setIsCreateFamilyOpen(false);
		setNewFamilyGroupName("");
		setRelativePatientIdInput("");
		setRelativeRoleInput("Супруг / Супруга");
		setCertSerial("");
		setCertFeedback(null);
		setVerifiedCertificate(null);
		setRefFriendName("");
		setRefFriendPhone("");
		setReferralInviteUrl("");
		setReferralShareCode("");
		setServerCashbackPercent(null);
		setServerMaxCoveragePercent(null);
		setServerPointRateRub(null);
		setReferralCampaignTerms(null);
		setActiveHolds([]);
		setPaidPayments([]);
		setReferralsList([]);
		setIssuedCertificates([]);
		setLoyaltyLoadError(null);
		setAccrueInputRub("");
		setIsAccrueOpen(false);
		setLedger([]);
	}, [patientId, isOpen]);

	// Keep initial balance props synchronized before live fetch returns, without resetting user drafts
	useEffect(() => {
		if (!isOpen || hasLoadedLiveBalanceRef.current) return;
		setPointsBalance(initialPointsBalance);
		setLifetimeSpentKop(initialLifetimeSpentKop);
		if (!hasUserEditedRequestedPointsRef.current) {
			setRequestedPointsRubRaw(
				resolveInitialRequestedPointsRub(initialPropsRef.current.currentInvoiceAmountKop, initialPointsBalance),
			);
		}
	}, [isOpen, initialPointsBalance, initialLifetimeSpentKop]);

	// Update default redemption suggestion when invoice amount changes without touching drafts
	useEffect(() => {
		if (!isOpen || hasUserEditedRequestedPointsRef.current) return;
		setRequestedPointsRubRaw(
			resolveInitialRequestedPointsRub(currentInvoiceAmountKop, pointsBalanceRef.current),
		);
	}, [isOpen, currentInvoiceAmountKop]);

	// 1. Live API Data Sync & Family Ecosystem Sync (Мандат 8wy, zero-mocks)
	useEffect(() => {
		if (!isOpen || !patientId) return;
		const currentPatientId: string = patientId;
		const controller = new AbortController();
		const { signal } = controller;
		async function fetchLiveLoyaltyAndFamily() {
			if (!signal.aborted) setLoyaltyLoadError(null);
			const errorsSet = new Set<string>();
			const {
				patientName: currentPatientName,
				medicalCardNumber: currentMedicalCardNumber,
			} = initialPropsRef.current;
			try {
				const headers = denteClinicalReadHeaders();
				const balRes = await fetch(`/api/loyalty/balance/${encodeURIComponent(currentPatientId)}`, { headers, signal });
				if (balRes.ok) {
					const rawBal = await readLoyaltyResponseJson(balRes);
					const data = unwrapLoyaltyDataRecord(rawBal);
					if (!signal.aborted) {
						hasLoadedLiveBalanceRef.current = true;
						if (typeof data.activePoints === "number" && Number.isFinite(data.activePoints)) {
							setPointsBalance(data.activePoints);
							if (!hasUserEditedRequestedPointsRef.current || data.activePoints <= 0) {
								setRequestedPointsRubRaw(
									resolveInitialRequestedPointsRub(initialPropsRef.current.currentInvoiceAmountKop, data.activePoints),
								);
							}
						} else if (data.activePoints !== undefined && data.activePoints !== null) {
							errorsSet.add("баланс бонусов");
						}
						if (typeof data.nearestExpiringPoints === "number" && Number.isFinite(data.nearestExpiringPoints)) {
							setNearestExpiringPoints(data.nearestExpiringPoints);
						}
						if (typeof data.nearestExpirationDate === "string") setNearestExpirationDate(data.nearestExpirationDate);
						if (typeof data.daysUntilNearestExpiration === "number" && Number.isFinite(data.daysUntilNearestExpiration)) {
							setDaysUntilExpiration(data.daysUntilNearestExpiration);
						}
						if (typeof data.lifetimeExpiredPoints === "number" && Number.isFinite(data.lifetimeExpiredPoints)) {
							setLifetimeExpiredPoints(data.lifetimeExpiredPoints);
						}
						if (typeof data.cashbackPercent === "number" && Number.isFinite(data.cashbackPercent)) {
							setServerCashbackPercent(data.cashbackPercent);
						}
						if (typeof data.maxInvoiceCoveragePercent === "number" && Number.isFinite(data.maxInvoiceCoveragePercent)) {
							setServerMaxCoveragePercent(data.maxInvoiceCoveragePercent);
						}
						if (typeof data.pointRateRub === "number" && Number.isFinite(data.pointRateRub)) {
							setServerPointRateRub(data.pointRateRub);
						}
					}
				} else if (!signal.aborted) {
					errorsSet.add("баланс бонусов");
				}
				const famRes = await fetch(`/api/loyalty/family/${encodeURIComponent(currentPatientId)}`, { headers, signal });
				if (famRes.ok) {
					const rawFam = await readLoyaltyResponseJson(famRes);
					const famData = unwrapLoyaltyDataRecord(rawFam);
					const membersRaw = Array.isArray(famData.members) ? famData.members : [];
					if (!signal.aborted && famData.hasFamilyGroup === true && membersRaw.length > 0) {
						setHasFamilyGroup(true);
						if (typeof famData.familyName === "string") setFamilyName(famData.familyName);
						else if (typeof famData.name === "string") setFamilyName(famData.name);
						if (typeof famData.familyGroupId === "string") setFamilyGroupId(famData.familyGroupId);
						else if (typeof famData.id === "string") setFamilyGroupId(famData.id);
						setFamilyMembers(membersRaw.flatMap((rawMember) => {
							const m = toLoyaltyRecord(rawMember);
							const pid = typeof m.patientId === "string" ? m.patientId : typeof m.id === "string" ? m.id : "";
							if (!pid) {
								errorsSet.add("участники семейного счёта");
								return [];
							}
							const fullName = typeof m.fullName === "string" ? m.fullName : typeof m.name === "string" ? m.name : "Член семьи";
							const roleRu = typeof m.roleRu === "string" ? m.roleRu : typeof m.relation === "string" ? m.relation : "Член семьи";
							const pts = parseLoyaltyStrictFiniteField(
								m.individualPointsBalance ?? m.balancePoints,
								"family.individualPointsBalance",
							);
							const rawSpent = m.lifetimeSpentKop;
							const spent =
								rawSpent === undefined || rawSpent === null || (typeof rawSpent === "string" && rawSpent.trim() === "")
									? 0
									: parseLoyaltyStrictKopecksField(rawSpent, "family.lifetimeSpentKop");
							if (pts === null || spent === null) {
								errorsSet.add("баланс участника семьи");
								return [];
							}
							return [{
								patientId: pid,
								fullName,
								roleRu,
								individualPointsBalance: pts,
								lifetimeSpentKop: spent,
								isBonusSpendingAllowed: true,
							}];
						}));
					} else if (!signal.aborted) { setHasFamilyGroup(false); setFamilyMembers([]); setFamilyName(""); setFamilyGroupId(null); }
				} else if (!signal.aborted) {
					setHasFamilyGroup(false);
					setFamilyMembers([]);
					setFamilyName("");
					setFamilyGroupId(null);
					errorsSet.add("семейный счёт");
				}
				const txRes = await fetch(`/api/loyalty/transactions/${encodeURIComponent(currentPatientId)}`, { headers, signal });
				if (txRes.ok) {
					const rawTx = await readLoyaltyResponseJson(txRes);
					const data = unwrapLoyaltyDataRecord(rawTx);
					if (!signal.aborted && Array.isArray(data.transactions)) {
						setLedger(data.transactions.flatMap((rawItem) => {
							const t = toLoyaltyRecord(rawItem);
							const txId = typeof t.id === "string" && t.id.trim() ? t.id.trim() : null;
							const amountPoints = parseLoyaltyStrictFiniteField(t.amountPoints, "ledger.amountPoints");
							const balanceAfterPoints = parseLoyaltyStrictFiniteField(
								t.balanceAfterPoints,
								"ledger.balanceAfterPoints",
							);
							if (!txId || amountPoints === null || balanceAfterPoints === null) {
								errorsSet.add("некорректные строки истории операций");
								return [];
							}
							const txType = typeof t.type === "string" ? t.type : "";
							const createdAtVal = typeof t.createdAt === "string" ? t.createdAt : "";
							const resolvedStaffName = resolveLoyaltyTransactionStaffName(t, txType);
							return [{
								id: txId,
								timestampIso: createdAtVal ? formatLoyaltyTimestampInClinicTz(createdAtVal) : "",
								patientId: currentPatientId,
								patientName: currentPatientName,
								medicalCardNumber: currentMedicalCardNumber,
								operationType: txType === "expired" ? "expired" : txType.includes("accrual") ? "accrual" : "redemption",
								operationTypeRu: txType === "expired" ? "Сгорание по сроку" : txType.includes("accrual") ? "Начисление бонусов" : "Списание бонусов",
								invoiceAmountKop: 0,
								pointsDeltaRub: amountPoints,
								balanceAfterRub: balanceAfterPoints,
								paymentMethodRu: "Бонусный счёт",
								...(resolvedStaffName ? { staffNameRu: resolvedStaffName } : {}),
								noteRu: typeof t.description === "string" ? t.description : "Операция с баллами",
							}];
						}));
						if (Array.isArray(data.activeHolds)) {
							setActiveHolds(
								data.activeHolds.flatMap((rawHold) => {
									const h = toLoyaltyRecord(rawHold);
									const holdId = typeof h.id === "string" && h.id.trim() ? h.id.trim() : "";
									const pts = parseLoyaltyStrictFiniteField(h.amountPoints, "activeHold.amountPoints");
									if (!holdId || pts === null) {
										errorsSet.add("удержанные бонусы");
										return [];
									}
									return [{
										id: holdId,
										amountPoints: pts,
										description: typeof h.description === "string" ? h.description : "",
										createdAt: typeof h.createdAt === "string" ? h.createdAt : "",
									}];
								}),
							);
						} else {
							setActiveHolds([]);
						}
					}
				} else if (!signal.aborted) {
					setLedger([]);
					setActiveHolds([]);
					errorsSet.add("историю операций");
				}

				const [refCodeSettled, refListSettled, certsSettled, paidPaymentsSettled] = await Promise.allSettled([
					fetch(`/api/referrals/my-code/${encodeURIComponent(currentPatientId)}`, { headers, signal }),
					fetch(`/api/loyalty/referrals/${encodeURIComponent(currentPatientId)}`, { headers, signal }),
					fetch("/api/loyalty/certificates/list", { headers, signal }),
					fetchPatientPaidPaymentsApi(currentPatientId, { signal }),
				]);
				if (signal.aborted) return;

				if (paidPaymentsSettled.status === "fulfilled") {
					setPaidPayments(paidPaymentsSettled.value);
				} else {
					if (!isAbortError(paidPaymentsSettled.reason, signal)) {
						clientLogger.warn("[LoyaltyStudioModal] Paid payments fetch failed", paidPaymentsSettled.reason, {
							module: "useLoyaltyStudioState",
						});
						setPaidPayments([]);
						errorsSet.add("историю оплат");
					}
				}
				if (refCodeSettled.status === "fulfilled" && refCodeSettled.value.ok) {
					const rawCode = await readLoyaltyResponseJson(refCodeSettled.value);
					const codeData = unwrapLoyaltyDataRecord(rawCode);
					if (!signal.aborted) {
						setReferralInviteUrl(typeof codeData.inviteUrl === "string" ? codeData.inviteUrl : "");
						setReferralShareCode(typeof codeData.referralCode === "string" ? codeData.referralCode : "");
					}
				} else if (!signal.aborted) {
					if (refCodeSettled.status === "rejected" && isAbortError(refCodeSettled.reason, signal)) return;
					setReferralInviteUrl("");
					setReferralShareCode("");
					errorsSet.add("реферальную ссылку");
				}
				if (refListSettled.status === "fulfilled" && refListSettled.value.ok) {
					const rawRefList = await readLoyaltyResponseJson(refListSettled.value);
					const refListData = unwrapLoyaltyDataRecord(rawRefList);
					const items = Array.isArray(refListData.referrals) ? refListData.referrals : [];
					if (!signal.aborted) {
						const rawTerms = toLoyaltyRecord(refListData.campaignTerms);
						const tier1Pts = parseLoyaltyStrictFiniteField(rawTerms.referrerTier1Points, "campaign.referrerTier1Points");
						const welcomePts = parseLoyaltyStrictFiniteField(rawTerms.refereeWelcomePoints, "campaign.refereeWelcomePoints");
						const minSpendRub = parseLoyaltyStrictFiniteField(rawTerms.minFirstSpendThresholdRub, "campaign.minFirstSpendThresholdRub");
						if (tier1Pts !== null && welcomePts !== null && minSpendRub !== null) {
							setReferralCampaignTerms({
								isConfigured: rawTerms.isConfigured === true,
								referrerTier1Points: tier1Pts,
								refereeWelcomePoints: welcomePts,
								minFirstSpendThresholdRub: minSpendRub,
							});
						} else {
							setReferralCampaignTerms(null);
						}
						setReferralsList(items.flatMap((item) => {
							const r = toLoyaltyRecord(item);
							const refId = typeof r.id === "string" ? r.id.trim() : "";
							if (!refId) {
								errorsSet.add("список рекомендаций");
								return [];
							}
							return [{
								id: refId,
								invitedPatientName: typeof r.invitedPatientName === "string" ? r.invitedPatientName : "Приглашённый пациент",
								status: typeof r.status === "string" ? r.status : "pending",
								rewardRub: parseLoyaltyStrictFiniteField(r.rewardRub, "referral.rewardRub"),
								isRewardCredited: r.isRewardCredited === true,
								note: typeof r.note === "string" ? r.note : "",
								createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
							}];
						}));
					}
				} else if (!signal.aborted) {
					if (refListSettled.status === "rejected" && isAbortError(refListSettled.reason, signal)) return;
					setReferralCampaignTerms(null);
					setReferralsList([]);
					errorsSet.add("список рекомендаций");
				}
				if (certsSettled.status === "fulfilled" && certsSettled.value.ok) {
					const rawCerts = await readLoyaltyResponseJson(certsSettled.value);
					const certsData = unwrapLoyaltyDataRecord(rawCerts);
					const certItems = Array.isArray(certsData.certificates) ? certsData.certificates : [];
					if (!signal.aborted) {
						setIssuedCertificates(
							certItems.flatMap((item) => {
								const c = toLoyaltyRecord(item);
								const rawBal = c.currentBalanceKop;
								const parsedBal =
									typeof rawBal === "number" && Number.isFinite(rawBal) && Number.isInteger(rawBal)
										? rawBal
										: typeof rawBal === "string" && /^-?\d+$/.test(rawBal.trim())
											? Number.parseInt(rawBal.trim(), 10)
											: null;
								const id = typeof c.id === "string" ? c.id.trim() : "";
								const serialNumber = typeof c.serialNumber === "string" ? c.serialNumber.trim() : "";
								if (parsedBal === null || !Number.isSafeInteger(parsedBal) || !id || !serialNumber) {
									errorsSet.add("список сертификатов");
									return [];
								}
								return [{
									id,
									serialNumber,
									currentBalanceKop: parsedBal,
									status: typeof c.status === "string" ? c.status : "active",
								}];
							}),
						);
					}
				} else if (!signal.aborted) {
					if (certsSettled.status === "rejected" && isAbortError(certsSettled.reason, signal)) return;
					setIssuedCertificates([]);
					errorsSet.add("список сертификатов");
				}

				if (!signal.aborted && errorsSet.size > 0) {
					const msg = `Не удалось загрузить: ${Array.from(errorsSet).join(", ")}. Повторите попытку.`;
					setLoyaltyLoadError(msg);
					showToast(msg, "warning");
				}
			} catch (err) {
				if (isAbortError(err, signal)) return;
				clientLogger.error("[LoyaltyStudioModal] Live loyalty fetch error", err, { module: "useLoyaltyStudioState" });
				if (!signal.aborted) {
					setLoyaltyLoadError("Не удалось загрузить данные программы лояльности. Проверьте соединение и повторите попытку.");
					showToast("Не удалось загрузить данные программы лояльности", "warning");
				}
			}
		}
		void fetchLiveLoyaltyAndFamily();
		return () => {
			controller.abort();
		};
	}, [isOpen, patientId, loyaltyReloadTick]);

	// 2. Progression & Family calculations
	const progression = useMemo(() => calculateTierProgression(lifetimeSpentKop), [lifetimeSpentKop]);
	const effectiveFamilyGroupId = familyGroupId ?? "";
	const familyLastName = patientName.trim().split(/\s+/)[0] || "";
	const defaultFamilyLabel = familyLastName ? `Семья ${familyLastName}` : "Семейный счёт";
	const familyPool = useMemo(() => calculateFamilyPoolBalance(effectiveFamilyGroupId, familyName || defaultFamilyLabel, familyMembers), [effectiveFamilyGroupId, familyName, defaultFamilyLabel, familyMembers]);
	const activeEffectiveBalanceRub = (hasFamilyGroup && selectedFamilyMemberId) ? familyPool.totalPooledPoints : pointsBalance;

	const redemption = useMemo(() => calculateLoyaltyRedemption({
		grossInvoiceKop: currentInvoiceAmountKop, availablePointsBalanceRub: activeEffectiveBalanceRub,
		requestedPointsRub, tierId: progression.currentTier.id, isDoctorOverride,
	}), [currentInvoiceAmountKop, activeEffectiveBalanceRub, requestedPointsRub, progression.currentTier.id, isDoctorOverride]);

	const patientReferralLink = referralInviteUrl;
	const retryLoadLoyalty = useCallback(() => setLoyaltyReloadTick((prev) => prev + 1), []);

	// 3. Handlers (in-flight guarded against double-tap races)
	const handleApplyPoints = () =>
		runGuardedMutation(() =>
			actionApplyPoints({
				patientId, patientName, medicalCardNumber, currentInvoiceAmountKop,
				activeEffectiveBalanceRub, pointsBalance, isDoctorOverride, hasFamilyGroup,
				selectedFamilyMemberId, familyMembers, familyGroupId: familyPool.familyGroupId,
				familyName: familyPool.familyName, totalPooledPoints: familyPool.totalPooledPoints,
				redemption, progression, setPointsBalance, setLedger, onRedeemSuccess,
			}),
		);

	const handleAccruePoints = () =>
		runGuardedMutation(() =>
			actionAccruePoints({
				patientId, patientName, medicalCardNumber, pointsBalance,
				accrueInputRub, setPointsBalance, setLedger, setAccrueInputRub, setIsAccrueOpen,
			}),
		);

	const handleCreateFamilyGroup = () =>
		runGuardedMutation(async () => {
			if (!patientId) {
				showToast("Пациент не выбран", "warning");
				return;
			}
			const gName = newFamilyGroupName.trim() || defaultFamilyLabel;
			try {
				const rawCreated = await createFamilyGroupApi({ name: gName, headPatientId: patientId });
				const created = unwrapLoyaltyDataRecord(toLoyaltyRecord(rawCreated));
				if (typeof created.id === "string") setFamilyGroupId(created.id);
				setFamilyName(gName); setHasFamilyGroup(true);
				setFamilyMembers([{ patientId, fullName: `${patientName} (Глава)`, roleRu: "Глава семьи", individualPointsBalance: pointsBalance, lifetimeSpentKop, isBonusSpendingAllowed: true }]);
				setIsCreateFamilyOpen(false); showToast(`Семейный счёт «${gName}» активирован`, "success");
				retryLoadLoyalty();
			} catch (err) {
				if (err instanceof HttpResponseError) {
					showToast(err.message || "Не удалось создать семейную группу", "warning");
					return;
				}
				clientLogger.error("[LoyaltyStudioModal] Family creation failed", err, { module: "useLoyaltyStudioState" });
				showToast("Ошибка сети при создании семейной группы", "error");
			}
		});

	const handleLinkRelative = () =>
		runGuardedMutation(async () => {
			if (!patientId) { showToast("Пациент не выбран", "warning"); return; }
			const input = relativePatientIdInput.trim();
			if (!input) { showToast("Укажите телефон или ФИО родственника", "warning"); return; }
			if (input === patientId) { showToast("Нельзя привязать пациента к самому себе", "warning"); return; }

			try {
				const res = await postLoyaltyJson("/api/loyalty/family/link", {
					primaryPatientId: patientId,
					relativePatientId: input,
					relationRole: relativeRoleInput,
				});
				if (!res.ok) {
					const err = await readLoyaltyResponseJson(res);
					showToast(extractLoyaltyErrorMessage(err, "Пациент не найден в картотеке клиники"), "warning");
					return;
				}
				const raw = await readLoyaltyResponseJson(res);
				const data = unwrapLoyaltyDataRecord(raw);
				if (typeof data.familyGroupId === "string") setFamilyGroupId(data.familyGroupId);
				setHasFamilyGroup(true);
				setRelativePatientIdInput("");
				setIsCreateFamilyOpen(false);
				showToast(typeof data.message === "string" ? data.message : "Родственник привязан к семейному счёту", "success");
				retryLoadLoyalty();
			} catch (err) {
				if (err instanceof HttpResponseError) {
					showToast(err.message || "Не удалось добавить родственника в семью", "warning");
					return;
				}
				clientLogger.warn("[LoyaltyStudioModal] Link relative failed", err, { module: "useLoyaltyStudioState" });
				showToast("Ошибка привязки родственника к семейному счёту", "warning");
			}
		});

	const handleVerifyCertificate = () =>
		runGuardedMutation(() =>
			actionVerifyCertificate({ certSerial, currentInvoiceAmountKop, setCertFeedback, setVerifiedCertificate }),
		);

	const handleRedeemCertificate = () =>
		runGuardedMutation(() =>
			actionRedeemCertificate({
				verifiedCertificate, currentInvoiceAmountKop, patientId, patientName,
				medicalCardNumber, pointsBalance, setCertFeedback, setVerifiedCertificate, setCertSerial, setLedger, onRedeemSuccess,
			}),
		);

	const handleIssueCertificate = (nominalKop: number, title: string) =>
		runGuardedMutation(() =>
			actionIssueCertificate({
				nominalKop, title, patientId, patientName, medicalCardNumber, pointsBalance, setCertSerial, setCertFeedback, setLedger,
			}),
		);

	const handleCopyReferralLink = () => {
		if (!patientReferralLink) {
			showToast("Реферальная ссылка ещё не загружена — нажмите «Повторить»", "warning");
			return;
		}
		void copyToClinicClipboard(patientReferralLink).then((ok) => {
			if (ok) {
				showToast("Реферальная ссылка скопирована в буфер обмена", "success");
			} else {
				clientLogger.warn("[LoyaltyStudioModal] Failed to copy referral link", undefined, { module: "useLoyaltyStudioState" });
				showToast("Не удалось скопировать реферальную ссылку", "warning");
			}
		});
	};

	const handleSendReferralInvite = () =>
		runGuardedMutation(async () => {
			const trimmedName = refFriendName.trim();
			if (!trimmedName) { showToast("Укажите имя приглашённого друга", "warning"); return; }
			if (!patientId) { showToast("Пациент не выбран", "warning"); return; }
			try {
				const res = await postLoyaltyJson("/api/loyalty/referrals/register", {
					referrerPatientId: patientId,
					invitedPatientName: trimmedName,
					invitedPatientPhone: refFriendPhone.trim() || undefined,
				});
				if (!res.ok) {
					const errJson = await readLoyaltyResponseJson(res);
					showToast(extractLoyaltyErrorMessage(errJson, "Ошибка регистрации реферального приглашения"), "error");
					return;
				}
				const regData = unwrapLoyaltyDataRecord(await readLoyaltyResponseJson(res));
				if (typeof regData.referralCode === "string" && regData.referralCode.length > 0) {
					setReferralShareCode(regData.referralCode);
				}
				showToast("Реферальное приглашение создано. Бонус начислим по правилам акции после первой оплаты лечения", "success");
				setRefFriendName("");
				setRefFriendPhone("");
				setLoyaltyReloadTick((prev) => prev + 1);
			} catch (err) {
				clientLogger.error("[LoyaltyStudioModal] Referral register call failed", err, { module: "useLoyaltyStudioState" });
				showToast("Сетевой сбой при регистрации реферального приглашения", "error");
			}
		});

	const handleDownloadCsv = () => {
		const safePatientId = (patientId ?? "").trim() || "export";
		const blob = new Blob([exportLoyaltyLedgerToCsv(ledger)], { type: "text/csv;charset=utf-8;" }), url = URL.createObjectURL(blob), link = document.createElement("a");
		link.href = url; link.setAttribute("download", `loyalty-ledger-${safePatientId}.csv`);
		document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
		showToast("Выгрузка реестра операций сформирована", "info");
	};

	return {
		activeTab, setActiveTab, pointsBalance, lifetimeSpentKop, nearestExpiringPoints, nearestExpirationDate, daysUntilExpiration, lifetimeExpiredPoints,
		requestedPointsRub, setRequestedPointsRub, isDoctorOverride, setIsDoctorOverride, selectedFamilyMemberId, setSelectedFamilyMemberId,
		familyMembers, familyName, hasFamilyGroup, isCreateFamilyOpen, setIsCreateFamilyOpen, newFamilyGroupName, setNewFamilyGroupName,
		relativePatientIdInput, setRelativePatientIdInput, relativeRoleInput, setRelativeRoleInput, certSerial, setCertSerial, certFeedback,
		verifiedCertificate, refFriendName, setRefFriendName, refFriendPhone, setRefFriendPhone,
		referralShareCode, referralsList, issuedCertificates, loyaltyLoadError, retryLoadLoyalty,
		serverCashbackPercent, serverMaxCoveragePercent, serverPointRateRub, referralCampaignTerms,
		activeHolds, paidPayments,
		accrueInputRub, setAccrueInputRub,
		isAccrueOpen, setIsAccrueOpen, ledger, progression, familyPool, activeEffectiveBalanceRub, redemption, patientReferralLink,
		handleApplyPoints, handleAccruePoints, handleCreateFamilyGroup, handleLinkRelative, handleVerifyCertificate,
		handleRedeemCertificate, handleIssueCertificate, handleCopyReferralLink, handleSendReferralInvite, handleDownloadCsv,
	};
}
