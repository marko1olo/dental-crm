import { useCallback, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { generateWarrantyPatientMemo, generateWarrantyRemediationActHtml, type WarrantyCertificateData, type WarrantyRemediationOrder } from "../../warrantyEngine.js";
import { denteClinicalMutationHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../../utils/typeGuards";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import { DentePrintEngine } from "../../../print/DentePrintEngine";
import type { AttachedWarrantyPayload, HistoricalWarrantyCertificate, WarrantyPatientMeta } from "../types";

function parseHistoricalWarrantyCertificate(value: unknown): HistoricalWarrantyCertificate | null {
	if (!isPlainRecord(value) || typeof value.id !== "string" || !value.id) {
		return null;
	}
	return {
		id: value.id,
		organizationId: typeof value.organizationId === "string" ? value.organizationId : undefined,
		patientId: typeof value.patientId === "string" ? value.patientId : "",
		visitId: typeof value.visitId === "string" || value.visitId === null ? value.visitId : undefined,
		certificateNumber: typeof value.certificateNumber === "string" ? value.certificateNumber : "",
		status: typeof value.status === "string" ? value.status : "active",
		itemsJson: value.itemsJson,
		warrantyMonths: typeof value.warrantyMonths === "number" ? value.warrantyMonths : 0,
		serviceLifeMonths: typeof value.serviceLifeMonths === "number" ? value.serviceLifeMonths : 0,
		issuedAt: typeof value.issuedAt === "string" ? value.issuedAt : "",
		expiresAt: typeof value.expiresAt === "string" || value.expiresAt === null ? value.expiresAt : undefined,
		nextRecallDate: typeof value.nextRecallDate === "string" || value.nextRecallDate === null ? value.nextRecallDate : undefined,
		integritySha256: typeof value.integritySha256 === "string" ? value.integritySha256 : "",
		notes: typeof value.notes === "string" || value.notes === null ? value.notes : undefined,
		createdAt: typeof value.createdAt === "string" ? value.createdAt : undefined,
		updatedAt: typeof value.updatedAt === "string" || value.updatedAt === null ? value.updatedAt : undefined,
	};
}

export interface UseWarrantyExportActionsParams {
	certificateData: WarrantyCertificateData;
	certificateHtml: string;
	patient?: WarrantyPatientMeta | null | undefined;
	visitId?: string | null | undefined;
	doctorName?: string | null | undefined;
	onAttachToClinicalNote?: ((payload: AttachedWarrantyPayload) => void) | undefined;
	onCertificateIssued?: ((data: WarrantyCertificateData) => void) | undefined;
	onCertificatePersisted?: ((certificate: HistoricalWarrantyCertificate) => void) | undefined;
}

export function useWarrantyExportActions({
	certificateData, certificateHtml, patient, visitId, doctorName, onAttachToClinicalNote, onCertificateIssued, onCertificatePersisted,
}: UseWarrantyExportActionsParams) {
	const [copiedLink, setCopiedLink] = useState(false);
	const [copiedMemo, setCopiedMemo] = useState(false);
	const [isShareMenuOpen, setIsShareMenuOpen] = useState(false);
	const [attachedStatus, setAttachedStatus] = useState(false);

	const persistCertificateToBackend = useCallback(async () => {
		onCertificateIssued?.(certificateData);
		if (!patient?.id) return;
		try {
			const status = certificateData.calculation.warrantyStatus === "void_risk" ? "voided"
				: certificateData.calculation.warrantyStatus === "conditional" || certificateData.calculation.warrantyStatus === "reduced"
					? "conditional" : "active";
			const cleanVisitId =
				visitId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId)
					? visitId
					: null;
			const res = await fetch("/api/warranty/certificates", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					patientId: patient.id,
					visitId: cleanVisitId,
					certificateNumber: certificateData.certificateId,
					status,
					items: certificateData.items.map((item) => {
						const title = item.clinicalWorkTitle || "Стоматологическая работа";
						return {
							...item,
							name: title,
							clinicalWorkTitle: title,
						};
					}),
					warrantyMonths: certificateData.calculation.adjustedWarrantyMonths,
					serviceLifeMonths: certificateData.calculation.adjustedServiceLifeMonths,
					issuedAt: certificateData.issueDate ? new Date(certificateData.issueDate).toISOString() : new Date().toISOString(),
					expiresAt: certificateData.calculation.warrantyExpirationDate ? new Date(certificateData.calculation.warrantyExpirationDate).toISOString() : null,
					nextRecallDate: certificateData.calculation.nextCheckupDueDate ? new Date(certificateData.calculation.nextCheckupDueDate).toISOString() : null,
					integritySha256: certificateData.integrityHash,
					notes: `Оформлен гарантийный паспорт. Врач: ${doctorName || "Лечащий врач"}.`,
				}),
			});
			if (!res.ok) {
				let errText = "";
				try {
					errText = await res.text();
				} catch (readErr: unknown) {
					clientLogger.warn("[useWarrantyExportActions] Не удалось прочитать текст ошибки сервера", readErr, {
						module: "Warranty",
					});
				}
				clientLogger.error("[useWarrantyExportActions] Не удалось сохранить гарантийный паспорт", {
					status: res.status,
					errText,
				}, { module: "Warranty" });
				showToast("Не удалось сохранить гарантийный паспорт на сервере", "error");
			} else {
				let parsedJson: unknown = null;
				try {
					parsedJson = await res.json();
				} catch (jsonErr: unknown) {
					clientLogger.warn("[useWarrantyExportActions] Invalid JSON response on certificate save", jsonErr, {
						module: "Warranty",
					});
				}
				const jsonRecord = isPlainRecord(parsedJson) ? parsedJson : null;
				const dataNode = jsonRecord && isPlainRecord(jsonRecord.data) ? jsonRecord.data : null;
				const rawCert = dataNode?.certificate ?? jsonRecord?.certificate;
				const savedCert = parseHistoricalWarrantyCertificate(rawCert);
				if (savedCert) {
					onCertificatePersisted?.(savedCert);
				}
			}
		} catch (err) {
			clientLogger.error("[useWarrantyExportActions] Сетевой сбой при сохранении гарантийного паспорта", err, {
				module: "Warranty",
			});
			showToast("Сетевая ошибка: гарантийный паспорт не сохранён на сервере", "error");
		}
	}, [certificateData, doctorName, onCertificateIssued, onCertificatePersisted, patient?.id, visitId]);

	const handlePrint = useCallback(() => {
		void persistCertificateToBackend();
		DentePrintEngine.printHtml(certificateHtml, {
			title: "Гарантийный паспорт пациента",
			printDelayMs: 120,
		});
	}, [certificateHtml, persistCertificateToBackend]);

	const handlePrintRemediationAct = (order: WarrantyRemediationOrder) => {
		DentePrintEngine.printHtml(generateWarrantyRemediationActHtml(order), {
			title: "Акт гарантийного исправления",
			printDelayMs: 120,
		});
	};

	const handleCopyLink = () => {
		void copyToClinicClipboard(certificateData.verificationUrl).then((ok) => {
			if (ok) {
				setCopiedLink(true);
				setTimeout(() => setCopiedLink(false), 2500);
			} else {
				showToast("Не удалось скопировать ссылку на гарантию", "warning");
			}
		});
	};

	const handleCopyMemo = () => {
		void copyToClinicClipboard(generateWarrantyPatientMemo(certificateData)).then((ok) => {
			if (ok) {
				setCopiedMemo(true);
				setTimeout(() => setCopiedMemo(false), 2500);
			} else {
				showToast("Не удалось скопировать памятку пациента", "warning");
			}
		});
	};

	const handleShareWhatsApp = () => {
		void persistCertificateToBackend();
		const memo = generateWarrantyPatientMemo(certificateData);
		const phoneDigits = patient?.phone ? patient.phone.replace(/\D/g, "") : "";
		const waUrl = phoneDigits
			? `https://api.whatsapp.com/send?phone=${phoneDigits}&text=${encodeURIComponent(memo)}`
			: `https://api.whatsapp.com/send?text=${encodeURIComponent(memo)}`;
		window.open(waUrl, "_blank");
		setIsShareMenuOpen(false);
	};

	const handleShareTelegram = () => {
		void persistCertificateToBackend();
		const memo = generateWarrantyPatientMemo(certificateData);
		const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(certificateData.verificationUrl)}&text=${encodeURIComponent(memo)}`;
		window.open(tgUrl, "_blank");
		setIsShareMenuOpen(false);
	};

	const handleAttachToClinicalNote = async () => {
		setAttachedStatus(true);
		onAttachToClinicalNote?.({
			certificateId: certificateData.certificateId,
			attachedAt: new Date().toISOString(),
			fullHtml: certificateHtml,
			integrityHash: certificateData.integrityHash,
			itemCount: certificateData.items.length,
			adjustedWarrantyMonths: certificateData.calculation.adjustedWarrantyMonths,
		});
		await persistCertificateToBackend();
	};

	return {
		copiedLink, copiedMemo, isShareMenuOpen, setIsShareMenuOpen, attachedStatus, setAttachedStatus,
		handlePrint, handlePrintRemediationAct, handleCopyLink, handleCopyMemo, handleShareWhatsApp,
		handleShareTelegram, handleAttachToClinicalNote,
	};
}
