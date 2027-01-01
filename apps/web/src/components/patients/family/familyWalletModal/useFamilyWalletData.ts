/**
 * apps/web/src/components/patients/family/familyWalletModal/useFamilyWalletData.ts
 * Query and state synchronization hook for family wallet details, relationships and history.
 * Mandate 8b: strictly modular and resilient.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import {
	addFamilyMemberApi,
	createFamilyGroupApi,
	createPatientRelationshipApi,
	deleteFamilyGroup,
	deletePatientRelationshipApi,
	fetchFamilyGroupsApi,
	fetchFamilyWalletHistoryRawApi,
	fetchPatientFamilyGroupRawApi,
	fetchPatientRelationshipsRawApi,
	removeFamilyMemberApi,
	updateFamilyGroup,
	updateFamilyPermissionsBatchApi,
	updatePatientRelationshipApi,
	type FamilyGroupListItem,
} from "../../../../services/patientsApi";
import { logger } from "../../../../utils/logger";
import { parseStrictRublesInput } from "../../../../utils/strictNumberParsing";
import { showToast } from "../../../GlobalToast";
import type {
	FamilyGroupDetails,
	FamilyTransactionItem,
	FamilyWalletModalProps,
} from "./types";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";

interface RelationshipRecord {
	id: string;
	patientId: string;
	relatedPatientId: string;
	canSpendFamilyWallet: boolean;
}

function parseOperationType(value: unknown): FamilyTransactionItem["operationType"] | null {
	return value === "topup" || value === "spend" || value === "transfer" || value === "refund"
		? value
		: null;
}

function parseTransactionMethod(value: unknown): FamilyTransactionItem["method"] | undefined {
	return value === "cash" || value === "card" || value === "sbp" || value === "online" || value === "pool"
		? value
		: undefined;
}

function parseFamilyTransactions(raw: unknown): FamilyTransactionItem[] {
	const data = unwrapApiEnvelope(raw);
	if (!Array.isArray(data)) return [];
	const items: FamilyTransactionItem[] = [];
	for (const entry of data) {
		if (!isPlainRecord(entry)) continue;
		const operationType = parseOperationType(entry.operationType);
		if (
			typeof entry.id !== "string" ||
			typeof entry.date !== "string" ||
			!operationType ||
			typeof entry.amountRub !== "number"
		) {
			continue;
		}
		const method = parseTransactionMethod(entry.method);
		items.push({
			id: entry.id,
			date: entry.date,
			operationType,
			amountRub: entry.amountRub,
			...(typeof entry.payerPatientId === "string" ? { payerPatientId: entry.payerPatientId } : {}),
			...(typeof entry.payerName === "string" ? { payerName: entry.payerName } : {}),
			...(typeof entry.targetPatientId === "string" ? { targetPatientId: entry.targetPatientId } : {}),
			...(typeof entry.targetName === "string" ? { targetName: entry.targetName } : {}),
			...(method !== undefined ? { method } : {}),
			...(typeof entry.note === "string" ? { note: entry.note } : {}),
		});
	}
	return items;
}

function parseRelationships(raw: unknown): RelationshipRecord[] {
	if (!isPlainRecord(raw) || !Array.isArray(raw.relationships)) return [];
	const result: RelationshipRecord[] = [];
	for (const item of raw.relationships) {
		if (!isPlainRecord(item)) continue;
		if (
			typeof item.id === "string" &&
			typeof item.patientId === "string" &&
			typeof item.relatedPatientId === "string"
		) {
			result.push({
				id: item.id,
				patientId: item.patientId,
				relatedPatientId: item.relatedPatientId,
				canSpendFamilyWallet: item.canSpendFamilyWallet === true,
			});
		}
	}
	return result;
}

function buildInitialSpendingPermissions(
	details: FamilyGroupDetails | null | undefined,
): Record<string, boolean> {
	const next: Record<string, boolean> = {};
	for (const member of details?.members ?? []) {
		next[member.id] = member.canSpendFromPool === true;
	}
	return next;
}

function parseFamilyMember(entry: unknown): FamilyGroupDetails["members"] extends readonly (infer M)[] | undefined ? M | null : never {
	if (!isPlainRecord(entry) || typeof entry.id !== "string" || typeof entry.fullName !== "string") {
		return null;
	}
	return {
		id: entry.id,
		fullName: entry.fullName,
		...(typeof entry.phone === "string" || entry.phone === null ? { phone: entry.phone } : {}),
		...(typeof entry.roleRu === "string" ? { roleRu: entry.roleRu } : {}),
		...(typeof entry.personalBalanceRub === "number" ? { personalBalanceRub: entry.personalBalanceRub } : {}),
		...(typeof entry.canSpendFromPool === "boolean" ? { canSpendFromPool: entry.canSpendFromPool } : {}),
	};
}

function parseFamilyGroupDetails(raw: unknown): FamilyGroupDetails | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped) || typeof unwrapped.id !== "string" || typeof unwrapped.name !== "string") {
		return null;
	}
	const balance =
		typeof unwrapped.balance === "number" || typeof unwrapped.balance === "string"
			? unwrapped.balance
			: 0;
	const members = Array.isArray(unwrapped.members)
		? unwrapped.members
				.map(parseFamilyMember)
				.filter((m): m is NonNullable<typeof m> => m !== null)
		: undefined;
	return {
		id: unwrapped.id,
		name: unwrapped.name,
		balance,
		...(typeof unwrapped.headPatientId === "string" || unwrapped.headPatientId === null
			? { headPatientId: unwrapped.headPatientId }
			: {}),
		...(members !== undefined ? { members } : {}),
	};
}

export function useFamilyWalletData(props: FamilyWalletModalProps) {
	const { isOpen, patientId, familyData: initialFamilyData } = props;
	const [loading, setLoading] = useState(false);
	const [savingPermissions, setSavingPermissions] = useState(false);
	const [permissionsLoadFailed, setPermissionsLoadFailed] = useState(false);
	const [detailsLoadError, setDetailsLoadError] = useState<string | null>(null);
	const [historyLoadError, setHistoryLoadError] = useState<string | null>(null);
	const [familyData, setFamilyData] = useState<FamilyGroupDetails | null>(
		initialFamilyData ?? null,
	);
	const [spendingPermissions, setSpendingPermissions] = useState<
		Record<string, boolean>
	>(() => buildInitialSpendingPermissions(initialFamilyData));
	const [relationships, setRelationships] = useState<RelationshipRecord[]>([]);
	const [transactions, setTransactions] = useState<FamilyTransactionItem[]>([]);
	const loadSeqRef = useRef(0);
	const historySeqRef = useRef(0);
	const searchGroupsSeqRef = useRef(0);
	const dirtyPermissionsRef = useRef<Set<string>>(new Set());
	const prevPatientIdRef = useRef<string>(patientId);
	const latestPermissionsRef = useRef<Record<string, boolean>>(spendingPermissions);
	latestPermissionsRef.current = spendingPermissions;

	const loadFamilyHistory = useCallback(async (familyGroupId: string) => {
		const reqSeq = ++historySeqRef.current;
		setHistoryLoadError(null);
		try {
			const raw = await fetchFamilyWalletHistoryRawApi(familyGroupId);
			if (reqSeq !== historySeqRef.current) return;
			const unwrapped = unwrapApiEnvelope(raw);
			if (!Array.isArray(unwrapped)) {
				setHistoryLoadError("Не удалось прочитать историю операций. Нажмите «Повторить».");
				return;
			}
			setTransactions(parseFamilyTransactions(raw));
		} catch (err) {
			if (reqSeq !== historySeqRef.current) return;
			logger.warn("Failed to load family wallet history", err);
			setHistoryLoadError("Не удалось загрузить историю операций — проверьте связь и нажмите «Повторить».");
		}
	}, []);

	const loadFamilyDetails = useCallback(async () => {
		if (!patientId) return;
		const reqSeq = ++loadSeqRef.current;
		setLoading(true);
		setDetailsLoadError(null);
		try {
			const [famOutcome, relData] = await Promise.all([
				fetchPatientFamilyGroupRawApi(patientId),
				fetchPatientRelationshipsRawApi(patientId).then(
					(data) => data,
					(err) => {
						logger.warn("Failed to fetch patient relationships for family wallet", err);
						return null;
					},
				),
			]);
			if (reqSeq !== loadSeqRef.current) return;

			let activeRels: RelationshipRecord[] = [];
			const relLoadOk = isPlainRecord(relData) && Array.isArray(relData.relationships);
			setPermissionsLoadFailed(!relLoadOk);
			if (relLoadOk) {
				activeRels = parseRelationships(relData);
				setRelationships(activeRels);
			} else {
				showToast("Не удалось загрузить права распоряжения семейным авансом — проверьте связь и обновите.", "warning", 4500);
			}

			if (!famOutcome.notFound) {
				const data = parseFamilyGroupDetails(famOutcome.payload);
				if (!data) {
					setDetailsLoadError("Не удалось прочитать данные семейного счёта. Нажмите «Повторить».");
					if (!initialFamilyData) {
						setFamilyData(null);
						setSpendingPermissions({});
					}
					return;
				}
				setFamilyData(data);
				if (data.id) void loadFamilyHistory(data.id);
				setSpendingPermissions((prev) => {
					const next: Record<string, boolean> = { ...prev };
					for (const m of data.members || []) {
						if (dirtyPermissionsRef.current.has(m.id)) {
							continue;
						}
						if (relLoadOk) {
							const rel = activeRels.find(
								(r) =>
									(r.patientId === m.id || r.relatedPatientId === m.id) &&
									(r.patientId === patientId || r.relatedPatientId === patientId),
							);
							next[m.id] = rel ? rel.canSpendFamilyWallet === true : m.canSpendFromPool === true;
						} else {
							next[m.id] = false;
						}
					}
					return next;
				});
			} else {
				setFamilyData(null);
				setSpendingPermissions({});
			}
		} catch (err) {
			logger.error("Failed to load family wallet details", err);
			if (reqSeq === loadSeqRef.current) {
				setPermissionsLoadFailed(true);
				setDetailsLoadError("Не удалось загрузить данные семейного счёта — проверьте связь и нажмите «Повторить».");
			}
		} finally {
			if (reqSeq === loadSeqRef.current) {
				setLoading(false);
			}
		}
	}, [patientId, loadFamilyHistory, initialFamilyData]);

	useEffect(() => {
		const patientChanged = prevPatientIdRef.current !== patientId;
		if (patientChanged) {
			prevPatientIdRef.current = patientId;
			loadSeqRef.current += 1;
			historySeqRef.current += 1;
			searchGroupsSeqRef.current += 1;
			dirtyPermissionsRef.current.clear();
			setDetailsLoadError(null);
			setHistoryLoadError(null);
			setPermissionsLoadFailed(false);
			setTransactions([]);
			setRelationships([]);
			setSpendingPermissions(buildInitialSpendingPermissions(initialFamilyData));
		}
		if (isOpen) {
			if (initialFamilyData) {
				setFamilyData(initialFamilyData);
				setSpendingPermissions((prev) => {
					const hydrated = buildInitialSpendingPermissions(initialFamilyData);
					if (!patientChanged) {
						for (const id of dirtyPermissionsRef.current) {
							if (id in prev) hydrated[id] = prev[id] === true;
						}
					}
					return hydrated;
				});
				if (initialFamilyData.id) void loadFamilyHistory(initialFamilyData.id);
			} else if (patientChanged) {
				setFamilyData(null);
			}
			// Always fetch live relationships/details so revoked spending rights cannot stay stale or default to true.
			void loadFamilyDetails();
		} else {
			loadSeqRef.current += 1;
			historySeqRef.current += 1;
			searchGroupsSeqRef.current += 1;
			dirtyPermissionsRef.current.clear();
			setDetailsLoadError(null);
			setHistoryLoadError(null);
			setPermissionsLoadFailed(false);
			setFamilyData(initialFamilyData ?? null);
			setTransactions([]);
			setSpendingPermissions(buildInitialSpendingPermissions(initialFamilyData));
		}
	}, [isOpen, patientId, initialFamilyData, loadFamilyDetails, loadFamilyHistory]);

	const familyBalanceNumeric = useMemo(() => {
		if (familyData?.balance === undefined || familyData?.balance === null || familyData?.balance === "") {
			return 0;
		}
		const parsed = parseStrictRublesInput(familyData.balance);
		if (parsed === null) {
			logger.warn("[useFamilyWalletData] Некорректный баланс семейной группы", {
				rawBalance: familyData.balance,
			});
			return 0;
		}
		return parsed;
	}, [familyData]);

	const membersList = useMemo(() => familyData?.members ?? [], [familyData]);

	const handleTogglePermission = useCallback((memberId: string) => {
		dirtyPermissionsRef.current.add(memberId);
		setSpendingPermissions((prev) => ({
			...prev,
			[memberId]: prev[memberId] !== true,
		}));
	}, []);

	const handleSavePermissions = useCallback(async () => {
		if (!patientId || membersList.length === 0) return;
		setSavingPermissions(true);
		try {
			// Канонический вызов PATCH /api/finance/family/permissions
			const permissionsPayload = membersList.map((m) => ({
				memberId: m.id,
				canSpendFamilyWallet: spendingPermissions[m.id] === true,
			}));

			const batchOk = await updateFamilyPermissionsBatchApi({
				familyGroupId: familyData?.id,
				patientId,
				permissions: permissionsPayload,
			});

			if (!batchOk) {
				// Fallback к поштучному сохранению связей при необходимости
				const promises = membersList.map(async (member) => {
					const canSpend = spendingPermissions[member.id] === true;
					const matchingRel = relationships.find(
						(r) =>
							(r.patientId === member.id || r.relatedPatientId === member.id) &&
							(r.patientId === patientId || r.relatedPatientId === patientId),
					);

					if (matchingRel) {
						try {
							await updatePatientRelationshipApi(patientId, matchingRel.id, {
								canSpendFamilyWallet: canSpend,
							});
						} catch {
							throw new Error(`Ошибка сохранения прав для ${member.fullName}`);
						}
					} else if (member.id !== patientId) {
						try {
							await createPatientRelationshipApi(patientId, {
								relatedPatientId: member.id,
								relationshipType: "other",
								canSpendFamilyWallet: canSpend,
							});
						} catch {
							throw new Error(`Ошибка связывания для ${member.fullName}`);
						}
					}
				});

				await Promise.all(promises);
			}

			showToast("Права распоряжения семейным авансом сохранены", "success");
			for (const entry of permissionsPayload) {
				if ((latestPermissionsRef.current[entry.memberId] === true) === entry.canSpendFamilyWallet) {
					dirtyPermissionsRef.current.delete(entry.memberId);
				}
			}
			await loadFamilyDetails();
			props.onFamilyDataChanged?.();
		} catch (err: unknown) {
			logger.error("Failed to save family wallet permissions", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить права. Нажмите для повтора",
				"error",
			);
		} finally {
			setSavingPermissions(false);
		}
	}, [
		patientId,
		membersList,
		spendingPermissions,
		relationships,
		familyData?.id,
		loadFamilyDetails,
		props,
	]);

	const handleCreateFamilyGroup = useCallback(
		async (name: string) => {
			if (!patientId) return;
			const trimmed = name.trim();
			if (!trimmed) {
				showToast("Введите название семейной группы", "warning");
				return;
			}
			setLoading(true);
			try {
				await createFamilyGroupApi({
					name: trimmed,
					headPatientId: patientId,
				});

				showToast(`Семейная группа «${trimmed}» создана`, "success");
				await loadFamilyDetails();
				props.onFamilyDataChanged?.();
				if (typeof window !== "undefined") {
					emitClinicEvent("family:data-changed", { patientId });
				}
			} catch (err: unknown) {
				logger.error("Failed to create family group", err);
				showToast(
					err instanceof Error
						? err.message
						: "Не удалось создать семейную группу",
					"error",
				);
			} finally {
				setLoading(false);
			}
		},
		[patientId, loadFamilyDetails, props],
	);

	const handleAddMember = useCallback(
		async (memberPatientId: string, canSpend = false) => {
			if (!familyData?.id) {
				showToast("Сначала создайте семейную группу", "warning");
				return;
			}
			if (!memberPatientId) {
				showToast("Выберите пациента для добавления", "warning");
				return;
			}
			setLoading(true);
			try {
				await addFamilyMemberApi(familyData.id, {
					patientId: memberPatientId,
					canSpendFamilyWallet: canSpend,
				});

				showToast("Член семьи добавлен", "success");
				await loadFamilyDetails();
				props.onFamilyDataChanged?.();
				if (typeof window !== "undefined") {
					emitClinicEvent("family:data-changed", { patientId, familyGroupId: familyData.id });
				}
			} catch (err: unknown) {
				logger.error("Failed to add family member", err);
				showToast(
					err instanceof Error
						? err.message
						: "Не удалось добавить родственника",
					"error",
				);
			} finally {
				setLoading(false);
			}
		},
		[familyData?.id, patientId, loadFamilyDetails, props],
	);

	const handleRemoveMember = useCallback(
		async (memberPatientId: string) => {
			if (!familyData?.id || !memberPatientId) return;
			setLoading(true);
			try {
				await removeFamilyMemberApi(familyData.id, memberPatientId);
				const anchorPatientId =
					familyData.headPatientId && familyData.headPatientId !== memberPatientId
						? familyData.headPatientId
						: patientId;
				const matchingRel = relationships.find(
					(r) =>
						(r.patientId === memberPatientId || r.relatedPatientId === memberPatientId) &&
						(r.patientId === anchorPatientId || r.relatedPatientId === anchorPatientId),
				);
				if (matchingRel) {
					try {
						await deletePatientRelationshipApi(anchorPatientId, matchingRel.id);
					} catch (relErr) {
						logger.warn("Failed to remove linked patient relationship after family removal", relErr);
						showToast("Пациент исключён из группы, но связь не удалена — обновите страницу.", "warning", 5000);
					}
				}

				showToast("Пациент исключен из семейной группы", "success");
				await loadFamilyDetails();
				props.onFamilyDataChanged?.();
				if (typeof window !== "undefined") {
					emitClinicEvent("family:data-changed", { patientId, familyGroupId: familyData.id });
				}
			} catch (err: unknown) {
				logger.error("Failed to remove family member", err);
				showToast(
					err instanceof Error
						? err.message
						: "Не удалось исключить родственника",
					"error",
				);
			} finally {
				setLoading(false);
			}
		},
		[familyData?.id, familyData?.headPatientId, patientId, relationships, loadFamilyDetails, props],
	);

	const handleUpdateFamilyGroup = useCallback(
		async (name: string) => {
			if (!familyData?.id) return;
			const trimmed = name.trim();
			if (!trimmed) {
				showToast("Введите название семейной группы", "warning");
				return;
			}
			setLoading(true);
			try {
				await updateFamilyGroup(familyData.id, { name: trimmed });
				showToast(`Название группы обновлено: «${trimmed}»`, "success");
				await loadFamilyDetails();
				props.onFamilyDataChanged?.();
				if (typeof window !== "undefined") {
					emitClinicEvent("family:data-changed", { patientId, familyGroupId: familyData.id });
				}
			} catch (err: unknown) {
				logger.error("Failed to update family group", err);
				showToast(
					err instanceof Error ? err.message : "Не удалось обновить семейную группу",
					"error",
				);
			} finally {
				setLoading(false);
			}
		},
		[familyData?.id, patientId, loadFamilyDetails, props],
	);

	const handleDeleteFamilyGroup = useCallback(async () => {
		if (!familyData?.id) return;
		const targetGroupId = familyData.id;
		setLoading(true);
		try {
			await deleteFamilyGroup(targetGroupId);
			setFamilyData(null);
			setTransactions([]);
			setSpendingPermissions({});
			showToast("Семейная группа удалена", "success");
			props.onFamilyDataChanged?.();
			if (typeof window !== "undefined") {
				emitClinicEvent("family:data-changed", { patientId, familyGroupId: targetGroupId });
			}
		} catch (err: unknown) {
			logger.error("Failed to delete family group", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось удалить семейную группу",
				"error",
			);
		} finally {
			setLoading(false);
		}
	}, [familyData?.id, patientId, props]);

	const handleSearchFamilyGroups = useCallback(
		async (search?: string): Promise<FamilyGroupListItem[]> => {
			const reqSeq = ++searchGroupsSeqRef.current;
			try {
				const groups = await fetchFamilyGroupsApi(search);
				return reqSeq === searchGroupsSeqRef.current ? groups : [];
			} catch (err: unknown) {
				if (reqSeq !== searchGroupsSeqRef.current) return [];
				logger.warn("Failed to search family groups", err);
				showToast(
					err instanceof Error ? err.message : "Не удалось загрузить семейные группы",
					"error",
				);
				return [];
			}
		},
		[],
	);

	const handleJoinExistingFamilyGroup = useCallback(
		async (targetFamilyGroupId: string, canSpend = false) => {
			if (!patientId || !targetFamilyGroupId) return;
			setLoading(true);
			try {
				await addFamilyMemberApi(targetFamilyGroupId, {
					patientId,
					canSpendFamilyWallet: canSpend === true,
				});
				showToast("Пациент добавлен в семейную группу", "success");
				await loadFamilyDetails();
				props.onFamilyDataChanged?.();
				if (typeof window !== "undefined") {
					emitClinicEvent("family:data-changed", { patientId, familyGroupId: targetFamilyGroupId });
				}
			} catch (err: unknown) {
				logger.error("Failed to join existing family group", err);
				showToast(
					err instanceof Error ? err.message : "Не удалось присоединить к семейной группе",
					"error",
				);
			} finally {
				setLoading(false);
			}
		},
		[patientId, loadFamilyDetails, props],
	);

	return {
		loading,
		savingPermissions,
		permissionsLoadFailed,
		detailsLoadError,
		historyLoadError,
		familyData,
		setFamilyData,
		spendingPermissions,
		setSpendingPermissions,
		relationships,
		transactions,
		familyBalanceNumeric,
		membersList,
		loadFamilyDetails,
		loadFamilyHistory,
		handleTogglePermission,
		handleSavePermissions,
		handleCreateFamilyGroup,
		handleUpdateFamilyGroup,
		handleDeleteFamilyGroup,
		handleSearchFamilyGroups,
		handleJoinExistingFamilyGroup,
		handleAddMember,
		handleRemoveMember,
	};
}
