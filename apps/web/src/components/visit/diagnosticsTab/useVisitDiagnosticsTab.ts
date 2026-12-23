import React, { useEffect, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import {
	type ClinicalPhotoAttachment,
	generatePhotoProtocolAttachmentsStatement,
} from "../../../lib/clinicalProtocols";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { subscribeCbctSyncEvents } from "../../radiology/mpr/cbctStudioSyncChannel";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	bindImagingStudyToVisitApi,
	fetchVisitImagingStudiesApi,
} from "../../../services/visitApi";
import { buildImagingStudyFileUrl } from "../../../services/imagingApi";
import { imagingWriteTarget, realVisitFieldId } from "../visitIdentity";
import type {
	DiagnosticStudy,
	DiagnosticTabMode,
	PhotoStageType,
	VisitDiagnosticsTabProps,
} from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export function useVisitDiagnosticsTab(props?: VisitDiagnosticsTabProps) {
	const ctx = useAppLogicContext();
	const activePatient = props?.activePatient ?? ctx?.activePatient;
	const [diagnosticMode, setDiagnosticMode] = useState<DiagnosticTabMode>("rvg");
	const [isCephModalOpen, setIsCephModalOpen] = useState<boolean>(false);
	const [isRadiologyModalOpen, setIsRadiologyModalOpen] = useState<boolean>(false);
	const [isReportStudioModalOpen, setIsReportStudioModalOpen] = useState<boolean>(false);
	const [isPhotoProtocolModalOpen, setIsPhotoProtocolModalOpen] = useState<boolean>(false);
	const [isCtSelectorModalOpen, setIsCtSelectorModalOpen] = useState<boolean>(false);
	const [isDirectRvgModalOpen, setIsDirectRvgModalOpen] = useState<boolean>(false);
	const [isDicomViewerModalOpen, setIsDicomViewerModalOpen] = useState<boolean>(false);
	const [isComparisonModalOpen, setIsComparisonModalOpen] = useState<boolean>(false);
	const [selectedDicomImageSrc, setSelectedDicomImageSrc] = useState<string | undefined>(undefined);
	const [selected3DScanModelUrl, setSelected3DScanModelUrl] = useState<string | null>(null);
	const [selected3DScanTitle, setSelected3DScanTitle] = useState<string | undefined>(undefined);

	const storeActiveStudy = useVisitStore((s) => s.activeStudy) as DiagnosticStudy | null;
	const setStoreActiveStudy = useVisitStore((s) => s.setActiveStudy);
	const [selectedStudy, setSelectedStudyState] = useState<DiagnosticStudy | null>(storeActiveStudy);

	useEffect(() => {
		if (storeActiveStudy && storeActiveStudy !== selectedStudy) {
			setSelectedStudyState(storeActiveStudy);
		}
	}, [storeActiveStudy, selectedStudy]);

	const setSelectedStudy = (study: DiagnosticStudy | null) => {
		setSelectedStudyState(study);
		setStoreActiveStudy(study);
		if (study?.toothCode && !Number.isNaN(Number(study.toothCode))) {
			useVisitStore.getState().setActiveToothNumber(Number(study.toothCode));
		}
	};

	const [isHotFolderModalOpen, setIsHotFolderModalOpen] = useState<boolean>(false);

	const doctorSpecialty = ctx?.activeDoctor?.specialties?.[0] || (ctx?.activeDoctor as { specialty?: string })?.specialty || "";
	const isOrthoContext =
		String(doctorSpecialty).toLowerCase().includes("ortho") ||
		String(doctorSpecialty).toLowerCase().includes("ортодонт");
	const [isAdvancedDiagnosticsOpen, setIsAdvancedDiagnosticsOpen] = useState<boolean>(isOrthoContext);
	const [isCbctMenuOpen, setIsCbctMenuOpen] = useState<boolean>(false);
	const cbctMenuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (cbctMenuRef.current && !cbctMenuRef.current.contains(event.target as Node)) {
				setIsCbctMenuOpen(false);
			}
		};
		if (isCbctMenuOpen) {
			document.addEventListener("mousedown", handleClickOutside);
		}
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isCbctMenuOpen]);

	const [photoAttachments, setPhotoAttachments] = useState<ClinicalPhotoAttachment[]>([]);
	const storeActiveToothNumber = useVisitStore((s) => s.activeToothNumber);
	const visitToothRaw = (ctx?.dashboard?.activeVisit as { diagnosisTooth?: unknown; toothNumber?: unknown } | null | undefined)?.diagnosisTooth ?? (ctx?.dashboard?.activeVisit as { diagnosisTooth?: unknown; toothNumber?: unknown } | null | undefined)?.toothNumber;
	const initialToothNumber =
		storeActiveToothNumber ??
		(typeof visitToothRaw === "number" ? visitToothRaw : Number(visitToothRaw) || 16);
	const [selectedToothForPhoto, setSelectedToothForPhoto] = useState<number>(initialToothNumber);
	const [selectedPhotoType, setSelectedPhotoType] = useState<PhotoStageType>("before");
	const [photoComment, setPhotoComment] = useState<string>("");

	const handleAddPhoto = () => {
		const newPhoto: ClinicalPhotoAttachment = {
			id: `photo-${Date.now()}`,
			toothNumber: selectedToothForPhoto || undefined,
			photoType: selectedPhotoType,
			photoUrl: "",
			description: photoComment.trim() || undefined,
			capturedAtIso: new Date().toISOString(),
		};
		const updated = [...photoAttachments, newPhoto];
		setPhotoAttachments(updated);
		setPhotoComment("");

		const statement = generatePhotoProtocolAttachmentsStatement(updated);
		if (props?.onInsertToProtocol) {
			props.onInsertToProtocol(statement);
		} else {
			try {
				emitClinicEvent("soap:apply-protocol", {
							soap: {
								treatmentDescription: statement,
							},
							mode: "smart_append",
						});
			} catch (err) {
				clientLogger.debug("Failed to dispatch soap protocol attachment", err, {
					module: "useVisitDiagnosticsTab",
				});
			}
		}
	};

	const handleRemovePhoto = (id: string) => {
		const updated = photoAttachments.filter((p) => p.id !== id);
		setPhotoAttachments(updated);
	};

	useEffect(() => {
		const unsubAttach = onClinicEvent("visit:attach-photo", (rawDetail) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detail = rawDetail as {
				url?: unknown;
				name?: unknown;
				toothNumber?: unknown;
				photoType?: unknown;
				studyId?: unknown;
			};
			if (typeof detail.url !== "string" || !detail.url) return;

			const targetTooth = (detail.toothNumber ? Number(detail.toothNumber) : selectedToothForPhoto) || undefined;
			const studyId = typeof detail.studyId === "string" ? detail.studyId : undefined;
			const photoType: PhotoStageType | undefined =
				detail.photoType === "before" ||
				detail.photoType === "after" ||
				detail.photoType === "process" ||
				detail.photoType === "intraoral_macro" ||
				detail.photoType === "face_portrait"
					? detail.photoType
					: undefined;
			const isXrayPhoto = detail.photoType === "xray";
			const photoName = typeof detail.name === "string" ? detail.name : undefined;
			const newPhoto: ClinicalPhotoAttachment = {
				id: studyId || `photo-pasted-${Date.now()}`,
				toothNumber: targetTooth,
				photoType: photoType || selectedPhotoType || "before",
				photoUrl: detail.url,
				description: photoName || "Снимок из буфера обмена (Ctrl+V)",
				capturedAtIso: new Date().toISOString(),
			};
			setPhotoAttachments((prev) => {
				const next = [...prev, newPhoto];
				const statement = generatePhotoProtocolAttachmentsStatement(next);
				if (props?.onInsertToProtocol) {
					props.onInsertToProtocol(statement);
				} else {
					emitClinicEvent("soap:apply-protocol", {
								soap: { treatmentDescription: statement },
								mode: "smart_append",
							});
				}
				return next;
			});

			const activeVisitId =
				(ctx?.dashboard?.activeVisit as { id?: string } | null | undefined)?.id ??
				null;

			if (studyId && activeVisitId) {
				void bindImagingStudyToVisitApi(studyId, {
					visitId: activeVisitId,
					toothCode: targetTooth ? String(targetTooth) : undefined,
				})
					.then(() => {
						emitClinicEvent("odontogram:scan-bound");
						emitClinicEvent("radiology:rvg-scan-saved");
					})
					.catch((err) => {
						clientLogger.warn("Failed to bind study to visit", err, { module: "useVisitDiagnosticsTab" });
					});
			}

			const isXray = isXrayPhoto || (photoName ? photoName.includes("Рентген") : false);
			showToast(isXray ? "Рентген-снимок с визиографа успешно прикреплен к протоколу" : "Снимок из буфера успешно прикреплен к фотопротоколу", "success", 3000);
		});

		const unsubDirectRvg = onClinicEvent("radiology:open-rvg", (rawDetail) => {
			const detail =
				rawDetail && typeof rawDetail === "object"
					? (rawDetail as { imageUrl?: unknown; tooth?: unknown; toothFdiCode?: unknown; toothNumber?: unknown })
					: {};
			if (typeof detail.imageUrl === "string" && detail.imageUrl) {
				setSelectedDicomImageSrc(detail.imageUrl);
			}
			const t =
				(typeof detail.tooth === "string" && detail.tooth) ||
				(typeof detail.toothFdiCode === "string" && detail.toothFdiCode) ||
				(typeof detail.toothNumber === "number" || typeof detail.toothNumber === "string" ? String(detail.toothNumber) : undefined);
			if (t && Number(t)) {
				try {
					useVisitStore.getState().setActiveToothNumber(Number(t));
				} catch (err) {
					clientLogger.debug("Outside visit store context when setting active tooth", err, {
						module: "useVisitDiagnosticsTab",
					});
				}
				setSelectedToothForPhoto(Number(t));
			}
			setIsDirectRvgModalOpen(true);
		});

		return () => {
			unsubAttach();
			unsubDirectRvg();
		};
	}, [selectedToothForPhoto, selectedPhotoType, props?.onInsertToProtocol]);

	const selectedPatientId = usePatientStore((state) => state.selectedPatientId);
	const setSelectedPatientId = usePatientStore(
		(state) => state.setSelectedPatientId,
	);

	const dashboard = ctx?.dashboard;
	const visitPatientId = realVisitFieldId(dashboard?.activeVisit?.patientId);
	const patients: readonly { readonly id?: string | undefined; readonly fullName?: string | undefined }[] =
		Array.isArray(dashboard?.patients)
			? (dashboard.patients as readonly { readonly id?: string | undefined; readonly fullName?: string | undefined }[])
			: [];
	const nameOf = (patientId: string | null): string | null => {
		if (!patientId) return null;
		const found = patients.find((patient) => patient?.id === patientId);
		const fullName =
			typeof found?.fullName === "string" ? found.fullName.trim() : "";
		return fullName || null;
	};
	const visitPatientName =
		nameOf(visitPatientId) ??
		(typeof activePatient?.fullName === "string"
			? activePatient.fullName
			: null);
	const selectedPatientName = nameOf(realVisitFieldId(selectedPatientId));

	const effectiveTargetPatientId = activePatient?.id ?? selectedPatientId;
	const target = imagingWriteTarget(effectiveTargetPatientId, visitPatientId);

	const [liveStudies, setLiveStudies] = useState<DiagnosticStudy[]>([]);

	useEffect(() => {
		const targetId = effectiveTargetPatientId ?? visitPatientId;
		if (!targetId || isDemoPatientId(targetId) || isDemoShowcaseMode()) return;
		let cancelled = false;
		let activeController: AbortController | null = null;

		const loadAllPatientScans = () => {
			activeController?.abort();
			const controller = new AbortController();
			activeController = controller;
			fetchVisitImagingStudiesApi(targetId, { signal: controller.signal })
				.then((studies) => {
					if (cancelled || controller.signal.aborted) return;
					const formatted: DiagnosticStudy[] = Array.isArray(studies)
						? studies
								.filter((item): item is Record<string, unknown> => isPlainRecord(item) && typeof item.id === "string")
								.map((st): DiagnosticStudy => {
									const id = typeof st.id === "string" ? st.id : "";
									const toothCode = typeof st.toothCode === "string" ? st.toothCode : st.toothCode === null ? null : undefined;
									const previewUrl =
										(typeof st.previewUrl === "string" && st.previewUrl) ||
										(typeof st.fileUrl === "string" && st.fileUrl) ||
										buildImagingStudyFileUrl(id);
									const fileUrl =
										(typeof st.fileUrl === "string" && st.fileUrl) ||
										buildImagingStudyFileUrl(id);
									return {
										id,
										...(typeof st.patientId === "string" ? { patientId: st.patientId } : {}),
										...(typeof st.visitId === "string" || st.visitId === null ? { visitId: st.visitId } : {}),
										title:
											(typeof st.title === "string" && st.title) ||
											(toothCode ? `RVG · Зуб #${toothCode}` : "Прицельный снимок RVG"),
										kind: (typeof st.kind === "string" && st.kind) || "periapical",
										modality: "RVG",
										...(toothCode !== undefined ? { toothCode } : {}),
										...(typeof st.capturedAt === "string"
											? { capturedAt: st.capturedAt }
											: typeof st.createdAt === "string"
												? { capturedAt: st.createdAt }
												: {}),
										previewUrl,
										fileUrl,
										...(typeof st.status === "string" ? { status: st.status } : {}),
									};
								})
						: [];
					setLiveStudies(formatted);
				})
				.catch((err) => {
					if (err instanceof DOMException && err.name === "AbortError") return;
					clientLogger.debug("Failed to load patient scans", err, {
						module: "useVisitDiagnosticsTab",
					});
					if (!cancelled) setLiveStudies([]);
				});
		};

		loadAllPatientScans();

		const handleScanBound = () => {
			loadAllPatientScans();
		};
		const unsubClinicEv_0 = onClinicEvent("odontogram:scan-bound", () => { handleScanBound(); });
		const unsubClinicEv_1 = onClinicEvent("radiology:rvg-scan-saved", () => { handleScanBound(); });
		const unsubClinicEv_2 = onClinicEvent("radiology:xray-updated", () => { handleScanBound(); });

		return () => {
			cancelled = true;
			activeController?.abort();
			unsubClinicEv_0();
			unsubClinicEv_1();
			unsubClinicEv_2();
		};
	}, [effectiveTargetPatientId, visitPatientId]);

	// Inter-tab synchronization with standalone / pop-out CBCT Studio (Zero-Manual-F5)
	useEffect(() => {
		const handleInsertProtocolText = (text: string) => {
			if (!text) return;
			if (props?.onInsertToProtocol) {
				props.onInsertToProtocol(text);
			} else {
				try {
					emitClinicEvent("soap:apply-protocol", {
								soap: {
									treatmentDescription: text,
								},
								mode: "smart_append",
							});
				} catch (err) {
					clientLogger.debug("Failed to dispatch protocol text from CBCT sync", err, {
						module: "useVisitDiagnosticsTab",
					});
				}
			}
		};

		const unsubscribe = subscribeCbctSyncEvents((event) => {
			if (!event) return;
			const currentTargetPatientId = effectiveTargetPatientId ?? visitPatientId;
			if (event.patientId && currentTargetPatientId && event.patientId !== currentTargetPatientId) {
				return;
			}

			if (event.type === "IMPLANT_PLACED") {
				const payload = event.payload as {
					toothFdi?: string | number;
					brand?: string;
					diameterMm?: number;
					lengthMm?: number;
					nerveSafetyMarginMm?: number;
					boneQuality?: string;
					summaryText?: string;
				};
				const summary =
					payload?.summaryText ||
					`[КЛКТ Имплантация] Зуб ${payload?.toothFdi}: ${payload?.brand || "Имплантат"} Ø${payload?.diameterMm || "?"}×${payload?.lengthMm || "?"}мм. Безопасный отступ: ${payload?.nerveSafetyMarginMm ?? "?"}мм. Кость: ${payload?.boneQuality ?? "Misch"}.`;
				handleInsertProtocolText(summary);
				showToast(`Имплантат зуба ${payload?.toothFdi || ""} добавлен в протокол`, "success");
			} else if (event.type === "CALIPER_MEASURED") {
				const payload = event.payload as {
					toothFdi?: string | number;
					ridgeWidthMm?: number;
					crestHeightMm?: number;
					boneDensityHU?: number;
				};
				const note = `[КЛКТ Замер] Зуб ${payload?.toothFdi ?? "гребень"}: ширина ${payload?.ridgeWidthMm} мм, высота ${payload?.crestHeightMm} мм, плотность ${payload?.boneDensityHU ?? "—"} HU.`;
				handleInsertProtocolText(note);
				showToast("Замер гребня перенесен в протокол приёма", "info");
			} else if (event.type === "STUDIO_SNAPSHOT_SAVED") {
				const payload = event.payload as { protocolNote?: string };
				if (payload?.protocolNote) {
					handleInsertProtocolText(payload.protocolNote);
				}
				showToast("Снимок КЛКТ зафиксирован в приёме", "success");
			}
		});

		return () => {
			unsubscribe();
		};
	}, [effectiveTargetPatientId, visitPatientId, props?.onInsertToProtocol]);

	const patientStudies: DiagnosticStudy[] = React.useMemo(() => {
		const rawImaging = ctx?.dashboard?.imagingStudies;
		const all: DiagnosticStudy[] =
			Array.isArray(rawImaging) && rawImaging.length > 0
				? (rawImaging as DiagnosticStudy[])
				: liveStudies;
		const targetId = effectiveTargetPatientId ?? visitPatientId;
		const filtered = targetId ? all.filter((s: DiagnosticStudy) => String(s?.patientId) === String(targetId)) : [];
		if (filtered.length > 0) return filtered;
		if (isDemoShowcaseMode() || isDemoPatientId(targetId)) {
			return [
				{
					id: `demo-visit-rvg-16-${targetId || "demo"}`,
					patientId: targetId || undefined,
					title: "Прицельный снимок зуба 1.6",
					kind: "periapical",
					toothCode: "16",
					previewUrl: "/radiology/sample_rvg_tooth16.jpg",
					viewerUrl: "/radiology/sample_rvg_tooth16.jpg",
					capturedAt: new Date().toISOString(),
					effectiveDoseMicrosv: 2,
					status: "available",
				},
				{
					id: `demo-visit-rvg-36-${targetId || "demo"}`,
					patientId: targetId || undefined,
					title: "Прицельный снимок зуба 3.6 (периапикальный)",
					kind: "periapical",
					toothCode: "36",
					previewUrl: "/radiology/sample_rvg_tooth36_periapical.jpg",
					viewerUrl: "/radiology/sample_rvg_tooth36_periapical.jpg",
					capturedAt: new Date(Date.now() - 86400000).toISOString(),
					effectiveDoseMicrosv: 3,
					status: "available",
				},
				{
					id: `demo-visit-cbct-${targetId || "demo"}`,
					patientId: targetId || undefined,
					title: "3D КЛКТ срез верхней челюсти",
					kind: "cbct",
					toothCode: "16",
					previewUrl: "/radiology/sample_rvg_pathology.jpg",
					viewerUrl: "/radiology/kavo_op300_cbct_slice.dcm",
					capturedAt: new Date(Date.now() - 86400000 * 7).toISOString(),
					effectiveDoseMicrosv: 35,
					status: "available",
				},
				{
					id: `demo-visit-trg-${targetId || "demo"}`,
					patientId: targetId || undefined,
					title: "ТРГ боковая цефалограмма",
					kind: "cephalometric",
					toothCode: null,
					previewUrl: "/radiology/sample_trg_cephalogram.jpg",
					viewerUrl: "/radiology/sample_trg_cephalogram.jpg",
					capturedAt: new Date(Date.now() - 86400000 * 14).toISOString(),
					effectiveDoseMicrosv: 12,
					status: "available",
				},
			];
		}
		return [];
	}, [ctx?.dashboard?.imagingStudies, effectiveTargetPatientId, visitPatientId, liveStudies]);

	return {
		ctx,
		dashboard,
		activePatient,
		visitPatientId,
		visitPatientName,
		selectedPatientName,
		effectiveTargetPatientId,
		target,
		setSelectedPatientId,
		diagnosticMode,
		setDiagnosticMode,
		photoAttachments,
		setPhotoAttachments,
		initialToothNumber,
		selectedToothForPhoto,
		setSelectedToothForPhoto,
		selectedPhotoType,
		setSelectedPhotoType,
		photoComment,
		setPhotoComment,
		handleAddPhoto,
		handleRemovePhoto,
		patientStudies,
		isAdvancedDiagnosticsOpen,
		setIsAdvancedDiagnosticsOpen,
		cbctMenuRef,
		// Modal states
		isCephModalOpen,
		setIsCephModalOpen,
		isRadiologyModalOpen,
		setIsRadiologyModalOpen,
		isReportStudioModalOpen,
		setIsReportStudioModalOpen,
		isPhotoProtocolModalOpen,
		setIsPhotoProtocolModalOpen,
		isCtSelectorModalOpen,
		setIsCtSelectorModalOpen,
		isDirectRvgModalOpen,
		setIsDirectRvgModalOpen,
		isDicomViewerModalOpen,
		setIsDicomViewerModalOpen,
		isComparisonModalOpen,
		setIsComparisonModalOpen,
		selectedDicomImageSrc,
		setSelectedDicomImageSrc,
		selected3DScanModelUrl,
		setSelected3DScanModelUrl,
		selected3DScanTitle,
		setSelected3DScanTitle,
		selectedStudy,
		setSelectedStudy,
		isHotFolderModalOpen,
		setIsHotFolderModalOpen,
	};
}
