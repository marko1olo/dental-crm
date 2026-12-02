import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { logger } from "../../../utils/logger";
import type { FamilyGroupData } from "./familyWidgetTypes";
import { onClinicEvent } from "../../../lib/clinicEventBus";

function parseFamilyGroupData(raw: unknown): FamilyGroupData | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped) || typeof unwrapped.id !== "string" || typeof unwrapped.name !== "string") {
		return null;
	}
	const rawMembers = Array.isArray(unwrapped.members) ? unwrapped.members : [];
	const members: FamilyGroupData["members"] = [];
	for (const entry of rawMembers) {
		if (!isPlainRecord(entry)) continue;
		members.push({
			...(typeof entry.id === "string" ? { id: entry.id } : {}),
			...(typeof entry.patientId === "string" ? { patientId: entry.patientId } : {}),
			...(typeof entry.fullName === "string" ? { fullName: entry.fullName } : {}),
			...(typeof entry.patientName === "string" ? { patientName: entry.patientName } : {}),
			...(entry.phone === null || typeof entry.phone === "string" ? { phone: entry.phone } : {}),
			...(typeof entry.role === "string" ? { role: entry.role } : {}),
			...(typeof entry.individualBalanceRub === "number"
				? { individualBalanceRub: entry.individualBalanceRub }
				: {}),
		});
	}
	return {
		id: unwrapped.id,
		name: unwrapped.name,
		...(typeof unwrapped.balance === "number" || typeof unwrapped.balance === "string"
			? { balance: unwrapped.balance }
			: {}),
		...(typeof unwrapped.sharedBalanceRub === "number"
			? { sharedBalanceRub: unwrapped.sharedBalanceRub }
			: {}),
		...(unwrapped.headPatientId === null || typeof unwrapped.headPatientId === "string"
			? { headPatientId: unwrapped.headPatientId }
			: {}),
		members,
	};
}

export function useFamilyGroupData(patientId?: string | null) {
	const [familyData, setFamilyData] = useState<FamilyGroupData | null>(null);
	const [isLoadingFamily, setIsLoadingFamily] = useState(false);
	const abortControllerRef = useRef<AbortController | null>(null);

	const loadFamily = useCallback(() => {
		abortControllerRef.current?.abort();
		if (!patientId) {
			setFamilyData(null);
			setIsLoadingFamily(false);
			return;
		}
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setIsLoadingFamily(true);
		fetch(`/api/finance/family/patient/${encodeURIComponent(patientId)}`, {
			headers: denteClinicalReadHeaders(),
			signal: controller.signal,
		})
			.then(async (res) => {
				if (controller.signal.aborted) return;
				if (res.ok) {
					const raw: unknown = await res.json();
					setFamilyData(parseFamilyGroupData(raw));
				} else {
					setFamilyData(null);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
				logger.warn("Не удалось загрузить данные семейного счёта:", err);
				setFamilyData(null);
			})
			.finally(() => {
				if (!controller.signal.aborted) {
					setIsLoadingFamily(false);
				}
			});
	}, [patientId]);

	useEffect(() => {
		loadFamily();

		const handleFamilyChanged = () => {
			loadFamily();
		};

		const unsubClinicEv_0 = onClinicEvent("family:data-changed", () => { handleFamilyChanged(); });
		const unsubClinicEv_1 = onClinicEvent("patient:balance-changed", () => { handleFamilyChanged(); });

		return () => {
			abortControllerRef.current?.abort();
			unsubClinicEv_0();
			unsubClinicEv_1();
		};
	}, [loadFamily]);

	return { familyData, isLoadingFamily, loadFamily };
}
