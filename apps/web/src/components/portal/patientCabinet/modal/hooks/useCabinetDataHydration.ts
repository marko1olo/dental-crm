import { useCallback, useEffect, useState } from "react";
import { isPlainRecord } from "../../../../../lib/apiResponseHandler.js";
import {
	createEmptyPatientCabinetData,
	type PatientPersonalCabinetData,
} from "../../patientCabinetEngine.js";
import { DEMO_PATIENT_CABINET } from "../../patientCabinetPresets.js";
import { isDemoShowcaseMode } from "../../../../../lib/demoMode.js";
import { clientLogger } from "../../../../../services/logging/clientLogger.js";
import {
	fetchPortalConsentsApi,
	fetchPortalMeApi,
} from "../../../../../services/portalApi.js";
import { useOfflinePatientSync } from "../../../../../pwa/patientOfflineStorage.js";
import { mapServerPortalMeToCabinetData } from "../../patientCabinetMapper.js";
import type { AvailableDoctorItem } from "../types.js";

export function useCabinetDataHydration(initialData?: PatientPersonalCabinetData, token?: string) {
	const [data, setData] = useState<PatientPersonalCabinetData>(() => {
		if (initialData) return initialData;
		if (isDemoShowcaseMode()) return DEMO_PATIENT_CABINET;
		return createEmptyPatientCabinetData();
	});
	const [isFetchingMe, setIsFetchingMe] = useState(Boolean(token));
	const [fetchMeError, setFetchMeError] = useState<string | null>(null);
	const [retryNonce, setRetryNonce] = useState(0);
	const [availableDoctors, setAvailableDoctors] = useState<AvailableDoctorItem[]>([]);
	const [cabinetToastMessage, setCabinetToastMessage] = useState<string | null>(null);

	const retryFetchMe = useCallback(() => {
		setRetryNonce((n) => n + 1);
	}, []);

	const { isOnline, queuedBookingsCount, isSyncing, flushNow } = useOfflinePatientSync();

	const handleShowCabinetToast = useCallback((msg: string) => {
		setCabinetToastMessage(msg);
		const timer = setTimeout(() => {
			setCabinetToastMessage(null);
		}, 3500);
		return () => clearTimeout(timer);
	}, []);

	useEffect(() => {
		if (!token) {
			setFetchMeError(null);
			setIsFetchingMe(false);
			return;
		}
		let isMounted = true;
		setIsFetchingMe(true);
		setFetchMeError(null);
		const fetchMe = async () => {
			try {
				const consentsPromise = fetchPortalConsentsApi(token).catch((err) => {
					clientLogger.warn("[PatientCabinetModal] Failed to fetch /api/portal/consents:", err);
					return undefined;
				});
				const [json, serverConsents] = await Promise.all([
					fetchPortalMeApi(token),
					consentsPromise,
				]);
				const rawPatient = Reflect.get(json, "patient");
				if (isMounted && isPlainRecord(rawPatient)) {
					const rawOrgId = Reflect.get(json, "organizationId");
					const rawVisits = Reflect.get(json, "visits");
					const rawPlans = Reflect.get(json, "plans");
					const rawInvoices = Reflect.get(json, "invoices");
					const rawDocuments = Reflect.get(json, "documents");
					const rawAppointments = Reflect.get(json, "appointments");
					const rawScans = Reflect.get(json, "scans");
					const rawPrescriptions = Reflect.get(json, "prescriptions");
					const rawDoctors = Reflect.get(json, "doctors");
					const rawClinicInfo = Reflect.get(json, "clinicInfo");
					const parsedClinicInfo: PatientPersonalCabinetData["clinicInfo"] | undefined = isPlainRecord(rawClinicInfo)
						? {
								...(typeof rawClinicInfo.timezone === "string" ? { timezone: rawClinicInfo.timezone } : {}),
								...(typeof rawClinicInfo.nameRu === "string" ? { nameRu: rawClinicInfo.nameRu } : {}),
								...(typeof rawClinicInfo.legalName === "string" ? { legalName: rawClinicInfo.legalName } : {}),
								...(typeof rawClinicInfo.phone === "string" ? { phone: rawClinicInfo.phone } : {}),
								...(typeof rawClinicInfo.address === "string" ? { address: rawClinicInfo.address } : {}),
							}
						: undefined;
					const mapped = mapServerPortalMeToCabinetData(
						{
							...(typeof rawOrgId === "string" ? { organizationId: rawOrgId } : {}),
							patient: rawPatient,
							...(Array.isArray(rawVisits) ? { visits: rawVisits.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawPlans) ? { plans: rawPlans.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawInvoices) ? { invoices: rawInvoices.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawDocuments) ? { documents: rawDocuments.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawAppointments) ? { appointments: rawAppointments.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawScans) ? { scans: rawScans.filter(isPlainRecord) } : {}),
							...(Array.isArray(rawPrescriptions) ? { prescriptions: rawPrescriptions.filter(isPlainRecord) } : {}),
							...(parsedClinicInfo ? { clinicInfo: parsedClinicInfo } : {}),
						},
						serverConsents,
					);
					setData(mapped);
					setFetchMeError(null);
					if (Array.isArray(rawDoctors)) {
						const doctorsList: AvailableDoctorItem[] = rawDoctors
							.filter(isPlainRecord)
							.map((doc, idx) => ({
								id: typeof doc.id === "string" ? doc.id : `doc-${idx}`,
								fullName: typeof doc.fullName === "string" ? doc.fullName : "Врач клиники",
								...(Array.isArray(doc.specialties)
									? { specialties: doc.specialties.filter((s): s is string => typeof s === "string") }
									: {}),
							}));
						setAvailableDoctors(doctorsList);
					}
				}
			} catch (err) {
				clientLogger.error("[PatientCabinetModal] Failed to fetch /api/portal/me:", err);
				const errorMessage =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить данные личного кабинета";
				if (isMounted) {
					setFetchMeError(errorMessage);
					handleShowCabinetToast("Не удалось обновить данные личного кабинета");
				}
			} finally {
				if (isMounted) setIsFetchingMe(false);
			}
		};
		void fetchMe();
		return () => { isMounted = false; };
	}, [token, retryNonce, handleShowCabinetToast]);

	return {
		data, setData, isFetchingMe, fetchMeError, retryFetchMe, availableDoctors,
		cabinetToastMessage, handleShowCabinetToast,
		isOnline, queuedBookingsCount, isSyncing, flushNow,
	};
}
