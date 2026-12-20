import { useEffect, useState } from "react";
import { showToast } from "../../GlobalToast";
import { duplicateChairData, submitChairData } from "./quickAddChairApi";
import type {
	ChairArchetypePreset,
	QuickAddChairData,
	QuickAddChairModalProps,
} from "./types";

export function resolveQuickAddChairDefaults(
	existingChairsCount: number,
	initialData?: QuickAddChairData | null,
): { isEditMode: boolean; defaultChairName: string; defaultRoomName: string } {
	const safeCount = Number.isFinite(existingChairsCount) && existingChairsCount > 0 ? Math.floor(existingChairsCount) : 0;
	const isEditMode = Boolean(initialData?.id);
	const defaultChairName = isEditMode
		? initialData?.name || `Кресло ${safeCount + 1}`
		: `Кресло ${safeCount + 1}`;
	const defaultRoomName = isEditMode
		? initialData?.room || `Кабинет ${safeCount + 1}`
		: `Кабинет ${safeCount + 1}`;
	return { isEditMode, defaultChairName, defaultRoomName };
}

export function buildQuickAddChairPayload(input: {
	chairName: string;
	roomNumber: string;
	defaultChairName: string;
	defaultRoomName: string;
	selectedSpecialty: string;
	selectedColor: string;
	isActive: boolean;
	defaultDoctorId: string;
	branchId: string;
	initialData?: QuickAddChairData | null | undefined;
}): { finalName: string; finalRoom: string; payload: QuickAddChairData } {
	const finalName = input.chairName.trim() || input.defaultChairName;
	const finalRoom = input.roomNumber.trim() || input.defaultRoomName;
	const payload: QuickAddChairData = {
		...(input.initialData?.id ? { id: input.initialData.id } : {}),
		name: finalName,
		room: finalRoom,
		specialization: input.selectedSpecialty,
		color: input.selectedColor,
		isActive: input.isActive,
		defaultDoctorId: input.defaultDoctorId.trim() || null,
		...(input.branchId ? { branchId: input.branchId } : {}),
	};
	return { finalName, finalRoom, payload };
}

export function useQuickAddChairForm(props: QuickAddChairModalProps) {
	const {
		isOpen,
		onClose,
		existingChairsCount = 0,
		onAddChair,
		initialData,
		onUpdateChair,
	} = props;
	const { isEditMode, defaultChairName, defaultRoomName } = resolveQuickAddChairDefaults(
		existingChairsCount,
		initialData,
	);

	const [chairName, setChairName] = useState("");
	const [roomNumber, setRoomNumber] = useState("");
	const [selectedSpecialty, setSelectedSpecialty] = useState<string>("therapist");
	const [selectedColor, setSelectedColor] = useState<string>("#0d9488");
	const [selectedArchetypeId, setSelectedArchetypeId] = useState<string | null>(null);
	const [isActive, setIsActive] = useState<boolean>(true);
	const [branchId, setBranchId] = useState<string>("");
	const [defaultDoctorId, setDefaultDoctorId] = useState<string>("");
	const [isSubmitting, setIsSubmitting] = useState(false);

	const handleSelectArchetype = (archetype: ChairArchetypePreset) => {
		setSelectedArchetypeId(archetype.id);
		setSelectedSpecialty(archetype.specialty);
		setSelectedColor(archetype.colorHex);
		const chairNumber = existingChairsCount + 1;
		setChairName(`Кресло ${chairNumber}`);
		if (!roomNumber) setRoomNumber(`Кабинет ${chairNumber}`);
		showToast(`Применен архетип «${archetype.label}» (${archetype.colorHex})`, "info", 2500);
	};

	useEffect(() => {
		if (isOpen) {
			setSelectedArchetypeId(null);
			if (initialData) {
				setChairName(initialData.name || "");
				setRoomNumber(initialData.room || "");
				setSelectedSpecialty(initialData.specialization || "therapist");
				setSelectedColor(initialData.color || "#0d9488");
				setIsActive(initialData.isActive !== false);
				setBranchId(initialData.branchId || "");
				setDefaultDoctorId(initialData.defaultDoctorId || "");
			} else {
				setChairName("");
				setRoomNumber("");
				setSelectedSpecialty("therapist");
				setSelectedColor("#0d9488");
				setIsActive(true);
				setBranchId("");
				setDefaultDoctorId("");
			}
			setIsSubmitting(false);
		}
	}, [isOpen, initialData]);

	const handleSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		if (isSubmitting) return;
		const { finalName, finalRoom, payload } = buildQuickAddChairPayload({
			chairName,
			roomNumber,
			defaultChairName,
			defaultRoomName,
			selectedSpecialty,
			selectedColor,
			isActive,
			defaultDoctorId,
			branchId,
			initialData,
		});

		if (!chairName.trim() && !isEditMode) {
			showToast(`Название не указано. Создано «${finalName}» (${finalRoom})`, "info", 4000);
		}

		setIsSubmitting(true);
		try {
			await submitChairData({ isEditMode, finalName, payload, initialData, onUpdateChair, onAddChair, onClose });
			setChairName("");
			setRoomNumber("");
		} catch {
			onClose();
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleDuplicate = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		try {
			await duplicateChairData({
				baseName: chairName.trim() || defaultChairName,
				roomNumber,
				defaultRoomName,
				selectedSpecialty,
				selectedColor,
				isActive,
				defaultDoctorId,
				branchId,
				onAddChair,
				onClose,
			});
		} finally {
			setIsSubmitting(false);
		}
	};

	return {
		isEditMode, defaultChairName, defaultRoomName,
		chairName, setChairName, roomNumber, setRoomNumber,
		selectedSpecialty, setSelectedSpecialty, selectedColor, setSelectedColor,
		selectedArchetypeId, setSelectedArchetypeId, isActive, setIsActive,
		branchId, setBranchId, defaultDoctorId, setDefaultDoctorId,
		isSubmitting, handleSelectArchetype, handleSubmit, handleDuplicate,
	};
}
