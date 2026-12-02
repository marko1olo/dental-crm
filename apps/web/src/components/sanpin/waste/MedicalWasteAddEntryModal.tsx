import type {
	CreateMedicalWasteLogDto,
	MedicalWasteClass,
	MedicalWasteDisinfectionMethod,
	MedicalWasteOperationType,
	MedicalWastePackageType,
} from "@dental/shared";
import React, { useState } from "react";
import { DenteButton, ResponsiveModalSurface } from "../../ui/index.js";
import { MedicalWasteClassFields } from "./MedicalWasteClassFields";
import { MedicalWastePackagingFields } from "./MedicalWastePackagingFields";
import { submitMedicalWasteEntry } from "./wasteSubmitHelper";

interface MedicalWasteAddEntryModalProps {
	isOpen: boolean;
	onClose: () => void;
	onSuccess: () => void;
}

export function MedicalWasteAddEntryModal({ isOpen, onClose, onSuccess }: MedicalWasteAddEntryModalProps) {
	const [opType, setOpType] = useState<MedicalWasteOperationType>("accumulation");
	const [wasteClass, setWasteClass] = useState<MedicalWasteClass>("class_B");
	const [desc, setDesc] = useState("Использованные ватные валики, салфетки, перчатки, карпулы, удаленные зубы");
	const [pkgType, setPkgType] = useState<MedicalWastePackageType>("yellow_bag");
	const [pkgCount, setPkgCount] = useState<number>(2);
	const [weightKg, setWeightKg] = useState<number>(2.45);
	const [disinfection, setDisinfection] = useState<MedicalWasteDisinfectionMethod>("chemical_soaking");
	const [disposalCompany, setDisposalCompany] = useState("ООО «ЭкоМедУтилизация»");
	const [actNo, setActNo] = useState("АКТ-ВЫВОЗ-182");
	const [submitting, setSubmitting] = useState(false);

	if (!isOpen) return null;

	const handleWasteClassChange = (c: MedicalWasteClass) => {
		setWasteClass(c);
		if (c === "class_B") {
			setPkgType("yellow_bag");
			setDesc("Использованные ватные валики, салфетки, перчатки, карпулы, удаленные зубы");
		} else if (c === "class_A") {
			setPkgType("white_bag");
			setDesc("Упаковочные коробки, бумага, бытовой мусор");
		} else if (c === "class_G") {
			setPkgType("hazard_g_container");
			setDesc("Отработанные ртутные бактерицидные лампы / просроченные медикаменты");
		}
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setSubmitting(true);
		const payload: CreateMedicalWasteLogDto = {
			operationType: opType,
			logDate: new Date().toISOString(),
			wasteClass,
			wasteDescription: desc,
			packageType: pkgType,
			packageCount: Number(pkgCount),
			weightKg: Number(weightKg),
			disinfectionMethod: disinfection,
			disposalCompany: opType === "transfer_to_disposal_company" ? disposalCompany : undefined,
			transferActNumber: opType === "transfer_to_disposal_company" ? actNo : undefined,
		};
		const ok = await submitMedicalWasteEntry(payload);
		setSubmitting(false);
		if (ok) {
			onSuccess();
			onClose();
		}
	};

	return (
		<ResponsiveModalSurface
			open
			onClose={onClose}
			title="Регистрация медицинских отходов"
			size="md"
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton type="button" variant="secondary" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form="medical-waste-add-entry-form"
						variant="primary"
						loading={submitting}
					>
						Зафиксировать в журнале
					</DenteButton>
				</div>
			}
		>
			<form id="medical-waste-add-entry-form" onSubmit={handleSubmit} className="space-y-4">
				<MedicalWasteClassFields formOpType={opType} setFormOpType={setOpType} formWasteClass={wasteClass} onWasteClassChange={handleWasteClassChange} formDescription={desc} setFormDescription={setDesc} />
				<MedicalWastePackagingFields formOpType={opType} formPackageType={pkgType} setFormPackageType={setPkgType} formPackageCount={pkgCount} setFormPackageCount={setPkgCount} formWeightKg={weightKg} setFormWeightKg={setWeightKg} formDisinfection={disinfection} setFormDisinfection={setDisinfection} formDisposalCompany={disposalCompany} setFormDisposalCompany={setDisposalCompany} formActNo={actNo} setFormActNo={setActNo} />
			</form>
		</ResponsiveModalSurface>
	);
}
