/**
 * useUkepSigningEngine.ts — Клинический хук подписания медицинских документов УКЭП КриптоПро
 * Мандаты: 8b (Sweet Spot <= 190 строк), 8e (Автономия врача), 8z (Zero Mocks), [CRY-01]..[CRY-03].
 */

import { useState, useEffect, useCallback } from "react";
import { formatShortEntityCode } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { readApiErrorMessage, safeReadJsonRecord } from "../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage";
import { showToast } from "../../GlobalToast";
import {
	fetchUkepDocumentsList,
	postPepDocumentSignature,
	postUkepDocumentSignature,
	readDocumentSnapshotOutcome,
	type UkepApiDocumentItem,
} from "../services/documentsApiClient";
import {
	type CryptoProCertificate,
	checkCryptoProPlugin,
	getPersonalCertificates,
	parseCryptoProError,
	signBase64WithCertificate,
} from "../../../utils/cryptoPro";
import type { UkepDocumentItem, UkepDocumentType } from "./ukepTypes";

export interface UseUkepSigningEngineOptions {
	readonly patientId?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly initialDocs?: readonly UkepDocumentItem[] | undefined;
}

function mapDocKindToType(kind?: string): UkepDocumentType {
	if (!kind) return "contract";
	if (kind.includes("card") || kind.includes("diary") || kind.includes("soap")) return "emr_record";
	if (kind.includes("consent")) return "consent";
	if (kind.includes("tax")) return "tax_certificate";
	if (kind.includes("prescription")) return "prescription";
	return "contract";
}

type RawUkepApiDocumentItem = UkepApiDocumentItem;

function isInitialDocsArray(
	value: UseUkepSigningEngineOptions | readonly UkepDocumentItem[] | undefined,
): value is readonly UkepDocumentItem[] {
	return Array.isArray(value);
}

export function useUkepSigningEngine(options?: UseUkepSigningEngineOptions | readonly UkepDocumentItem[]) {
	const opts: UseUkepSigningEngineOptions = isInitialDocsArray(options)
		? { initialDocs: options }
		: (options ?? {});

	const { patientId, patientFullName, initialDocs } = opts;
	const clinicTimezone = useEffectiveClinicTimezone();

	const [documents, setDocuments] = useState<readonly UkepDocumentItem[]>(initialDocs ?? []);
	const [selectedDocId, setSelectedDocId] = useState<string>(initialDocs?.[0]?.id ?? "");
	const [certificates, setCertificates] = useState<CryptoProCertificate[]>([]);
	const [selectedThumbprint, setSelectedThumbprint] = useState<string>("");
	const [pinCode, setPinCode] = useState<string>("");
	const [isRememberPin, setIsRememberPin] = useState<boolean>(true);
	const [hasPlugin, setHasPlugin] = useState<boolean | null>(null);
	const [isCheckingPlugin, setIsCheckingPlugin] = useState<boolean>(true);
	const [isSigning, setIsSigning] = useState<boolean>(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [requiresStaffPin, setRequiresStaffPin] = useState<boolean>(false);

	const selectedDoc = documents.find((d) => d.id === selectedDocId) ?? documents[0];
	const selectedCert = certificates.find((c) => c.thumbprint === selectedThumbprint) ?? certificates[0];

	const detectCryptoPro = useCallback(async () => {
		setIsCheckingPlugin(true);
		setErrorMessage(null);
		try {
			const detected = await checkCryptoProPlugin();
			setHasPlugin(detected);
			if (detected) {
				const certs = await getPersonalCertificates();
				setCertificates(certs);
				if (certs.length > 0 && certs[0]) {
					const firstThumbprint = certs[0].thumbprint;
					setSelectedThumbprint((prev) => prev || firstThumbprint);
				}
			}
		} catch (err) {
			const parsed = parseCryptoProError(err);
			setErrorMessage(parsed.userMessage);
			setHasPlugin(false);
		} finally {
			setIsCheckingPlugin(false);
		}
	}, []);

	useEffect(() => {
		void detectCryptoPro();
	}, [detectCryptoPro]);

	const loadDocuments = useCallback(async () => {
		if (initialDocs && initialDocs.length > 0) return;
		try {
			const apiDocs = await fetchUkepDocumentsList(patientId);
			if (apiDocs.length > 0 || Array.isArray(apiDocs)) {
				const mapped: UkepDocumentItem[] = apiDocs.map((d: RawUkepApiDocumentItem): UkepDocumentItem => {
					const status: UkepDocumentItem["status"] = d.cryptoSignaturePkcs7
						? "signed_ukep"
						: d.signatureAttestation
							? "signed_pep"
							: "draft";
					return {
						id: d.id,
						title: d.title || "Медицинский документ",
						type: mapDocKindToType(d.kind || undefined),
						patientFullName: patientFullName?.trim() || "",
						date: d.createdAt
							? formatInClinicTz(d.createdAt, clinicTimezone, "DD.MM.YYYY")
							: formatInClinicTz(new Date(), clinicTimezone, "DD.MM.YYYY"),
						documentNumber: formatShortEntityCode(d.id, 8),
						hashHex: d.issuedSnapshotSha256 || "",
						status,
						signedAt: d.doctorSignedAt || d.issuedAt || undefined,
						signerFullName: d.doctorCertSubject || d.signatureAttestation?.staffFullName || undefined,
						certSerial: d.doctorCertSerial || undefined,
					};
				});
				setDocuments(mapped);
				if (mapped.length > 0) {
					setSelectedDocId((prev) => {
						if (prev && mapped.some((m) => m.id === prev)) return prev;
						const firstDraft = mapped.find((m) => m.status === "draft");
						return firstDraft ? firstDraft.id : (mapped[0]?.id ?? "");
					});
				}
			}
		} catch (e) {
			clientLogger.warn("[useUkepSigningEngine] Failed to load documents from API:", e);
			setErrorMessage("Не удалось загрузить список документов с сервера");
		}
	}, [patientId, patientFullName, initialDocs, clinicTimezone]);

	useEffect(() => {
		void loadDocuments();
	}, [loadDocuments]);

	const signSelectedDocumentUkep = async () => {
		if (!selectedDoc) return;
		setIsSigning(true);
		setErrorMessage(null);
		setStatusMessage(null);
		setRequiresStaffPin(false);

		try {
			if (!hasPlugin) {
				throw new Error(
					"Криптопровайдер не обнаружен на этом компьютере. Подключите Рутокен или КриптоПро, подпишите документ ПЭП либо распечатайте бумажный вариант для подписи.",
				);
			}

			if (!selectedCert) {
				throw new Error(
					"Не выбран личный сертификат врача. Проверьте установленные сертификаты в хранилище КриптоПро или используйте альтернативный способ заверения.",
				);
			}

			if (!selectedDoc.hashHex) {
				throw new Error(
					"Документ должен быть сформирован (выпущен) перед подписанием УКЭП.",
				);
			}

			const dataToSign = btoa(selectedDoc.hashHex);
			const signature = await signBase64WithCertificate(
				dataToSign,
				selectedThumbprint || selectedCert.thumbprint,
			);

			const certSubject = (selectedCert.subjectName || selectedCert.name || "").trim();
			const certSerial = selectedCert.serialNumber || selectedCert.thumbprint;
			const certIssuer = selectedCert.issuerName?.trim() || undefined;
			const certValidFrom = selectedCert.validFrom?.trim() || undefined;
			const certValidTo = selectedCert.validTo?.trim() || undefined;
			const signedAtIso = new Date().toISOString();
			const res = await postUkepDocumentSignature(selectedDoc.id, {
				pkcs7Signature: signature,
				certificateSerialNumber: certSerial,
				certificateSubject: certSubject,
				...(certIssuer ? { certificateIssuer: certIssuer } : {}),
				...(certValidFrom ? { validFrom: certValidFrom } : {}),
				...(certValidTo ? { validTo: certValidTo } : {}),
				signedAt: signedAtIso,
				signatureType: "ukep",
			});

			if (!res.ok) {
				if ((res.status === 401 || res.status === 403) && !readDenteStaffToken()) {
					setRequiresStaffPin(true);
					setErrorMessage("Войдите по личному PIN врача для подписания УКЭП");
					return;
				}
				const msg = await readApiErrorMessage(res, "Не удалось сохранить электронную подпись УКЭП");
				throw new Error(msg);
			}

			const ukepPayload = await safeReadJsonRecord(res, "useUkepSigningEngine");
			const snapshotOutcome = readDocumentSnapshotOutcome(ukepPayload);
			setDocuments((prev) =>
				prev.map((doc) =>
					doc.id === selectedDoc.id
						? {
								...doc,
								status: "signed_ukep",
								signedAt: signedAtIso,
								signerFullName: certSubject,
								certThumbprint: selectedCert.thumbprint,
								certSerial,
						  }
						: doc,
				),
			);
			if (snapshotOutcome.status === "pending_retry" && snapshotOutcome.warning) {
				setStatusMessage(snapshotOutcome.warning);
				showToast(snapshotOutcome.warning, "warning", 8000);
			} else {
				setStatusMessage(`Документ «${selectedDoc.title}» подписан УКЭП`);
			}
		} catch (err) {
			const parsed = parseCryptoProError(err);
			const fallbackMsg = err instanceof Error ? err.message : String(err);
			setErrorMessage(parsed.userMessage || fallbackMsg);
		} finally {
			setIsSigning(false);
		}
	};

	const signSelectedDocumentPep = async () => {
		if (!selectedDoc) return;
		setIsSigning(true);
		setErrorMessage(null);
		setStatusMessage(null);

		try {
			const cachedStaff = getCachedActiveStaffUser();
			const cachedStaffName =
				cachedStaff && typeof cachedStaff === "object" && "fullName" in cachedStaff && typeof cachedStaff.fullName === "string"
					? cachedStaff.fullName.trim()
					: "";
			const cachedStaffRole =
				cachedStaff && typeof cachedStaff === "object" && "role" in cachedStaff && typeof cachedStaff.role === "string"
					? cachedStaff.role.trim()
					: "";
			const staffName = selectedCert?.subjectName?.trim() || cachedStaffName;
			const signedAt = new Date().toISOString();
			const signatureLabel = staffName ? `ПЭП сотрудника: ${staffName}` : "ПЭП сотрудника";
			const signatureSvg = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='280' height='60'><text x='10' y='35' font-family='sans-serif' font-size='14' fill='%230d9488'>${encodeURIComponent(signatureLabel)}</text></svg>`;

			const pepPayload = await postPepDocumentSignature(selectedDoc.id, {
				signatureSvg,
				mode: "simple_electronic_signature",
				signedAt,
				recipientFullName: selectedDoc.patientFullName?.trim() || "",
				recipientRole: "пациент",
				staffFullName: staffName,
				...(cachedStaffRole ? { staffRole: cachedStaffRole } : {}),
			});
			const pepSnapshotOutcome = readDocumentSnapshotOutcome(pepPayload);

			setDocuments((prev) =>
				prev.map((doc) =>
					doc.id === selectedDoc.id
						? {
								...doc,
								status: "signed_pep",
								signedAt,
								signerFullName: staffName ? `${staffName} (ПЭП)` : "ПЭП",
						  }
						: doc,
				),
			);
			if (pepSnapshotOutcome.status === "pending_retry" && pepSnapshotOutcome.warning) {
				setStatusMessage(pepSnapshotOutcome.warning);
				showToast(pepSnapshotOutcome.warning, "warning", 8000);
			} else {
				setStatusMessage(`Документ «${selectedDoc.title}» заверен простой электронной подписью (ПЭП)`);
			}
		} catch (err) {
			const fallbackMsg = err instanceof Error ? err.message : String(err);
			setErrorMessage(fallbackMsg || "Ошибка подписания документа ПЭП");
		} finally {
			setIsSigning(false);
		}
	};

	return {
		documents,
		selectedDoc,
		selectedDocId,
		setSelectedDocId,
		certificates,
		selectedCert,
		selectedThumbprint,
		setSelectedThumbprint,
		pinCode,
		setPinCode,
		isRememberPin,
		setIsRememberPin,
		hasPlugin,
		isCheckingPlugin,
		isSigning,
		statusMessage,
		errorMessage,
		requiresStaffPin,
		detectCryptoPro,
		signSelectedDocumentUkep,
		signSelectedDocumentPep,
	};
}
