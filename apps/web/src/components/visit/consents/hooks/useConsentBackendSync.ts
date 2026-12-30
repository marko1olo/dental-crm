import { useEffect, useCallback } from "react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	getEffectiveClinicTimezoneFromStore,
	useEffectiveClinicTimezone,
} from "../../../../lib/effectiveClinicTimezone";
import { safeLocalStorageSetItem } from "../../../../lib/safeLocalStorage";
import { resolveRealVisitId } from "../../../../lib/resolveRealVisitId";
import { useAppStore } from "../../../../store/appStore";
import { generateSha256 } from "../../../consents/consentIntegrityHash";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	createPatientConsentApi,
	fetchPatientDocumentsApi,
} from "../../../../services/visitApi";
import type { ConsentTemplateKey, ConsentSubstitutionContext } from "../../../consents/consentTemplates";
import {
	CONSENT_KEY_TO_DOCUMENT_KIND,
	resolveConsentKeyFromDocument,
	type ConsentRecordState,
	type VisitConsentsTabAppointment,
} from "../visitConsentTypes";

interface UseConsentBackendSyncParams {
	patientId: string;
	storageKey: string;
	substitutionContext: ConsentSubstitutionContext;
	activeAppointment?: VisitConsentsTabAppointment | null | undefined;
	clinicTimezone?: string | null | undefined;
	setConsentRecords: React.Dispatch<React.SetStateAction<Record<string, ConsentRecordState>>>;
}

export function formatConsentTimestampInClinicTz(
	instant: Date | string | number,
	clinicTimezone?: string | null | undefined,
): string {
	const parsed = instant instanceof Date ? instant : new Date(instant);
	if (Number.isNaN(parsed.getTime())) return "";
	const resolvedTz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
	return `${formatInClinicTz(parsed, resolvedTz, "DD.MM.YYYY")}, ${formatInClinicTz(parsed, resolvedTz, "HH:mm")}`;
}

interface BackendDocumentEntry {
	id?: string | undefined;
	kind?: string | undefined;
	title?: string | undefined;
	status?: string | undefined;
	hash?: string | undefined;
	signatureAttestation?: { signedAt?: string; staffFullName?: string; mode?: string; note?: string } | undefined;
	payload?: Record<string, unknown> | undefined;
	createdAt?: string | undefined;
}

function extractBackendDocuments(raw: unknown): BackendDocumentEntry[] {
	if (typeof raw !== "object" || raw === null) return [];
	const maybeDocs = "documents" in raw ? raw.documents : undefined;
	if (!Array.isArray(maybeDocs)) return [];
	return maybeDocs.filter((item): item is BackendDocumentEntry => typeof item === "object" && item !== null);
}

export function useConsentBackendSync({
	patientId, storageKey, substitutionContext, activeAppointment, clinicTimezone, setConsentRecords,
}: UseConsentBackendSyncParams) {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	useEffect(() => {
		if (!patientId) return;
		let isSubscribed = true;
		const controller = new AbortController();

		async function loadExistingDocuments() {
			try {
				const rawDocs = await fetchPatientDocumentsApi(patientId, { signal: controller.signal });
				const docs = extractBackendDocuments({ documents: rawDocs });
				if (!isSubscribed || controller.signal.aborted || docs.length === 0) return;

				setConsentRecords((prev) => {
					const next = { ...prev };
					let hasUpdates = false;

					for (const doc of docs) {
						const isDocSigned = doc.status === "issued" || doc.status === "signed" || Boolean(doc.signatureAttestation);
						if (!isDocSigned) continue;
						const consentKey = resolveConsentKeyFromDocument(doc);
						if (consentKey && !next[consentKey]?.isSigned) {
							const signedDateStr =
								(doc.signatureAttestation?.signedAt
									? formatConsentTimestampInClinicTz(doc.signatureAttestation.signedAt, resolvedClinicTz)
									: "") ||
								(doc.createdAt
									? formatConsentTimestampInClinicTz(doc.createdAt, resolvedClinicTz)
									: "") ||
								`${formatInClinicTz(new Date(), resolvedClinicTz, "DD.MM.YYYY")}, 09:00`;

							next[consentKey] = {
								isSigned: true, signedAt: signedDateStr,
								method: doc.signatureAttestation?.mode === "ukep" ? "tablet" : "paper",
								doctorName: doc.signatureAttestation?.staffFullName?.trim() || substitutionContext.doctorName?.trim() || "",
								notes: doc.signatureAttestation?.note || "Подписано и зафиксировано в реестре документов клиники",
								integrityHash: doc.hash || generateSha256(`${consentKey}_${patientId}_${signedDateStr}`),
							};
							hasUpdates = true;
						}
					}
					if (hasUpdates) {
						try {
							safeLocalStorageSetItem(storageKey, JSON.stringify(next));
						} catch (storageErr: unknown) {
							clientLogger.warn("[ConsentBackendSync] Не удалось кэшировать согласия в localStorage", { storageErr });
						}
						return next;
					}
					return prev;
				});
			} catch (err: unknown) {
				if (controller.signal.aborted || (typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[ConsentBackendSync] Не удалось загрузить реестр документов (offline fallback)", { err });
			}
		}
		void loadExistingDocuments();
		return () => {
			isSubscribed = false;
			controller.abort();
		};
	}, [patientId, storageKey, substitutionContext.doctorName, resolvedClinicTz, setConsentRecords]);

	const persistConsentToBackend = useCallback(async (key: ConsentTemplateKey, itemTitle: string, record: ConsentRecordState) => {
		if (!patientId) return;
		try {
			const kind = CONSENT_KEY_TO_DOCUMENT_KIND[key] || "informed_consent";
			const methodToVerification: Record<string, "paper_signed" | "tablet_stylus" | "sms_otp" | "patient_portal"> = {
				paper: "paper_signed",
				tablet: "tablet_stylus",
				sms: "sms_otp",
				portal: "patient_portal",
			};
			const methodKey = record.method || "paper";
			const verificationMethod = methodToVerification[methodKey] || "paper_signed";
			const signatureType = methodKey === "tablet" ? "tablet_stylus" : "paper_signed";

			const realVisitId = resolveRealVisitId(useAppStore.getState().dashboard, activeAppointment);
			await createPatientConsentApi(patientId, {
				kind,
				consentType: key,
				title: itemTitle,
				isSigned: true,
				signedAt: new Date().toISOString(),
				signatureType,
				verificationMethod,
				doctorFullName: record.doctorName?.trim() || substitutionContext.doctorName?.trim() || "",
				visitId: realVisitId,
				integrityHash: record.integrityHash,
				notes: record.notes || "Подписано и зафиксировано в медицинской карте",
				payload: {
					consentKey: key,
					patientName: substitutionContext.patientName,
					doctorName: record.doctorName,
					signedAt: record.signedAt,
					integrityHash: record.integrityHash,
					method: record.method,
					notes: record.notes,
				},
			});

			showToast(`Согласие «${itemTitle}» сохранено в медкарту клиники.`, "success");
		} catch (err) {
			clientLogger.warn("Failed to persist consent to backend", err, { module: "useConsentBackendSync" });
			showToast("Согласие сохранено локально. Проверьте синхронизацию с сервером.", "warning");
		}
	}, [activeAppointment?.id, patientId, substitutionContext.doctorName, substitutionContext.patientName]);

	return { persistConsentToBackend };
}
