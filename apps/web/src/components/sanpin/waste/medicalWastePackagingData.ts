import type { MedicalWastePackagingDefinition, MedicalWastePackagingTypeId } from "./medicalWasteTypes.js";

export const SANPIN_WASTE_PACKAGING_TYPES: readonly MedicalWastePackagingDefinition[] = [
	{
		id: "white_bag",
		nameRu: "Пакет полиэтиленовый белый (Класс А)",
		wasteClass: "class_A",
		isPunctureProof: false,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.05,
		maxCapacityLiters: 30,
		colorRu: "Белый",
	},
	{
		id: "white_bin",
		nameRu: "Бак многоразовый белый с педалью (Класс А)",
		wasteClass: "class_A",
		isPunctureProof: true,
		isHermeticSealed: false,
		defaultTareWeightKg: 1.2,
		maxCapacityLiters: 50,
		colorRu: "Белый",
	},
	{
		id: "yellow_bag",
		nameRu: "Пакет полиэтиленовый желтый плотный с затяжкой (Класс Б)",
		wasteClass: "class_B",
		isPunctureProof: false,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.08,
		maxCapacityLiters: 30,
		colorRu: "Желтый",
	},
	{
		id: "yellow_puncture_proof_container",
		nameRu: "Контейнер непрокалываемый желтый с герметичной крышкой (Класс Б)",
		wasteClass: "class_B",
		isPunctureProof: true,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.25,
		maxCapacityLiters: 5,
		colorRu: "Желтый",
	},
	{
		id: "yellow_sharps_box_needle_remover",
		nameRu: "Емкость-контейнер для острого инструментария с иглосъемником (Класс Б)",
		wasteClass: "class_B",
		isPunctureProof: true,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.18,
		maxCapacityLiters: 3,
		colorRu: "Желтый",
	},
	{
		id: "red_bag",
		nameRu: "Пакет полиэтиленовый красный плотный (Класс В)",
		wasteClass: "class_V",
		isPunctureProof: false,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.08,
		maxCapacityLiters: 30,
		colorRu: "Красный",
	},
	{
		id: "red_puncture_proof_container",
		nameRu: "Контейнер красный непрокалываемый с иглосъемником (Класс В)",
		wasteClass: "class_V",
		isPunctureProof: true,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.22,
		maxCapacityLiters: 3,
		colorRu: "Красный",
	},
	{
		id: "black_container_mercury",
		nameRu: "Спецконтейнер герметичный для амальгамы и ртути (Класс Г)",
		wasteClass: "class_G",
		isPunctureProof: true,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.45,
		maxCapacityLiters: 2,
		colorRu: "Черный",
	},
	{
		id: "black_bag_g",
		nameRu: "Пакет специальный черный плотный (Класс Г)",
		wasteClass: "class_G",
		isPunctureProof: false,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.08,
		maxCapacityLiters: 30,
		colorRu: "Черный",
	},
	{
		id: "marked_container_class_g",
		nameRu: "Маркированная тара для токсикологических отходов (Класс Г)",
		wasteClass: "class_G",
		isPunctureProof: true,
		isHermeticSealed: true,
		defaultTareWeightKg: 0.5,
		maxCapacityLiters: 15,
		colorRu: "Маркированная тара (Класс Г)",
	},
];

export function getMedicalWastePackaging(id: MedicalWastePackagingTypeId): MedicalWastePackagingDefinition {
	const found =
		SANPIN_WASTE_PACKAGING_TYPES.find((p) => p.id === id) ??
		SANPIN_WASTE_PACKAGING_TYPES[2] ??
		SANPIN_WASTE_PACKAGING_TYPES[0];
	if (!found) {
		throw new Error("SANPIN_WASTE_PACKAGING_TYPES must not be empty");
	}
	return found;
}
