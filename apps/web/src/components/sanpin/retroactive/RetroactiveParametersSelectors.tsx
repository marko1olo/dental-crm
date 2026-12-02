import React from "react";
import { Plus } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui/index.js";
import { AUTOCLAVE_REGIME_PRESETS } from "../retroactiveSanpinEngine";

type AutoclaveRegimeId = "steam_134_5min" | "steam_134_20min" | "steam_121_20min" | "dry_heat_180_60min";

function isAutoclaveRegimeId(val: string): val is AutoclaveRegimeId {
	return (
		val === "steam_134_5min" ||
		val === "steam_134_20min" ||
		val === "steam_121_20min" ||
		val === "dry_heat_180_60min"
	);
}

export interface RetroactiveParametersSelectorsProps {
	readonly nurseFullName: string;
	readonly setNurseFullName: (n: string) => void;
	readonly sterilizerModel: string;
	readonly setSterilizerModel: (m: string) => void;
	readonly availableSterilizers: Array<{ id: string; label: string; modelName: string }>;
	readonly onOpenEquipmentModal: () => void;
	readonly autoclaveRegimeId: AutoclaveRegimeId;
	readonly setAutoclaveRegimeId: (r: AutoclaveRegimeId) => void;
}

export function RetroactiveParametersSelectors({
	nurseFullName,
	setNurseFullName,
	sterilizerModel,
	setSterilizerModel,
	availableSterilizers,
	onOpenEquipmentModal,
	autoclaveRegimeId,
	setAutoclaveRegimeId,
}: RetroactiveParametersSelectorsProps) {
	return (
		<>
			<DenteSelect
				label="Дежурная медсестра ЦСО (ФИО)"
				value={nurseFullName}
				onChange={setNurseFullName}
				options={[
					{ value: "Медсестра ЦСО", label: "Медсестра ЦСО" },
					{ value: "Главная медсестра", label: "Главная медсестра" },
					{ value: "Оператор стерилизационной", label: "Оператор стерилизационной" },
					{ value: "Ассистент стоматолога", label: "Ассистент стоматолога" },
				]}
			/>

			<div className="sanpin-form-group">
				<div className="flex justify-between items-center mb-1">
					<label className="sanpin-form-label font-semibold m-0">
						Аппарат стерилизатора клиники:
					</label>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onOpenEquipmentModal}
						leftIcon={<Plus className="w-3.5 h-3.5" />}
						className="text-[var(--primary)]"
					>
						Добавить аппарат
					</DenteButton>
				</div>
				<DenteSelect
					value={sterilizerModel}
					onChange={setSterilizerModel}
					options={availableSterilizers.map((s) => ({
						value: s.modelName,
						label: s.label,
					}))}
				/>
			</div>

			<DenteSelect
				label="Режим автоклавирования"
				value={autoclaveRegimeId}
				onChange={(val) => {
					if (isAutoclaveRegimeId(val)) {
						setAutoclaveRegimeId(val);
					}
				}}
				options={AUTOCLAVE_REGIME_PRESETS.map((r) => ({
					value: r.id,
					label: r.nameRu,
				}))}
			/>
		</>
	);
}
