import { z } from "zod";
import { clinicPublicLookupResponseSchema, type StaffRole } from "@dental/shared";
import { useRef, useState } from "react";
import {
	operatorWorkflowFailureMessage,
	responseErrorMessage,
	staffWorkingHoursFromSimpleDraft,
} from "../../AppHelpers";
import { showToast } from "../../components/GlobalToast";
import { parseJsonResponse } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicMutation,
} from "../../lib/query/index";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";

function extractErrorStatus(err: unknown): number | null {
	if (typeof err === "object" && err !== null && "status" in err && typeof err.status === "number") {
		return err.status;
	}
	return null;
}
import { useVisitStore } from "../../store/visitStore";
import { fetchWithHandling } from "../../utils/networkUtils";
import { useShallow } from "zustand/react/shallow";

export type UseStaffSettingsLogicOptions = {
	auth: {
		settingsAccessHeaders: (
			headers?: Record<string, string>,
		) => Record<string, string>;
	};
	setError: (error: string | null) => void;
	loadDashboard: () => Promise<void>;
	saveClinicProfileIfDirty: () => Promise<boolean>;
};

export function useStaffSettingsLogic({
	auth,
	setError,
	saveClinicProfileIfDirty,
}: UseStaffSettingsLogicOptions) {
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	useClinicMutation<Record<string, unknown>, Record<string, unknown>>({
		endpoint: "/api/settings/staff",
		method: "POST",
		responseSchema: z.record(z.string(), z.unknown()),
		invalidates: () => [
			clinicQueryKeys.staffSettings.all(activeOrgId),
			clinicQueryKeys.schedule.all(activeOrgId),
			clinicQueryKeys.bootstrap(activeOrgId),
		],
		offlinePolicy: "online_only_with_retry_toast",
	});
	const staffCreateInFlightRef = useRef(false);
	const chairCreateInFlightRef = useRef(false);
	const [isStaffCreating, setIsStaffCreating] = useState(false);
	const [isChairCreating, setIsChairCreating] = useState(false);

	const {
		dashboard,
		newStaffName,
		setNewStaffName,
		setNewStaffRole,
		newStaffSpecialty,
		setNewStaffSpecialty,
		newChairName,
		setNewChairName,
		newChairHasXraySensor,
		setNewChairHasXraySensor,
		newChairHasMicroscope,
		setNewChairHasMicroscope,
		newChairHasSurgeryKit,
		setNewChairHasSurgeryKit,
		clinicProfileDraft,
	} = useAppStore(useShallow((s) => ({ dashboard: s.dashboard, newStaffName: s.newStaffName, setNewStaffName: s.setNewStaffName, setNewStaffRole: s.setNewStaffRole, newStaffSpecialty: s.newStaffSpecialty, setNewStaffSpecialty: s.setNewStaffSpecialty, newChairName: s.newChairName, setNewChairName: s.setNewChairName, newChairHasXraySensor: s.newChairHasXraySensor, setNewChairHasXraySensor: s.setNewChairHasXraySensor, newChairHasMicroscope: s.newChairHasMicroscope, setNewChairHasMicroscope: s.setNewChairHasMicroscope, newChairHasSurgeryKit: s.newChairHasSurgeryKit, setNewChairHasSurgeryKit: s.setNewChairHasSurgeryKit, clinicProfileDraft: s.clinicProfileDraft })));

	const selectedSpecialty = useVisitStore((s) => s.selectedSpecialty);

	async function createStaffMember(data: Record<string, unknown>) {
		try {
			const response = await fetchWithHandling("/api/settings/staff", {
				method: "POST",
				headers: auth.settingsAccessHeaders({
					"Content-Type": "application/json",
				}),
				body: JSON.stringify(data),
			});
			if (!response.ok) {
				setError(
					await responseErrorMessage(
						response,
						"Не удалось добавить сотрудника",
					),
				);
				return;
			}
			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (_error) {
			showToast(
				actionFailureToast(
					"Сетевая ошибка при добавлении сотрудника",
					extractErrorStatus(_error),
				),
				"error",
			);
			setError("Сетевая ошибка при добавлении сотрудника");
		}
	}

	async function updateStaffMember(staffId: string, updates: Record<string, unknown>) {
		try {
			const response = await fetchWithHandling(
				`/api/settings/staff/${staffId}`,
				{
					method: "PUT",
					headers: auth.settingsAccessHeaders({
						"Content-Type": "application/json",
					}),
					body: JSON.stringify(updates),
				},
			);
			if (!response.ok) {
				setError(
					await responseErrorMessage(
						response,
						"Не удалось обновить профиль сотрудника",
					),
				);
				return;
			}
			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (error) {
			showToast(
				actionFailureToast(
					"Не удалось обновить профиль сотрудника",
					extractErrorStatus(error),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Не удалось обновить профиль сотрудника",
					error,
				),
			);
		}
	}

	async function changeClinicMode(mode: string) {
		if (!(await saveClinicProfileIfDirty())) return;
		try {
			const response = await fetchWithHandling("/api/settings/clinic/mode", {
				method: "POST",
				headers: auth.settingsAccessHeaders({
					"Content-Type": "application/json",
				}),
				body: JSON.stringify({ mode }),
			});
			if (!response.ok) {
				setError(
					await responseErrorMessage(
						response,
						"Не удалось сменить режим клиники",
					),
				);
				return;
			}
			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (error) {
			showToast(
				actionFailureToast(
					"Не удалось сменить режим клиники",
					extractErrorStatus(error),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Не удалось сменить режим клиники",
					error,
				),
			);
		}
	}

	async function addStaffMember(role: StaffRole) {
		const fullName = newStaffName.trim();
		if (!fullName) {
			setError("Введите ФИО сотрудника перед добавлением в команду.");
			return;
		}
		if (staffCreateInFlightRef.current) return;
		staffCreateInFlightRef.current = true;
		try {
			await saveClinicProfileIfDirty();
		} catch (profileErr: unknown) {
			// Ошибка сохранения профиля не должна блокировать добавление сотрудника
			clientLogger.warn("[useStaffSettingsLogic] Не удалось автосохранить профиль перед добавлением сотрудника", { profileErr });
		}
		try {
			const response = await fetchWithHandling("/api/settings/staff", {
				method: "POST",
				headers: auth.settingsAccessHeaders({
					"Content-Type": "application/json",
				}),
				body: JSON.stringify({
					fullName,
					role,
					specialties:
						role === "doctor" || role === "assistant"
							? [newStaffSpecialty]
							: ["universal"],
					workingHours: staffWorkingHoursFromSimpleDraft(
						clinicProfileDraft.workdayStart,
						clinicProfileDraft.workdayEnd,
						clinicProfileDraft.workingDays,
					),
				}),
			});
			if (!response.ok) {
				setError(await responseErrorMessage(response, "Сотрудник не добавлен"));
				return;
			}
			setNewStaffName("");
			setNewStaffRole("doctor");
			setNewStaffSpecialty(selectedSpecialty);
			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (staffError) {
			showToast(
				actionFailureToast(
					"Сотрудник не добавлен",
					extractErrorStatus(staffError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage("Сотрудник не добавлен", staffError),
			);
		} finally {
			staffCreateInFlightRef.current = false;
			setIsStaffCreating(false);
		}
	}

	async function addChair(overrideName?: string) {
		const rawName =
			typeof overrideName === "string" && overrideName.trim()
				? overrideName.trim()
				: newChairName.trim();
		const name =
			rawName ||
			`Кресло ${(dashboard?.clinicSettings?.chairs?.length ?? 0) + 1}`;
		if (chairCreateInFlightRef.current) return;
		chairCreateInFlightRef.current = true;
		try {
			await saveClinicProfileIfDirty();
		} catch (profileErr: unknown) {
			// Ошибка сохранения профиля не должна блокировать добавление кресла
			clientLogger.warn("[useStaffSettingsLogic] Не удалось автосохранить профиль перед добавлением кресла", { profileErr });
		}
		try {
			const response = await fetchWithHandling("/api/settings/chairs", {
				method: "POST",
				headers: auth.settingsAccessHeaders({
					"Content-Type": "application/json",
				}),
				body: JSON.stringify({
					name,
					room: name,
					specialization: selectedSpecialty,
					hasXraySensor: newChairHasXraySensor,
					hasMicroscope: newChairHasMicroscope,
					hasSurgeryKit: newChairHasSurgeryKit,
					workingHours: staffWorkingHoursFromSimpleDraft(
						clinicProfileDraft.workdayStart,
						clinicProfileDraft.workdayEnd,
						clinicProfileDraft.workingDays,
					),
				}),
			});
			if (!response.ok) {
				setError(await responseErrorMessage(response, "Кресло не добавлено"));
				return;
			}
			setNewChairName("");
			setNewChairHasXraySensor(true);
			setNewChairHasMicroscope(false);
			setNewChairHasSurgeryKit(false);
			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (chairError) {
			showToast(
				actionFailureToast(
					"Кресло не добавлено",
					extractErrorStatus(chairError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage("Кресло не добавлено", chairError),
			);
		} finally {
			chairCreateInFlightRef.current = false;
			setIsChairCreating(false);
		}
	}

	async function deleteChair(chairId: string) {
		try {
			const response = await fetchWithHandling(
				`/api/settings/chairs/${chairId}`,
				{
					method: "DELETE",
					headers: auth.settingsAccessHeaders(),
				},
			);

			if (!response.ok) {
				let errorMessage: string | undefined;
				try {
					const rawBody: unknown = await response.json();
					if (typeof rawBody === "object" && rawBody !== null && "message" in rawBody && typeof rawBody.message === "string") {
						errorMessage = rawBody.message;
					}
				} catch (err) {
					showToast(
						actionFailureToast(
							"Ошибка чтения ответа",
							extractErrorStatus(err) ?? response.status,
						),
						"error",
					);
				}
				setError(
					errorMessage ||
						"Не удалось удалить кресло. Возможно, к нему привязаны приёмы.",
				);
				return;
			}

			await invalidateDomains(["staffSettings", "schedule", "bootstrap"]);
		} catch (error) {
			showToast(
				actionFailureToast(
					"Ошибка при удалении кресла",
					extractErrorStatus(error),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage("Ошибка при удалении кресла", error),
			);
		}
	}

	const newStaffReadyToCreate =
		newStaffName.trim().length > 0 && !isStaffCreating;
	const newChairReadyToCreate =
		newChairName.trim().length > 0 && !isChairCreating;

	const lookupClinicPublicProfile = async () => {
		const store = useAppStore.getState();
		store.setIsClinicPublicLookupLoading(true);
		setError(null);
		try {
			const res = await fetchWithHandling("/api/settings/v2/clinic-public-lookup", {
				method: "POST",
				headers: auth.settingsAccessHeaders({
					"content-type": "application/json",
				}),
				body: JSON.stringify(clinicProfileDraft ?? {}),
			});
			const lookup = await parseJsonResponse(
				res,
				clinicPublicLookupResponseSchema,
				"Не удалось выполнить поиск реквизитов по ИНН",
			);
			useAppStore.getState().setClinicPublicLookup(lookup);
		} catch (error: unknown) {
			clientLogger.warn("lookupClinicPublicProfile error", error, { module: "Settings" });
			showToast(
				actionFailureToast(
					"Не удалось найти реквизиты клиники по ИНН",
					extractErrorStatus(error),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage("Не удалось выполнить поиск реквизитов по ИНН", error),
			);
		} finally {
			useAppStore.getState().setIsClinicPublicLookupLoading(false);
		}
	};

	return {
		isStaffCreating,
		isChairCreating,
		createStaffMember,
		updateStaffMember,
		addStaffMember,
		addChair,
		deleteChair,
		changeClinicMode,
		newStaffReadyToCreate,
		newChairReadyToCreate,
		lookupClinicPublicProfile,
	};
}
