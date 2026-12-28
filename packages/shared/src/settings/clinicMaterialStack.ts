import { z } from "zod";
import { defineSetting, type SettingDefinition } from "./registryTypes.js";

/**
 * Канонический ключ настройки рабочего стека материалов клиники в `clinic_settings_v2`
 * (допустимые скоупы: `org` и `branch` — без новых таблиц и DDL).
 *
 * Формат удовлетворяет контракту `SETTINGS_REGISTRY` (dot-notation `^[a-z0-9_]+(\.[a-z0-9_]+){2,}$`).
 */
export const CLINIC_MATERIAL_STACK_SETTING_KEY = "clinical.materials.clinic_material_stack";

/**
 * Короткий алиас ключа для читаемого сопоставления с доменной документацией.
 * Для чтения и записи в `clinic_settings_v2` и `PUT /api/settings/v2/batch` используется
 * исключительно канонический ключ `CLINIC_MATERIAL_STACK_SETTING_KEY`.
 */
export const CLINIC_MATERIAL_STACK_LEGACY_ALIAS = "clinic_material_stack";

const optionalMaterialNameSchema = z.string().trim().max(120).nullable().optional();
const optionalMaterialNotesSchema = z.string().trim().max(200).nullable().optional();
const optionalSkuIdsSchema = z.array(z.string().trim().min(1).max(80)).max(24).optional();

export const clinicImplantTierStackSchema = z
	.object({
		economy: optionalMaterialNameSchema,
		optimum: optionalMaterialNameSchema,
		premium: optionalMaterialNameSchema,
		catalogSkuIds: optionalSkuIdsSchema,
	})
	.strict();

export type ClinicImplantTierStack = z.infer<typeof clinicImplantTierStackSchema>;

export const clinicMaterialStackSchema = z
	.object({
		implants: clinicImplantTierStackSchema.optional(),
		sutures: optionalMaterialNameSchema,
		boneGraft: optionalMaterialNameSchema,
		barrierMembrane: optionalMaterialNameSchema,
		composite: optionalMaterialNameSchema,
		adhesive: optionalMaterialNameSchema,
		anesthesia: optionalMaterialNameSchema,
		ceramicsLab: optionalMaterialNameSchema,
		endoFilesAndSealer: optionalMaterialNameSchema,
		hygieneMethod: optionalMaterialNameSchema,
		customNotes: optionalMaterialNotesSchema,
	})
	.strict();

export type ClinicMaterialStack = z.infer<typeof clinicMaterialStackSchema>;

export const EMPTY_CLINIC_MATERIAL_STACK: ClinicMaterialStack = Object.freeze({});

export type MaterialStackFieldSource = "doctor" | "branch" | "org";

export interface ResolvedMaterialValue {
	readonly value: string;
	readonly source: MaterialStackFieldSource;
}

export interface ResolvedImplantTierStack {
	readonly economy: string | null;
	readonly optimum: string | null;
	readonly premium: string | null;
	readonly catalogSkuIds: readonly string[];
	readonly sources: {
		readonly economy: MaterialStackFieldSource | null;
		readonly optimum: MaterialStackFieldSource | null;
		readonly premium: MaterialStackFieldSource | null;
		readonly catalogSkuIds: Exclude<MaterialStackFieldSource, "doctor"> | null;
	};
}

export interface EffectiveClinicMaterialStack {
	readonly hasAnyValue: boolean;
	readonly primarySource: MaterialStackFieldSource | null;
	readonly implants: ResolvedImplantTierStack;
	readonly sutures: string | null;
	readonly boneGraft: string | null;
	readonly barrierMembrane: string | null;
	readonly composite: string | null;
	readonly adhesive: string | null;
	readonly anesthesia: string | null;
	readonly ceramicsLab: string | null;
	readonly endoFilesAndSealer: string | null;
	readonly hygieneMethod: string | null;
	readonly customNotes: string | null;
	readonly fieldSources: Partial<Record<Exclude<keyof ClinicMaterialStack, "implants">, MaterialStackFieldSource>>;
}

export interface DoctorStyleMaterialInput {
	readonly preferredAnesthesiaCode?: string | null | undefined;
	readonly preferredCompositeBrand?: string | null | undefined;
	readonly preferredImplantSystem?: string | null | undefined;
	readonly defaultMaterials?: Readonly<Record<string, string>> | null | undefined;
}

function normalizeMaterialText(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readDoctorDefaultMaterial(
	defaultMaterials: Readonly<Record<string, string>> | null | undefined,
	keys: readonly string[],
): string | null {
	if (!defaultMaterials) return null;
	for (const key of keys) {
		const candidate = normalizeMaterialText(defaultMaterials[key]);
		if (candidate && candidate.toLowerCase() !== "hidden") {
			return candidate;
		}
	}
	return null;
}

function pickStringField(
	candidates: readonly (readonly [MaterialStackFieldSource, string | null | undefined])[],
): { readonly value: string | null; readonly source: MaterialStackFieldSource | null } {
	for (const [source, raw] of candidates) {
		const normalized = normalizeMaterialText(raw);
		if (normalized !== null) {
			return { value: normalized, source };
		}
	}
	return { value: null, source: null };
}

function pickSkuIds(
	branchStack: ClinicMaterialStack | null | undefined,
	orgStack: ClinicMaterialStack | null | undefined,
): { readonly ids: readonly string[]; readonly source: "branch" | "org" | null } {
	const branchIds = (branchStack?.implants?.catalogSkuIds ?? [])
		.map((id) => id.trim())
		.filter((id) => id.length > 0);
	if (branchIds.length > 0) {
		return { ids: Array.from(new Set(branchIds)), source: "branch" };
	}
	const orgIds = (orgStack?.implants?.catalogSkuIds ?? [])
		.map((id) => id.trim())
		.filter((id) => id.length > 0);
	if (orgIds.length > 0) {
		return { ids: Array.from(new Set(orgIds)), source: "org" };
	}
	return { ids: [], source: null };
}

/**
 * Единый детерминированный SSOT резолвер рабочего стека материалов.
 * Приоритет на уровне каждого поля: личный выбор врача -> филиал (`branch`) -> клиника (`org`) -> `null`.
 * При полностью пустых настройках не подставляет никаких коммерческих брендов.
 */
export function resolveEffectiveMaterialStack(input: {
	readonly doctorStyle?: DoctorStyleMaterialInput | null | undefined;
	readonly branchStack?: ClinicMaterialStack | null | undefined;
	readonly orgStack?: ClinicMaterialStack | null | undefined;
}): EffectiveClinicMaterialStack {
	const doc = input.doctorStyle ?? null;
	const docMaterials = doc?.defaultMaterials ?? null;
	const branch = input.branchStack ?? null;
	const org = input.orgStack ?? null;

	const implantEconomy = pickStringField([
		["doctor", readDoctorDefaultMaterial(docMaterials, ["implantEconomy", "implant_economy"])],
		["branch", branch?.implants?.economy],
		["org", org?.implants?.economy],
	]);
	const implantOptimum = pickStringField([
		["doctor", doc?.preferredImplantSystem],
		["doctor", readDoctorDefaultMaterial(docMaterials, ["implantOptimum", "implant_optimum", "implant"])],
		["branch", branch?.implants?.optimum],
		["org", org?.implants?.optimum],
	]);
	const implantPremium = pickStringField([
		["doctor", readDoctorDefaultMaterial(docMaterials, ["implantPremium", "implant_premium"])],
		["branch", branch?.implants?.premium],
		["org", org?.implants?.premium],
	]);
	const skuIds = pickSkuIds(branch, org);

	const fieldSources: Partial<
		Record<Exclude<keyof ClinicMaterialStack, "implants">, MaterialStackFieldSource>
	> = {};

	const assignField = (
		field: Exclude<keyof ClinicMaterialStack, "implants">,
		candidates: readonly (readonly [MaterialStackFieldSource, string | null | undefined])[],
	): string | null => {
		const picked = pickStringField(candidates);
		if (picked.source !== null) {
			fieldSources[field] = picked.source;
		}
		return picked.value;
	};

	const sutures = assignField("sutures", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["sutures", "suture"])],
		["branch", branch?.sutures],
		["org", org?.sutures],
	]);
	const boneGraft = assignField("boneGraft", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["boneGraft", "bone_graft"])],
		["branch", branch?.boneGraft],
		["org", org?.boneGraft],
	]);
	const barrierMembrane = assignField("barrierMembrane", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["barrierMembrane", "barrier_membrane", "membrane"])],
		["branch", branch?.barrierMembrane],
		["org", org?.barrierMembrane],
	]);
	const composite = assignField("composite", [
		["doctor", doc?.preferredCompositeBrand],
		["doctor", readDoctorDefaultMaterial(docMaterials, ["composite"])],
		["branch", branch?.composite],
		["org", org?.composite],
	]);
	const adhesive = assignField("adhesive", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["adhesive", "bonding"])],
		["branch", branch?.adhesive],
		["org", org?.adhesive],
	]);
	const anesthesia = assignField("anesthesia", [
		["doctor", doc?.preferredAnesthesiaCode],
		["doctor", readDoctorDefaultMaterial(docMaterials, ["anesthesia"])],
		["branch", branch?.anesthesia],
		["org", org?.anesthesia],
	]);
	const ceramicsLab = assignField("ceramicsLab", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["ceramicsLab", "ceramics_lab", "crown"])],
		["branch", branch?.ceramicsLab],
		["org", org?.ceramicsLab],
	]);
	const endoFilesAndSealer = assignField("endoFilesAndSealer", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["endoFilesAndSealer", "endo_files_and_sealer", "endo"])],
		["branch", branch?.endoFilesAndSealer],
		["org", org?.endoFilesAndSealer],
	]);
	const hygieneMethod = assignField("hygieneMethod", [
		["doctor", readDoctorDefaultMaterial(docMaterials, ["hygieneMethod", "hygiene_method", "hygiene"])],
		["branch", branch?.hygieneMethod],
		["org", org?.hygieneMethod],
	]);
	const customNotes = assignField("customNotes", [
		["branch", branch?.customNotes],
		["org", org?.customNotes],
	]);

	const allSources: MaterialStackFieldSource[] = [];
	if (implantEconomy.source) allSources.push(implantEconomy.source);
	if (implantOptimum.source) allSources.push(implantOptimum.source);
	if (implantPremium.source) allSources.push(implantPremium.source);
	if (skuIds.source) allSources.push(skuIds.source);
	for (const src of Object.values(fieldSources)) {
		if (src) allSources.push(src);
	}

	const hasAnyValue = allSources.length > 0;
	const primarySource: MaterialStackFieldSource | null = allSources.includes("doctor")
		? "doctor"
		: allSources.includes("branch")
			? "branch"
			: allSources.includes("org")
				? "org"
				: null;

	return {
		hasAnyValue,
		primarySource,
		implants: {
			economy: implantEconomy.value,
			optimum: implantOptimum.value,
			premium: implantPremium.value,
			catalogSkuIds: skuIds.ids,
			sources: {
				economy: implantEconomy.source,
				optimum: implantOptimum.source,
				premium: implantPremium.source,
				catalogSkuIds: skuIds.source,
			},
		},
		sutures,
		boneGraft,
		barrierMembrane,
		composite,
		adhesive,
		anesthesia,
		ceramicsLab,
		endoFilesAndSealer,
		hygieneMethod,
		customNotes,
		fieldSources,
	};
}

/**
 * Компактный русский блок активного стека материалов для ИИ-ассистента (`<turn_context>`).
 * При пустом стеке возвращает пустую строку `""` (0 лишних байт и 0 навязанных брендов).
 */
export function formatEffectiveMaterialStackHint(
	resolved: EffectiveClinicMaterialStack | null | undefined,
	maxChars = 600,
): string {
	if (!resolved || !resolved.hasAnyValue || maxChars <= 0) {
		return "";
	}

	const parts: string[] = [];
	const implantParts: string[] = [];
	if (resolved.implants.economy) implantParts.push(`база — ${resolved.implants.economy}`);
	if (resolved.implants.optimum) implantParts.push(`оптимум — ${resolved.implants.optimum}`);
	if (resolved.implants.premium) implantParts.push(`премиум — ${resolved.implants.premium}`);
	if (implantParts.length > 0) {
		parts.push(`импланты (${implantParts.join(", ")})`);
	}
	if (resolved.ceramicsLab) parts.push(`ортопедия: ${resolved.ceramicsLab}`);
	if (resolved.composite) parts.push(`композит: ${resolved.composite}`);
	if (resolved.adhesive) parts.push(`адгезив: ${resolved.adhesive}`);
	if (resolved.anesthesia) parts.push(`анестезия: ${resolved.anesthesia}`);
	if (resolved.sutures) parts.push(`шовный материал: ${resolved.sutures}`);
	if (resolved.boneGraft) parts.push(`остеоматериал: ${resolved.boneGraft}`);
	if (resolved.barrierMembrane) parts.push(`мембрана: ${resolved.barrierMembrane}`);
	if (resolved.endoFilesAndSealer) parts.push(`эндодонтия: ${resolved.endoFilesAndSealer}`);
	if (resolved.hygieneMethod) parts.push(`гигиена: ${resolved.hygieneMethod}`);
	if (resolved.customNotes) parts.push(`примечание: ${resolved.customNotes}`);

	if (parts.length === 0) {
		return "";
	}

	const header =
		resolved.primarySource === "doctor"
			? "Рабочий стек материалов (приоритет врача и клиники): "
			: "Рабочий стек материалов клиники: ";
	const combined = `${header}${parts.join("; ")}.`;
	if (combined.length <= maxChars) {
		return combined;
	}
	if (maxChars <= 3) {
		return combined.slice(0, maxChars);
	}
	return `${combined.slice(0, maxChars - 3).trimEnd()}...`;
}

export const clinicMaterialStackSettingDefinition: SettingDefinition<typeof clinicMaterialStackSchema> =
	defineSetting({
		key: CLINIC_MATERIAL_STACK_SETTING_KEY,
		domain: "clinical_emr",
		section: "clinical",
		subsection: "Склад и техкарты",
		titleRu: "Рабочий стек материалов клиники",
		descriptionRu:
			"Необязательный набор предпочитаемых систем имплантов, композитов, керамики, шовного и костного материалов. Используется как подсказка в планах лечения и ответах ассистента.",
		keywordsRu: [
			"материалы клиники",
			"стек материалов",
			"импланты",
			"шовный материал",
			"остеоматериал",
			"мембрана",
			"композит",
			"керамика",
			"анестезия",
		],
		schema: clinicMaterialStackSchema,
		defaultValue: EMPTY_CLINIC_MATERIAL_STACK,
		allowedScopes: ["org", "branch"],
		tier: "guided",
		saveMode: "dirty_save_bar",
		minRole: "head_doctor",
		readPermission: "clinical.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	});
