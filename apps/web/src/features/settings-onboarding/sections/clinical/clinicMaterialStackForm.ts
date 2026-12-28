import {
	clinicMaterialStackSchema,
	type ClinicMaterialStack,
} from "@dental/shared/settings";

export const MATERIAL_STACK_FIELD_MAX_LENGTH = 120;
export const MATERIAL_STACK_NOTES_MAX_LENGTH = 200;

export interface ClinicMaterialStackDraft {
	readonly implantEconomy: string;
	readonly implantOptimum: string;
	readonly implantPremium: string;
	readonly sutures: string;
	readonly boneGraft: string;
	readonly barrierMembrane: string;
	readonly composite: string;
	readonly adhesive: string;
	readonly anesthesia: string;
	readonly ceramicsLab: string;
	readonly endoFilesAndSealer: string;
	readonly hygieneMethod: string;
	readonly customNotes: string;
}

export type ClinicMaterialStackFieldKey = keyof ClinicMaterialStackDraft;

export interface MaterialStackFieldDescriptor {
	readonly key: ClinicMaterialStackFieldKey;
	readonly label: string;
	readonly placeholder: string;
	readonly maxLength: number;
	readonly multiline?: boolean | undefined;
	readonly fullWidth?: boolean | undefined;
}

export const EMPTY_MATERIAL_STACK_DRAFT: ClinicMaterialStackDraft = {
	implantEconomy: "",
	implantOptimum: "",
	implantPremium: "",
	sutures: "",
	boneGraft: "",
	barrierMembrane: "",
	composite: "",
	adhesive: "",
	anesthesia: "",
	ceramicsLab: "",
	endoFilesAndSealer: "",
	hygieneMethod: "",
	customNotes: "",
};

export const IMPLANT_TIER_FIELDS: readonly MaterialStackFieldDescriptor[] = [
	{
		key: "implantEconomy",
		label: "Эконом",
		placeholder: "Титановый, базовый",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "implantOptimum",
		label: "Оптимум",
		placeholder: "Коническое соединение",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "implantPremium",
		label: "Премиум",
		placeholder: "Гидрофильный титан",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
];

export const EXTRA_MATERIAL_FIELDS: readonly MaterialStackFieldDescriptor[] = [
	{
		key: "sutures",
		label: "Шовный материал",
		placeholder: "Монофиламент 4-0",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "boneGraft",
		label: "Остеоматериал",
		placeholder: "Гранулы для остеопластики",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "barrierMembrane",
		label: "Барьерная мембрана",
		placeholder: "Коллагеновая резорбируемая",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "composite",
		label: "Композит",
		placeholder: "Светоотверждаемый нанокомпозит",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "adhesive",
		label: "Адгезив",
		placeholder: "Универсальный бонд",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "anesthesia",
		label: "Анестезия",
		placeholder: "Артикаин 4%, 1:200 000",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "ceramicsLab",
		label: "Керамика и лаборатория",
		placeholder: "Диоксид циркония, лаборатория",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "endoFilesAndSealer",
		label: "Файлы и силер",
		placeholder: "Машинные файлы и силер",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
	},
	{
		key: "hygieneMethod",
		label: "Профессиональная гигиена",
		placeholder: "Ультразвук и полировка",
		maxLength: MATERIAL_STACK_FIELD_MAX_LENGTH,
		fullWidth: true,
	},
	{
		key: "customNotes",
		label: "Примечание",
		placeholder: "Заметки по материалам для ассистента",
		maxLength: MATERIAL_STACK_NOTES_MAX_LENGTH,
		multiline: true,
		fullWidth: true,
	},
];

// Соответствует серверному правилу PUT /api/settings/v2/batch (resolvedAndBatchRoutes.ts):
// settings.write || system.it_admin.
const MATERIAL_STACK_WRITE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"system_admin",
	"head_doctor",
]);

export function canWriteClinicMaterialStack(
	role: string | null | undefined,
): boolean {
	if (!role) return false;
	return MATERIAL_STACK_WRITE_ROLES.has(role.trim().toLowerCase());
}

export interface ParsedMaterialStackState {
	readonly draft: ClinicMaterialStackDraft;
	readonly catalogSkuIds: readonly string[];
	readonly wasCorrupt: boolean;
}

function safeText(raw: string | null | undefined): string {
	return typeof raw === "string" ? raw : "";
}

export function draftFromClinicMaterialStack(
	rawValue: unknown,
): ParsedMaterialStackState {
	if (rawValue === null || rawValue === undefined) {
		return {
			draft: EMPTY_MATERIAL_STACK_DRAFT,
			catalogSkuIds: [],
			wasCorrupt: false,
		};
	}
	const parsed = clinicMaterialStackSchema.safeParse(rawValue);
	if (!parsed.success) {
		return {
			draft: EMPTY_MATERIAL_STACK_DRAFT,
			catalogSkuIds: [],
			wasCorrupt: true,
		};
	}
	const data = parsed.data;
	return {
		draft: {
			implantEconomy: safeText(data.implants?.economy),
			implantOptimum: safeText(data.implants?.optimum),
			implantPremium: safeText(data.implants?.premium),
			sutures: safeText(data.sutures),
			boneGraft: safeText(data.boneGraft),
			barrierMembrane: safeText(data.barrierMembrane),
			composite: safeText(data.composite),
			adhesive: safeText(data.adhesive),
			anesthesia: safeText(data.anesthesia),
			ceramicsLab: safeText(data.ceramicsLab),
			endoFilesAndSealer: safeText(data.endoFilesAndSealer),
			hygieneMethod: safeText(data.hygieneMethod),
			customNotes: safeText(data.customNotes),
		},
		catalogSkuIds: data.implants?.catalogSkuIds ?? [],
		wasCorrupt: false,
	};
}

function trimOptional(value: string): string | undefined {
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function buildClinicMaterialStackPayload(
	draft: ClinicMaterialStackDraft,
	catalogSkuIds: readonly string[] = [],
): ClinicMaterialStack {
	const economy = trimOptional(draft.implantEconomy);
	const optimum = trimOptional(draft.implantOptimum);
	const premium = trimOptional(draft.implantPremium);
	const cleanedSkuIds = Array.from(
		new Set(catalogSkuIds.map((id) => id.trim()).filter((id) => id.length > 0)),
	);

	const hasImplants =
		economy !== undefined ||
		optimum !== undefined ||
		premium !== undefined ||
		cleanedSkuIds.length > 0;

	const sutures = trimOptional(draft.sutures);
	const boneGraft = trimOptional(draft.boneGraft);
	const barrierMembrane = trimOptional(draft.barrierMembrane);
	const composite = trimOptional(draft.composite);
	const adhesive = trimOptional(draft.adhesive);
	const anesthesia = trimOptional(draft.anesthesia);
	const ceramicsLab = trimOptional(draft.ceramicsLab);
	const endoFilesAndSealer = trimOptional(draft.endoFilesAndSealer);
	const hygieneMethod = trimOptional(draft.hygieneMethod);
	const customNotes = trimOptional(draft.customNotes);

	return {
		...(hasImplants
			? {
					implants: {
						...(economy !== undefined ? { economy } : {}),
						...(optimum !== undefined ? { optimum } : {}),
						...(premium !== undefined ? { premium } : {}),
						...(cleanedSkuIds.length > 0 ? { catalogSkuIds: cleanedSkuIds } : {}),
					},
				}
			: {}),
		...(sutures !== undefined ? { sutures } : {}),
		...(boneGraft !== undefined ? { boneGraft } : {}),
		...(barrierMembrane !== undefined ? { barrierMembrane } : {}),
		...(composite !== undefined ? { composite } : {}),
		...(adhesive !== undefined ? { adhesive } : {}),
		...(anesthesia !== undefined ? { anesthesia } : {}),
		...(ceramicsLab !== undefined ? { ceramicsLab } : {}),
		...(endoFilesAndSealer !== undefined ? { endoFilesAndSealer } : {}),
		...(hygieneMethod !== undefined ? { hygieneMethod } : {}),
		...(customNotes !== undefined ? { customNotes } : {}),
	};
}

export function validateMaterialStackDraft(
	draft: ClinicMaterialStackDraft,
): Readonly<Partial<Record<ClinicMaterialStackFieldKey, string>>> {
	const errors: Partial<Record<ClinicMaterialStackFieldKey, string>> = {};
	for (const field of IMPLANT_TIER_FIELDS) {
		const trimmed = draft[field.key].trim();
		if (trimmed.length > field.maxLength) {
			errors[field.key] = `Сократите текст до ${field.maxLength} символов.`;
		}
	}
	for (const field of EXTRA_MATERIAL_FIELDS) {
		const trimmed = draft[field.key].trim();
		if (trimmed.length > field.maxLength) {
			errors[field.key] = `Сократите текст до ${field.maxLength} символов.`;
		}
	}
	return errors;
}

export function countFilledExtraMaterialFields(
	draft: ClinicMaterialStackDraft,
): number {
	let count = 0;
	for (const field of EXTRA_MATERIAL_FIELDS) {
		if (draft[field.key].trim().length > 0) count += 1;
	}
	return count;
}

export function hasAnyMaterialStackDraftValue(
	draft: ClinicMaterialStackDraft,
): boolean {
	for (const field of IMPLANT_TIER_FIELDS) {
		if (draft[field.key].trim().length > 0) return true;
	}
	return countFilledExtraMaterialFields(draft) > 0;
}

export function areMaterialStackDraftsEqual(
	a: ClinicMaterialStackDraft,
	b: ClinicMaterialStackDraft,
): boolean {
	return (
		a.implantEconomy === b.implantEconomy &&
		a.implantOptimum === b.implantOptimum &&
		a.implantPremium === b.implantPremium &&
		a.sutures === b.sutures &&
		a.boneGraft === b.boneGraft &&
		a.barrierMembrane === b.barrierMembrane &&
		a.composite === b.composite &&
		a.adhesive === b.adhesive &&
		a.anesthesia === b.anesthesia &&
		a.ceramicsLab === b.ceramicsLab &&
		a.endoFilesAndSealer === b.endoFilesAndSealer &&
		a.hygieneMethod === b.hygieneMethod &&
		a.customNotes === b.customNotes
	);
}
