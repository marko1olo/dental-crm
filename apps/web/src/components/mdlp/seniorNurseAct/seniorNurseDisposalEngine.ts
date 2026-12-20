import {
	type MdlpCarpuleQueueItem,
	type SeniorNurseDisposalActData,
	formatSeniorNurseDisposalActData,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore.js";
import { showToast } from "../../GlobalToast.js";

export interface BackgroundDisposalActOptions {
	readonly items: readonly MdlpCarpuleQueueItem[];
	readonly clinicTimezone?: string | undefined;
	readonly now?: Date | undefined;
	readonly organizationName?: string | undefined;
	readonly organizationInn?: string | undefined;
	readonly organizationAddress?: string | undefined;
	readonly departmentName?: string | undefined;
	readonly cabinetName?: string | undefined;
	readonly approverName?: string | undefined;
	readonly approverRole?: "doctor" | "senior_nurse" | "administrator" | "authorized_staff" | undefined;
	readonly onApproveAct?: ((actData: SeniorNurseDisposalActData) => void | Promise<void>) | undefined;
	readonly notes?: string | undefined;
}

export async function executeSeniorNurseDisposalActInBackground(
	options: BackgroundDisposalActOptions,
): Promise<SeniorNurseDisposalActData> {
	const now = options.now ?? new Date();
	const storeState = useAppStore.getState();
	const rawTz =
		options.clinicTimezone ??
		storeState.clinicProfileDraft?.timezone ??
		storeState.dashboard?.clinicSettings?.profile?.timezone;
	const clinicTz =
		typeof rawTz === "string" && isValidIanaTimeZone(rawTz.trim())
			? rawTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	const actDate = getClinicTodayYmd(clinicTz, now);
	const dateStr = actDate.replace(/-/g, "");
	const actNumber = `АКТ-ВЫБЫТИЕ-${dateStr}-${String((now.getTime() % 900) + 100)}`;
	const approverRole = options.approverRole ?? "doctor";
	const approverName = options.approverName ?? "Врач-стоматолог";

	const actData = formatSeniorNurseDisposalActData({
		actNumber,
		actDate,
		organizationName: options.organizationName ?? 'ООО "ДЕНТЕ КЛИНИК"',
		organizationInn: options.organizationInn ?? "",
		organizationAddress: options.organizationAddress ?? "",
		departmentName: options.departmentName ?? "Стоматологическое отделение",
		cabinetName: options.cabinetName ?? "Кабинет №1 (Терапия / Хирургия)",
		approverRole,
		approverName,
		approvedByFullName: approverName,
		approvedByPositionRu:
			approverRole === "doctor"
				? "Врач-стоматолог (дежурный)"
				: approverRole === "senior_nurse"
					? "Дежурная медицинская сестра"
					: "Уполномоченный сотрудник клиники",
		paperJournalAcknowledged: true,
		isSingleSigner: true,
		notes: options.notes ?? "Фоновое списание пустых карпул по СанПиН 3.3686-21",
		items: options.items,
	});

	if (options.onApproveAct) {
		await options.onApproveAct(actData);
	}

	showToast(
		`Акт выбытия медикаментов №${actNumber} утверждён в фоновом режиме`,
		"info",
	);

	return actData;
}
