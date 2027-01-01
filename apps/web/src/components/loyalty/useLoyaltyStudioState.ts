/**
 * DENTE Dental CRM — Хук Состояния Студии Лояльности (LOYALTY STATE SSOT)
 * Мандат 8b (Декомпозиция хука <= 280 строк), Мандат 8bm (Целочисленные копейки).
 * Запрет сырых * 100 и / 100 — строго rublesToKopecks и kopecksToRubles.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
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

interface UnusedMarkerRemoved {}

export function resolveInitialRequestedPointsRub(
	invoiceAmountKop: number,
	availablePointsRub: number,
): number {
	if (!Number.isFinite(invoiceAmountKop) || invoiceAmountKop <= 0) return 0;
	if (!Number.isFinite(availablePointsRub) || availablePointsRub <= 0) return 0;
	return Math.min(500, Math.floor(availablePointsRub));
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

	// Reset draft & loaded patient state on patient change or modal close (Mandate 8bn / 8zq)
	useEffect(() => {
		setActiveTab("balance");
		setPointsBalance(initialPointsBalance);
		setLifetimeSpentKop(initialLifetimeSpentKop);
		setNearestExpiringPoints(0);
		setNearestExpirationDate(null);
		setDaysUntilExpiration(null);
		setLifetimeExpiredPoints(0);
		hasUserEditedRequestedPointsRef.current = false;
		setRequestedPointsRubRaw(
			resolveInitialRequestedPointsRub(currentInvoiceAmountKop, initialPointsBalance),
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
	}, [patientId, isOpen, initialPointsBalance, initialLifetimeSpentKop]);

	// 1. Live API Data Sync & Family Ecosystem Sync (Мандат 8wy, zero-mocks)
	useEffect(() => {
		if (!isOpen || !patientId) return;
		const currentPatientId: string = patientId;
		let isCancelled = false;
		async function fetchLiveLoyaltyAndFamily() {
			if (!isCancelled) setLoyaltyLoadError(null);
			const errors: string[] = [];
			try {
				const headers = denteClinicalReadHeaders();
				const balRes = await fetch(`/api/loyalty/balance/${encodeURIComponent(currentPatientId)}`, { headers });
				if (balRes.ok) {
					const rawBal = await readLoyaltyResponseJson(balRes);
					const data = unwrapLoyaltyDataRecord(rawBal);
					if (!isCancelled) {
						if (typeof data.activePoints === "number") {
							setPointsBalance(data.activePoints);
							if (!hasUserEditedRequestedPointsRef.current || data.activePoints <= 0) {
								setRequestedPointsRubRaw(
									resolveInitialRequestedPointsRub(currentInvoiceAmountKop, data.activePoints),
								);
							}
						}
						if (typeof data.nearestExpiringPoints === "number") setNearestExpiringPoints(data.nearestExpiringPoints);
						if (typeof data.nearestExpirationDate === "string") setNearestExpirationDate(data.nearestExpirationDate);
						if (typeof data.daysUntilNearestExpiration === "number") setDaysUntilExpiration(data.daysUntilNearestExpiration);
						if (typeof data.lifetimeExpiredPoints === "number") setLifetimeExpiredPoints(data.lifetimeExpiredPoints);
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
				} else if (!isCancelled) {
					errors.push("баланс бонусов");
				}
				const famRes = await fetch(`/api/loyalty/family/${encodeURIComponent(currentPatientId)}`, { headers });
				if (famRes.ok) {
					const rawFam = await readLoyaltyResponseJson(famRes);
					const famData = unwrapLoyaltyDataRecord(rawFam);
					const membersRaw = Array.isArray(famData.members) ? famData.members : [];
					if (!isCancelled && famData.hasFamilyGroup === true && membersRaw.length > 0) {
						setHasFamilyGroup(true);
						if (typeof famData.familyName === "string") setFamilyName(famData.familyName);
						else if (typeof famData.name === "string") setFamilyName(famData.name);
						if (typeof famData.familyGroupId === "string") setFamilyGroupId(famData.familyGroupId);
						else if (typeof famData.id === "string") setFamilyGroupId(famData.id);
						setFamilyMembers(membersRaw.flatMap((rawMember) => {
							const m = toLoyaltyRecord(rawMember);
							const pid = typeof m.patientId === "string" ? m.patientId : typeof m.id === "string" ? m.id : "";
							if (!pid) return [];
							const fullName = typeof m.fullName === "string" ? m.fullName : typeof m.name === "string" ? m.name : "Член семьи";
							const roleRu = typeof m.roleRu === "string" ? m.roleRu : typeof m.relation === "string" ? m.relation : "Член семьи";
							const pts = parseLoyaltyStrictFiniteField(
								m.individualPointsBalance ?? m.balancePoints,
								"family.individualPointsBalance",
							);
							const spent = parseLoyaltyStrictKopecksField(
								m.lifetimeSpentKop,
								"family.lifetimeSpentKop",
							);
							if (pts === null) {
								errors.push("баланс участника семьи");
								return [];
							}
							return [{
								patientId: pid,
								fullName,
								roleRu,
								individualPointsBalance: pts,
								lifetimeSpentKop: spent ?? 0,
								isBonusSpendingAllowed: true,
							}];
						}));
					} else if (!isCancelled) { setHasFamilyGroup(false); setFamilyMembers([]); setFamilyName(""); setFamilyGroupId(null); }
				} else if (!isCancelled) {
					setHasFamilyGroup(false);
					setFamilyMembers([]);
					setFamilyName("");
					setFamilyGroupId(null);
					errors.push("семейный счёт");
				}
				const txRes = await fetch(`/api/loyalty/transactions/${encodeURIComponent(currentPatientId)}`, { headers });
				if (txRes.ok) {
					const rawTx = await readLoyaltyResponseJson(txRes);
					const data = unwrapLoyaltyDataRecord(rawTx);
					if (!isCancelled && Array.isArray(data.transactions)) {
						setLedger(data.transactions.flatMap((rawItem) => {
							const t = toLoyaltyRecord(rawItem);
							const txId = typeof t.id === "string" && t.id.trim() ? t.id.trim() : null;
							const amountPoints = parseLoyaltyStrictFiniteField(t.amountPoints, "ledger.amountPoints");
							const balanceAfterPoints = parseLoyaltyStrictFiniteField(
								t.balanceAfterPoints,
								"ledger.balanceAfterPoints",
							);
							if (!txId || amountPoints === null || balanceAfterPoints === null) {
								errors.push("некорректные строки истории операций");
								return [];
							}
							const txType = typeof t.type === "string" ? t.type : "";
							const createdAtVal = typeof t.createdAt === "string" ? t.createdAt : "";
							const resolvedStaffName = resolveLoyaltyTransactionStaffName(t, txType);
							return [{
								id: txId,
								timestampIso: createdAtVal ? formatLoyaltyTimestampInClinicTz(createdAtVal) : "",
								patientId: currentPatientId,
								patientName,
								medicalCardNumber,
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
									if (!holdId || pts === null) return [];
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
				} else if (!isCancelled) {
					setLedger([]);
					setActiveHolds([]);
					errors.push("историю операций");
				}

				const [refCodeRes, refListRes, certsRes, paidPaymentsRes] = await Promise.all([
					fetch(`/api/referrals/my-code/${encodeURIComponent(currentPatientId)}`, { headers }),
					fetch(`/api/loyalty/referrals/${encodeURIComponent(currentPatientId)}`, { headers }),
					fetch("/api/loyalty/certificates/list", { headers }),
					fetchPatientPaidPaymentsApi(currentPatientId).catch((payErr: unknown) => {
						clientLogger.warn("[LoyaltyStudioModal] Paid payments fetch skipped/failed", payErr, {
							module: "useLoyaltyStudioState",
						});
						return null;
					}),
				]);
				if (!isCancelled) {
					setPaidPayments(paidPaymentsRes ?? []);
				}
				if (refCodeRes.ok) {
					const rawCode = await readLoyaltyResponseJson(refCodeRes);
					const codeData = unwrapLoyaltyDataRecord(rawCode);
					if (!isCancelled) {
						setReferralInviteUrl(typeof codeData.inviteUrl === "string" ? codeData.inviteUrl : "");
						setReferralShareCode(typeof codeData.referralCode === "string" ? codeData.referralCode : "");
					}
				} else if (!isCancelled) {
					setReferralInviteUrl("");
					setReferralShareCode("");
					errors.push("реферальную ссылку");
				}
				if (refListRes.ok) {
					const rawRefList = await readLoyaltyResponseJson(refListRes);
					const refListData = unwrapLoyaltyDataRecord(rawRefList);
					const items = Array.isArray(refListData.referrals) ? refListData.referrals : [];
					if (!isCancelled) {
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
						setReferralsList(items.map((item) => {
							const r = toLoyaltyRecord(item);
							return {
								id: typeof r.id === "string" ? r.id : "",
								invitedPatientName: typeof r.invitedPatientName === "string" ? r.invitedPatientName : "Приглашённый пациент",
								status: typeof r.status === "string" ? r.status : "pending",
								rewardRub: parseLoyaltyStrictFiniteField(r.rewardRub, "referral.rewardRub"),
								isRewardCredited: r.isRewardCredited === true,
								note: typeof r.note === "string" ? r.note : "",
								createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
							};
						}).filter((r) => r.id.length > 0));
					}
				} else if (!isCancelled) {
					setReferralCampaignTerms(null);
					setReferralsList([]);
					errors.push("список рекомендаций");
				}
				if (certsRes.ok) {
					const rawCerts = await readLoyaltyResponseJson(certsRes);
					const certsData = unwrapLoyaltyDataRecord(rawCerts);
					const certItems = Array.isArray(certsData.certificates) ? certsData.certificates : [];
					if (!isCancelled) {
						setIssuedCertificates(
							certItems
								.map((item) => {
									const c = toLoyaltyRecord(item);
									const rawBal = c.currentBalanceKop;
									const parsedBal =
										typeof rawBal === "number" && Number.isFinite(rawBal) && Number.isInteger(rawBal)
											? rawBal
											: typeof rawBal === "string" && /^-?\d+$/.test(rawBal.trim())
												? Number.parseInt(rawBal.trim(), 10)
												: null;
									if (parsedBal === null || !Number.isSafeInteger(parsedBal)) {
										return null;
									}
									const id = typeof c.id === "string" ? c.id : "";
									const serialNumber = typeof c.serialNumber === "string" ? c.serialNumber : "";
									if (!id || !serialNumber) {
										return null;
									}
									return {
										id,
										serialNumber,
										currentBalanceKop: parsedBal,
										status: typeof c.status === "string" ? c.status : "active",
									};
								})
								.filter((row): row is { id: string; serialNumber: string; currentBalanceKop: number; status: string } => row !== null),
						);
					}
				} else if (!isCancelled) {
					setIssuedCertificates([]);
					errors.push("список сертификатов");
				}

				if (!isCancelled && errors.length > 0) {
					const msg = `Не удалось загрузить: ${errors.join(", ")}. Повторите попытку.`;
					setLoyaltyLoadError(msg);
					showToast(msg, "warning");
				}
			} catch (err) {
				clientLogger.error("[LoyaltyStudioModal] Live loyalty fetch error", err, { module: "useLoyaltyStudioState" });
				if (!isCancelled) {
					setLoyaltyLoadError("Не удалось загрузить данные программы лояльности. Проверьте соединение и повторите попытку.");
				}
				showToast("Не удалось загрузить данные программы лояльности", "warning");
			}
		}
		void fetchLiveLoyaltyAndFamily();
		return () => { isCancelled = true; };
	}, [isOpen, patientId, patientName, medicalCardNumber, loyaltyReloadTick]);

	// 2. Progression & Family calculations
	const progression = useMemo(() => calculateTierProgression(lifetimeSpentKop), [lifetimeSpentKop]);
	const effectiveFamilyGroupId = familyGroupId || `fam-${patientId}`;
	const familyLastName = patientName.trim().split(/\s+/)[0] || "";
	const defaultFamilyLabel = familyLastName ? `Семья ${familyLastName}` : "Семейный счёт";
	const familyPool = useMemo(() => calculateFamilyPoolBalance(effectiveFamilyGroupId, familyName || defaultFamilyLabel, familyMembers), [effectiveFamilyGroupId, familyName, defaultFamilyLabel, familyMembers]);
	const activeEffectiveBalanceRub = (hasFamilyGroup && selectedFamilyMemberId) ? familyPool.totalPooledPoints : pointsBalance;

	const redemption = useMemo(() => calculateLoyaltyRedemption({
		grossInvoiceKop: currentInvoiceAmountKop, availablePointsBalanceRub: activeEffectiveBalanceRub,
		requestedPointsRub, tierId: progression.currentTier.id, isDoctorOverride,
	}), [currentInvoiceAmountKop, activeEffectiveBalanceRub, requestedPointsRub, progression.currentTier.id, isDoctorOverride]);

	const patientReferralLink = referralInviteUrl;
	const retryLoadLoyalty = () => setLoyaltyReloadTick((prev) => prev + 1);

	// 3. Handlers
	const handleApplyPoints = () => actionApplyPoints({
		patientId, patientName, medicalCardNumber, currentInvoiceAmountKop,
		activeEffectiveBalanceRub, pointsBalance, isDoctorOverride, hasFamilyGroup,
		selectedFamilyMemberId, familyMembers, familyGroupId: familyPool.familyGroupId,
		familyName: familyPool.familyName, totalPooledPoints: familyPool.totalPooledPoints,
		redemption, progression, setPointsBalance, setLedger, onRedeemSuccess,
	});

	const handleAccruePoints = () => actionAccruePoints({
		patientId, patientName, medicalCardNumber, pointsBalance,
		accrueInputRub, setPointsBalance, setLedger, setAccrueInputRub, setIsAccrueOpen,
	});

	const handleCreateFamilyGroup = async () => {
		const gName = newFamilyGroupName.trim() || defaultFamilyLabel;
		try {
			const rawCreated = await createFamilyGroupApi({ name: gName, headPatientId: patientId ?? "" });
			const created = unwrapLoyaltyDataRecord(toLoyaltyRecord(rawCreated));
			if (typeof created.id === "string") setFamilyGroupId(created.id);
			setFamilyName(gName); setHasFamilyGroup(true);
			setFamilyMembers([{ patientId: patientId || "", fullName: `${patientName} (Глава)`, roleRu: "Глава семьи", individualPointsBalance: pointsBalance, lifetimeSpentKop, isBonusSpendingAllowed: true }]);
			setIsCreateFamilyOpen(false); showToast(`Семейный счёт «${gName}» активирован`, "success");
		} catch (err) {
			if (err instanceof HttpResponseError) {
				showToast(err.message || "Не удалось создать семейную группу", "warning");
				return;
			}
			clientLogger.error("[LoyaltyStudioModal] Family creation failed", err, { module: "useLoyaltyStudioState" });
			showToast("Ошибка сети при создании семейной группы", "error");
		}
	};

	const handleLinkRelative = async () => {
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
	};

	const handleVerifyCertificate = () => actionVerifyCertificate({ certSerial, currentInvoiceAmountKop, setCertFeedback, setVerifiedCertificate });

	const handleRedeemCertificate = () => actionRedeemCertificate({
		verifiedCertificate, currentInvoiceAmountKop, patientId, patientName,
		medicalCardNumber, pointsBalance, setCertFeedback, setVerifiedCertificate, setCertSerial, setLedger, onRedeemSuccess,
	});

	const handleIssueCertificate = (nominalKop: number, title: string) => actionIssueCertificate({
		nominalKop, title, patientId, patientName, medicalCardNumber, pointsBalance, setCertSerial, setCertFeedback, setLedger,
	});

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

	const handleSendReferralInvite = async () => {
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
	};

	const handleDownloadCsv = () => {
		const blob = new Blob([exportLoyaltyLedgerToCsv(ledger)], { type: "text/csv;charset=utf-8;" }), url = URL.createObjectURL(blob), link = document.createElement("a");
		link.href = url; link.setAttribute("download", `loyalty-ledger-${patientId}.csv`);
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
