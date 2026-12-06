/**
 * apps/web/src/components/patients/family/familyWalletModal/useFamilyWalletData.ts
 * Query and state synchronization hook for family wallet details, relationships and history.
 * Mandate 8b: strictly modular and resilient.
 */
import { generateUuidV7 } from "@dental/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders, getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { logger } from "../../../../utils/logger";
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
				canSpendFamilyWallet: item.canSpendFamilyWallet !== false,
			});
		}
	}
	return result;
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

async function readErrorJsonMessage(res: Response, warnContext: string): Promise<string | undefined> {
	try {
		const raw: unknown = await res.json();
		return isPlainRecord(raw) && typeof raw.message === "string" ? raw.message : undefined;
	} catch (parseErr) {
		logger.warn(warnContext, parseErr);
		return undefined;
	}
}

export function useFamilyWalletData(props: FamilyWalletModalProps) {
	const { isOpen, patientId, familyData: initialFamilyData } = props;
	const [loading, setLoading] = useState(false);
	const [savingPermissions, setSavingPermissions] = useState(false);
	const [familyData, setFamilyData] = useState<FamilyGroupDetails | null>(
		initialFamilyData ?? null,
	);
	const [spendingPermissions, setSpendingPermissions] = useState<
		Record<string, boolean>
	>({});
	const [relationships, setRelationships] = useState<RelationshipRecord[]>([]);
	const [transactions, setTransactions] = useState<FamilyTransactionItem[]>([]);

	const loadFamilyHistory = useCallback(async (familyGroupId: string) => {
		try {
			const res = await fetch(`/api/finance/family/${familyGroupId}/history`, {
				headers: getDenteAuthHeaders(),
			});
			if (res.ok) {
				const raw: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(raw);
				if (Array.isArray(unwrapped)) setTransactions(parseFamilyTransactions(raw));
			} else {
				logger.warn(`Failed to fetch family wallet history: status ${res.status}`);
			}
		} catch (err) {
			logger.warn("Failed to load family wallet history", err);
		}
	}, []);

	const loadFamilyDetails = useCallback(async () => {
		if (!patientId) return;
		setLoading(true);
		try {
			const [famRes, relsRes] = await Promise.all([
				fetch(`/api/finance/family/patient/${patientId}`, {
					headers: getDenteAuthHeaders(),
				}),
				fetch(`/api/patients/${patientId}/relationships`, {
					headers: getDenteAuthHeaders(),
				}).then(
					(res) => res,
					(err) => {
						logger.warn("Failed to fetch patient relationships for family wallet", err);
						return null;
					},
				),
			]);

			let activeRels: RelationshipRecord[] = [];
			if (relsRes && relsRes.ok) {
				const relData: unknown = await relsRes.json();
				if (isPlainRecord(relData) && Array.isArray(relData.relationships)) {
					activeRels = parseRelationships(relData);
					setRelationships(activeRels);
				}
			}

			if (famRes.ok) {
				const rawFam: unknown = await famRes.json();
				const data = parseFamilyGroupDetails(rawFam);
				if (!data) {
					setFamilyData(null);
					setSpendingPermissions({});
					return;
				}
				setFamilyData(data);
				if (data.id) loadFamilyHistory(data.id);
				setSpendingPermissions((prev) => {
					const next = { ...prev };
					for (const m of data.members || []) {
						if (next[m.id] === undefined) {
							const rel = activeRels.find(
								(r) =>
									(r.patientId === m.id || r.relatedPatientId === m.id) &&
									(r.patientId === patientId || r.relatedPatientId === patientId),
							);
							next[m.id] = rel ? rel.canSpendFamilyWallet : m.canSpendFromPool !== false;
						}
					}
					return next;
				});
			} else if (famRes.status === 404) {
				setFamilyData(null);
			}
		} catch (err) {
			logger.error("Failed to load family wallet details", err);
		} finally {
			setLoading(false);
		}
	}, [patientId, loadFamilyHistory]);

	useEffect(() => {
		if (isOpen) {
			if (initialFamilyData) {
				setFamilyData(initialFamilyData);
				if (initialFamilyData.id) loadFamilyHistory(initialFamilyData.id);
			} else {
				loadFamilyDetails();
			}
		}
	}, [isOpen, initialFamilyData, loadFamilyDetails, loadFamilyHistory]);

	const familyBalanceNumeric = useMemo(() => {
		if (!familyData?.balance) return 0;
		const num = Number(familyData.balance);
		return Number.isFinite(num) ? num : 0;
	}, [familyData]);

	const membersList = useMemo(() => familyData?.members ?? [], [familyData]);

	const handleTogglePermission = useCallback((memberId: string) => {
		setSpendingPermissions((prev) => ({
			...prev,
			[memberId]: !prev[memberId],
		}));
	}, []);

	const handleSavePermissions = useCallback(async () => {
		if (!patientId || membersList.length === 0) return;
		setSavingPermissions(true);
		try {
			// Канонический вызов PATCH /api/finance/family/permissions
			const permissionsPayload = membersList.map((m) => ({
				memberId: m.id,
				canSpendFamilyWallet: spendingPermissions[m.id] ?? true,
			}));

			const batchRes = await fetch("/api/finance/family/permissions", {
				method: "PATCH",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					familyGroupId: familyData?.id,
					patientId,
					permissions: permissionsPayload,
				}),
			});

			if (!batchRes.ok) {
				// Fallback к поштучному сохранению связей при необходимости
				const promises = membersList.map(async (member) => {
					const canSpend = spendingPermissions[member.id] ?? true;
					const matchingRel = relationships.find(
						(r) =>
							(r.patientId === member.id || r.relatedPatientId === member.id) &&
							(r.patientId === patientId || r.relatedPatientId === patientId),
					);

					if (matchingRel) {
						const res = await fetch(
							`/api/patients/${patientId}/relationships/${matchingRel.id}`,
							{
								method: "PATCH",
								headers: denteClinicalMutationHeaders({
									"Content-Type": "application/json",
									"Idempotency-Key": generateUuidV7(),
								}),
								body: JSON.stringify({
									canSpendFamilyWallet: canSpend,
								}),
							},
						);
						if (!res.ok) {
							throw new Error(`Ошибка сохранения прав для ${member.fullName}`);
						}
					} else if (member.id !== patientId) {
						const res = await fetch(`/api/patients/${patientId}/relationships`, {
							method: "POST",
							headers: denteClinicalMutationHeaders({
								"Content-Type": "application/json",
								"Idempotency-Key": generateUuidV7(),
							}),
							body: JSON.stringify({
								relatedPatientId: member.id,
								relationshipType: "other",
								canSpendFamilyWallet: canSpend,
							}),
						});
						if (!res.ok && res.status !== 409) {
							throw new Error(`Ошибка связывания для ${member.fullName}`);
						}
					}
				});

				await Promise.all(promises);
			}

			showToast("Права распоряжения семейным авансом сохранены", "success");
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
				const res = await fetch("/api/finance/family", {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						name: trimmed,
						headPatientId: patientId,
					}),
				});

				if (!res.ok) {
					const serverMsg = await readErrorJsonMessage(
						res,
						"Failed to parse create family group error JSON",
					);
					throw new Error(
						serverMsg || `Ошибка создания семьи (${res.status})`,
					);
				}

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
		async (memberPatientId: string, canSpend = true) => {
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
				const res = await fetch(`/api/finance/family/${familyData.id}/members`, {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						patientId: memberPatientId,
						canSpendFamilyWallet: canSpend,
					}),
				});

				if (!res.ok) {
					const serverMsg = await readErrorJsonMessage(
						res,
						"Failed to parse add family member error JSON",
					);
					throw new Error(
						serverMsg ||
							`Ошибка добавления члена семьи (${res.status})`,
					);
				}

				showToast("Член семьи успешно добавлен", "success");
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
				const res = await fetch(
					`/api/finance/family/${familyData.id}/members/${memberPatientId}`,
					{
						method: "DELETE",
						headers: denteClinicalMutationHeaders({
							"Idempotency-Key": generateUuidV7(),
						}),
					},
				);

				if (!res.ok) {
					const serverMsg = await readErrorJsonMessage(
						res,
						"Failed to parse remove family member error JSON",
					);
					throw new Error(
						serverMsg ||
							`Ошибка исключения из семьи (${res.status})`,
					);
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
		[familyData?.id, patientId, loadFamilyDetails, props],
	);

	return {
		loading,
		savingPermissions,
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
		handleAddMember,
		handleRemoveMember,
	};
}
