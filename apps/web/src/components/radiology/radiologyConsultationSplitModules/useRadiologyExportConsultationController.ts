/**
 * DENTE CRM — Radiology Consultation Split: Export & Consilium Protocol Controller
 * Subcontroller for composite comparison snapshots, consilium notes, and Form 043/u protocol export.
 * Strictly <= 500 lines (Mandate 8b, 8e, 8k, 8n).
 */

import { useCallback, useState } from "react";
import { useAppStore } from "../../../store/appStore.js";
import { applyRadiologyProtocolToForm043 } from "../radiologyProtocols.js";
import { showToast } from "../../GlobalToast.js";
import {
	type ViewportState,
	captureCompositeSnapshot,
} from "../consultationCanvasRenderers.js";
import type { ConsultationSplitMode } from "../ConsultationTopToolbar.js";
import type {
	ConsultationParticipant,
	ConsultationNoteItem,
} from "./types.js";
import { getDefaultConsultationParticipants } from "./consultationConstants.js";
import {
	buildForm043ConsultationStatement,
	formatConsultationTimestamp,
} from "./consultationUtils.js";
import { createInitialConsiliumNotes } from "./consultationInitialState.js";

export interface UseRadiologyExportConsultationControllerProps {
	readonly leftCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly rightCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly leftViewport: ViewportState;
	readonly rightViewport: ViewportState;
	readonly splitMode: ConsultationSplitMode;
	readonly patientName?: string | undefined;
	readonly patientCardNumber?: string | undefined;
	readonly activeToothFdi?: string | number | undefined;
	readonly onInsertProtocol?: ((note: string) => void) | undefined;
	readonly onSaveSnapshot?: ((dataUrl: string) => void) | undefined;
}

export function buildConsiliumNoteItem(
	text: string,
	activeToothFdi?: string | number | undefined,
	nowMs: number = Date.now(),
): ConsultationNoteItem {
	const trimmedTooth =
		activeToothFdi !== undefined && String(activeToothFdi).trim() !== ""
			? String(activeToothFdi).trim()
			: undefined;
	const authorName = useAppStore.getState().activeDoctorName?.trim() || "";
	return {
		id: `note-${nowMs}`,
		authorRole: "surgeon",
		authorName,
		text: text.trim(),
		timestamp: formatConsultationTimestamp(new Date(nowMs)),
		...(trimmedTooth ? { targetTooth: trimmedTooth } : {}),
	};
}

export function useRadiologyExportConsultationController({
	leftCanvasRef,
	rightCanvasRef,
	leftViewport,
	rightViewport,
	splitMode,
	patientName = "",
	patientCardNumber = "",
	activeToothFdi,
	onInsertProtocol,
	onSaveSnapshot,
}: UseRadiologyExportConsultationControllerProps) {
	// Consilium participants state
	const [participants, setParticipants] = useState<readonly ConsultationParticipant[]>(
		() => getDefaultConsultationParticipants(),
	);
	const [isParticipantsBarOpen, setIsParticipantsBarOpen] = useState<boolean>(false);

	// Consilium notes & treatment protocol
	const [notes, setNotes] = useState<readonly ConsultationNoteItem[]>(() =>
		createInitialConsiliumNotes(activeToothFdi),
	);
	const [isNotesPanelOpen, setIsNotesPanelOpen] = useState<boolean>(false);

	// Snapshot (Camera) Action — Captures composite comparison card
	const handleTakeSnapshot = useCallback(() => {
		const snapshotDataUrl = captureCompositeSnapshot({
			leftCanvas: leftCanvasRef.current,
			rightCanvas: rightCanvasRef.current,
			leftTitle: leftViewport.title,
			rightTitle: rightViewport.title,
			patientName,
			patientCardNumber,
		});

		if (snapshotDataUrl) {
			if (onSaveSnapshot) {
				onSaveSnapshot(snapshotDataUrl);
			}
			showToast("Снимок консультации сохранён в карту пациента", "success");
		} else {
			showToast("Не удалось сформировать снимок экрана", "error");
		}
	}, [leftCanvasRef, rightCanvasRef, leftViewport.title, rightViewport.title, patientName, patientCardNumber, onSaveSnapshot]);

	// 1-Click Form 043/u Consultation Protocol Injection
	const handleInsertConsultationNote = useCallback(() => {
		const isAtlas = splitMode === "atlas";
		const targetTooth = leftViewport.toothCode || activeToothFdi;
		const note = buildForm043ConsultationStatement({
			isAtlas,
			targetTooth,
			leftTitle: leftViewport.title,
			leftSubtitle: leftViewport.subtitle,
			rightTitle: rightViewport.title,
			rightSubtitle: rightViewport.subtitle,
		});

		applyRadiologyProtocolToForm043({
			protocol: note,
			options: {
				toothFdi:
					leftViewport.toothCode || activeToothFdi
						? String(leftViewport.toothCode || activeToothFdi)
						: undefined,
				modalityLabel: isAtlas ? "Консультация (Атлас)" : "Сплит «До / После»",
			},
			onInsertToProtocol: onInsertProtocol,
			showNotification: true,
			copyToClipboard: true,
		});
	}, [splitMode, leftViewport.toothCode, leftViewport.title, leftViewport.subtitle, rightViewport.title, rightViewport.subtitle, activeToothFdi, onInsertProtocol]);

	// Add note to consilium log
	const handleAddNote = useCallback(
		(text: string) => {
			if (!text.trim()) return;
			const newNote = buildConsiliumNoteItem(text, activeToothFdi);
			setNotes((prev) => [...prev, newNote]);
			showToast("Заметка консилиума добавлена", "success");
		},
		[activeToothFdi],
	);

	return {
		participants,
		setParticipants,
		isParticipantsBarOpen,
		setIsParticipantsBarOpen,
		notes,
		setNotes,
		isNotesPanelOpen,
		setIsNotesPanelOpen,
		handleTakeSnapshot,
		handleInsertConsultationNote,
		handleAddNote,
	};
}
