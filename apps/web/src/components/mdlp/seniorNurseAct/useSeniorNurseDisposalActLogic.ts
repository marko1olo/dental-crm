import {
	type SeniorNurseDisposalActData,
	formatSeniorNurseDisposalActData,
	generateSeniorNurseDisposalActHtml,
	rublesToKopecks,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useEffect, useMemo, useState } from "react";
import { useAppStore } from "../../../store/appStore.js";
import { logger } from "../../../utils/logger.js";
import { showToast } from "../../GlobalToast.js";
import { generateMdlpDisposalActApi } from "../mdlpApiClient.js";
import {
	type DeductionLineItem,
	type SupplierPurchaseOrderView,
	createSupplierPurchaseOrderFromLines,
} from "../../inventory/inventoryMath.js";
import type { SeniorNurseDisposalActModalProps } from "../SeniorNurseDisposalActModal.js";
import { downloadHtmlFile, printHtmlInNewWindow } from "./seniorNurseDisposalPrintUtils.js";

export function useSeniorNurseDisposalActLogic(props: SeniorNurseDisposalActModalProps) {
	const {
		isOpen, onClose, items, organizationName = "", organizationInn = "", organizationAddress = "",
		departmentName = "Стоматологическое отделение", cabinetName = "Кабинет №1 (Терапия / Хирургия)",
		initialSeniorNurseName = "Старшая медсестра", initialChiefDoctorName = "Главный врач",
		initialDentistName = "Врач-стоматолог", onApproveAct, initialApproverRole = "doctor",
		initialPaperJournalAcknowledged = true, backgroundMode = false, autoApproveOnMount = false,
	} = props;

	const storeTz = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTz =
		typeof storeTz === "string" && isValidIanaTimeZone(storeTz.trim())
			? storeTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	const todayIso = getClinicTodayYmd(clinicTz);
	const dateStr = todayIso.replace(/-/g, "");
	const [actNumber, setActNumber] = useState<string>(
		() => `АКТ-ВЫБЫТИЕ-${dateStr}-001`,
	);
	const [actDate, setActDate] = useState<string>(() => todayIso);
	const [approverRole, setApproverRole] = useState<
		"doctor" | "senior_nurse" | "administrator" | "authorized_staff"
	>(initialApproverRole);
	const [paperJournalAcknowledged, setPaperJournalAcknowledged] = useState<boolean>(initialPaperJournalAcknowledged);
	const [approverName, setApproverName] = useState<string>(() => {
		if (initialApproverRole === "doctor") return initialDentistName || "Врач-стоматолог";
		if (initialApproverRole === "administrator") return "Администратор клиники";
		if (initialApproverRole === "authorized_staff") return "Уполномоченный сотрудник";
		return initialSeniorNurseName || initialDentistName || "Врач-стоматолог";
	});
	const [seniorNurseName] = useState<string>(initialSeniorNurseName);
	const [chiefDoctorName] = useState<string>(initialChiefDoctorName);
	const [dentistName] = useState<string>(initialDentistName);
	const [isSingleSigner] = useState<boolean>(true);
	const [isApproved, setIsApproved] = useState<boolean>(false);
	const [serverActHtml, setServerActHtml] = useState<string | null>(null);
	const [notes, setNotes] = useState<string>("");
	const [showPoModal, setShowPoModal] = useState<boolean>(false);
	const [showMoreActions, setShowMoreActions] = useState<boolean>(false);

	const handleApproveAct = async (_isPaperLog = paperJournalAcknowledged) => {
		try {
			const serverResult = await generateMdlpDisposalActApi({
				actNumber,
				actDate,
				organizationName,
				organizationInn,
				organizationAddress,
				departmentName,
				cabinetName,
				seniorNurseName: approverRole === "senior_nurse" ? approverName : seniorNurseName,
				chiefDoctorName: isSingleSigner ? undefined : chiefDoctorName,
				dentistName: approverRole === "doctor" ? approverName : dentistName,
				approverRole,
				approverName,
				approvedByFullName: approverName,
				paperJournalAcknowledged: _isPaperLog,
				notes: notes.trim() || undefined,
				useQueue: items.length === 0,
				items:
					items.length > 0
						? items.map((it) => ({
								id: it.id,
								rawBarcode: it.rawBarcode,
								sgtin: it.sgtin,
								costRub: it.costRub ?? null,
							}))
						: undefined,
			});
			setServerActHtml(serverResult.html);
		} catch (err: unknown) {
			logger.warn("[useSeniorNurseDisposalActLogic] Server disposal act generation failed, keeping local preview", err);
			showToast(
				err instanceof Error
					? `${err.message}. Акт подготовлен локально для печати.`
					: "Не удалось сохранить печатную форму акта на сервере — акт подготовлен локально.",
				"warning",
			);
		}
		setIsApproved(true);
		const message = `Акт списания №${actNumber} утверждён`;
		showToast(message, "info");
		if (onApproveAct) await onApproveAct(actData);
	};

	useEffect(() => {
		if (isOpen && (backgroundMode || autoApproveOnMount)) {
			void handleApproveAct(true).then(() => onClose());
		}
	}, [isOpen, backgroundMode, autoApproveOnMount]);

	const actData: SeniorNurseDisposalActData = useMemo(() => {
		let rolePositionRu: string | undefined;
		if (approverRole === "doctor") rolePositionRu = "Врач-стоматолог (дежурный)";
		else if (approverRole === "administrator") rolePositionRu = "Администратор клиники";
		else if (approverRole === "authorized_staff") rolePositionRu = "Уполномоченный сотрудник клиники";
		else rolePositionRu = isSingleSigner ? "Дежурная медицинская сестра" : "Старшая медицинская сестра";

		return formatSeniorNurseDisposalActData({
			actNumber, actDate, organizationName, organizationInn, organizationAddress, departmentName, cabinetName,
			seniorNurseName: approverRole === "senior_nurse" ? approverName : seniorNurseName,
			chiefDoctorName: isSingleSigner ? undefined : chiefDoctorName,
			dentistName: approverRole === "doctor" ? approverName : dentistName,
			approverRole, approverName, approvedByFullName: approverName, approvedByPositionRu: rolePositionRu,
			paperJournalAcknowledged, isSingleSigner, notes: notes.trim() || undefined, items,
		});
	}, [actNumber, actDate, organizationName, organizationInn, organizationAddress, departmentName, cabinetName,
		seniorNurseName, chiefDoctorName, dentistName, approverRole, approverName, paperJournalAcknowledged,
		isSingleSigner, notes, items]);

	const localActHtml = useMemo(() => generateSeniorNurseDisposalActHtml(actData), [actData]);
	const actHtml = serverActHtml ?? localActHtml;

	const deductionLines = useMemo<DeductionLineItem[]>(() => {
		if (!items || items.length === 0) {
			return [];
		}
		return items.map((it, idx) => ({
			id: `mdlp-item-${it.id || idx}`,
			materialName: it.drugInfo?.tradeName || "Анестетик артикаиновый 1.7 мл (карпула)",
			category: "anesthesia" as const, unit: "карп.", quantity: 1, standardQuantity: 1,
			unitCostKopecks: it.costRub != null ? rublesToKopecks(it.costRub) : 0, stockQuantity: 0, criticalThreshold: 5, lotNumber: it.series ?? undefined,
			expirationDate: it.expirationDate ?? undefined, source: "tech_map" as const, mandatory: true,
		}));
	}, [items]);

	const generatedPurchaseOrder = useMemo<SupplierPurchaseOrderView | null>(() => {
		return createSupplierPurchaseOrderFromLines(deductionLines, organizationName);
	}, [deductionLines, organizationName]);

	return {
		actNumber, setActNumber, actDate, setActDate, approverRole, setApproverRole,
		paperJournalAcknowledged, setPaperJournalAcknowledged, approverName, setApproverName,
		isApproved, notes, setNotes, showPoModal, setShowPoModal, showMoreActions, setShowMoreActions,
		handleApproveAct, actHtml, generatedPurchaseOrder,
		handlePrint: () => printHtmlInNewWindow(actHtml),
		handleDownloadHtml: () => downloadHtmlFile(actHtml, `Акт_списания_${actNumber}.html`),
	};
}
