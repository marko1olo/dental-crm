import {
	STARTER_15_ESSENTIAL_DENTAL_SERVICES,
	type OnboardingV2AiPreviewBody,
	type StaffRole,
	type StarterDentalService,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { inferRussianTimezoneFromClinicRequisites } from "./onboardingV2Api";
import type {
	LaunchScaleMode,
	WizardEditableService,
	WizardStaffInviteDraft,
} from "./onboardingV2Types";

export type ClinicSpecialtyFilter =
	| "therapy"
	| "hygiene"
	| "surgery"
	| "prosthetics"
	| "orthodontics";

export const LAUNCH_SPECIALTY_OPTIONS: ReadonlyArray<{
	readonly id: ClinicSpecialtyFilter;
	readonly label: string;
}> = [
	{ id: "therapy", label: "Терапия" },
	{ id: "hygiene", label: "Гигиена" },
	{ id: "surgery", label: "Хирургия и имплантация" },
	{ id: "prosthetics", label: "Ортопедия" },
	{ id: "orthodontics", label: "Ортодонтия" },
];

export function mapServiceCategoryForOnboardingV2(
	category: StarterDentalService["category"],
): WizardEditableService["category"] {
	switch (category) {
		case "therapy":
		case "surgery":
		case "prosthetics":
		case "orthodontics":
		case "hygiene":
		case "consultation":
			return category;
		case "imaging":
		case "periodontology":
		case "documents":
		case "other":
		default:
			return "consultation";
	}
}

export function mapSpecialtyForOnboardingV2(
	specialty: StarterDentalService["specialty"],
): WizardEditableService["specialty"] {
	switch (specialty) {
		case "therapist":
		case "surgeon":
		case "orthopedist":
		case "orthodontist":
		case "hygienist":
		case "universal":
			return specialty;
		default:
			return "therapist";
	}
}

export function buildInitialEditableServices(
	selectedSpecialties: readonly ClinicSpecialtyFilter[] = ["therapy", "hygiene"],
): WizardEditableService[] {
	const specSet = new Set<string>(selectedSpecialties);
	return STARTER_15_ESSENTIAL_DENTAL_SERVICES.map((svc) => {
		const mappedCategory = mapServiceCategoryForOnboardingV2(svc.category);
		const isSelected =
			svc.category === "consultation" ||
			svc.category === "imaging" ||
			specSet.has(svc.category) ||
			specSet.has(mappedCategory);
		return {
			code: svc.code,
			title: svc.title,
			category: mappedCategory,
			specialty: mapSpecialtyForOnboardingV2(svc.specialty),
			basePriceKopecks: svc.priceKopecks,
			durationMinutes: svc.durationMinutes,
			selected: isSelected,
		};
	});
}

export interface ParsedAiLaunchPrompt {
	readonly clinicName: string;
	readonly inn: string | undefined;
	readonly timezone: string;
	readonly mode: LaunchScaleMode;
	readonly chairsCount: number;
	readonly workStartHour: number;
	readonly workEndHour: number;
	readonly specialties: ClinicSpecialtyFilter[];
	readonly staff: WizardStaffInviteDraft[];
	readonly plannedDoctorsCount: number;
	readonly plannedHasAdministrator: boolean;
	readonly parsedFromLocalText: true;
	readonly aiPreviewRequest: OnboardingV2AiPreviewBody;
}

const CITY_TIMEZONE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
	[/калининград/i, "Europe/Kaliningrad"],
	[/самар|тольятти|ижевск|ульяновск|саратов|астрахан/i, "Europe/Samara"],
	[/екатеринбург|тюмен|челябинск|перм|(?<![а-яё])уф(?:а|е|ы|у)(?![а-яё])|сургут|нижневартовск|магнитогорск|курган|оренбург/i, "Asia/Yekaterinburg"],
	[/(?<![а-яё])омск/i, "Asia/Omsk"],
	[/новосибирск/i, "Asia/Novosibirsk"],
	[/томск/i, "Asia/Tomsk"],
	[/красноярск|кемеров|барнаул|новокузнецк/i, "Asia/Krasnoyarsk"],
	[/иркутск|улан-удэ/i, "Asia/Irkutsk"],
	[/якутск|благовещенск|чита/i, "Asia/Yakutsk"],
	[/владивосток|хабаровск/i, "Asia/Vladivostok"],
	[/магадан|южно-сахалинск/i, "Asia/Magadan"],
	[/петропавловск-камчатск|камчат/i, "Asia/Kamchatka"],
	[/казан|татарстан|набережные челны|чебоксар|йошкар-ол|москв|петербург|спб|питер|сочи|краснодар|ростов|воронеж|нижний новгород|ярославл|тула|рязан|калуга|твер|смоленск|брянск|курск|белгород|орел|орёл|липецк|тамбов|архангельск|мурманск|петрозаводск|великий новгород|псков|вологда|кострома|иванов|владимир|ставропол|махачкал|грозн|владикавказ|нальчик|симферопол|севастопол/i, "Europe/Moscow"],
];

function extractClinicName(prompt: string): string {
	const quoted = prompt.match(/[«"]([^«»"]{2,80})[»"]/);
	if (quoted?.[1]) return quoted[1].trim();
	const afterClinic = prompt.match(
		/(?:клиника|кабинет|центр|стоматология)\s+([А-ЯЁA-Z][А-ЯЁA-Zа-яёa-z0-9\s-]{1,40}?)(?=\s+(?:в\s+|инн|,|$))/i,
	);
	if (afterClinic?.[1]) return afterClinic[1].trim();
	return "";
}

function extractDoctorsFromPrompt(prompt: string): {
	readonly staff: WizardStaffInviteDraft[];
	readonly plannedDoctorsCount: number;
	readonly plannedHasAdministrator: boolean;
} {
	const staff: WizardStaffInviteDraft[] = [];
	const docMatches = prompt.matchAll(
		/(?:врач[иа]?|доктор)\s+([А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+)?)(?:\s+(терапевт|хирург|ортопед|ортодонт|гигиенист))?/gi,
	);
	let index = 0;
	for (const match of docMatches) {
		const fullName = match[1]?.trim();
		if (!fullName) continue;
		const specRaw = (match[2] ?? "").toLowerCase();
		const specialty: WizardStaffInviteDraft["specialty"] = specRaw.includes("хирург")
			? "surgeon"
			: specRaw.includes("ортопед")
				? "orthopedist"
				: specRaw.includes("ортодонт")
					? "orthodontist"
					: specRaw.includes("гигиен")
						? "hygienist"
						: "therapist";
		staff.push({
			id: `ai-staff-${index++}`,
			fullName,
			role: "doctor",
			specialty,
			phone: "",
			email: "",
		});
	}

	const adminMatches = prompt.matchAll(
		/(?:администратор|регистратор)\s+([А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+)?)/gi,
	);
	for (const match of adminMatches) {
		const fullName = match[1]?.trim();
		if (!fullName) continue;
		const role: StaffRole = "administrator";
		staff.push({
			id: `ai-staff-${index++}`,
			fullName,
			role,
			specialty: "universal",
			phone: "",
			email: "",
		});
	}

	const namedDoctorsCount = staff.filter((m) => m.role === "doctor").length;
	const countMatch = prompt.match(/(\d{1,2})\s*врач/i);
	const parsedDoctorsCount = countMatch?.[1] ? Math.max(0, Math.min(20, Number(countMatch[1]))) : 0;
	const plannedDoctorsCount = Math.max(namedDoctorsCount, parsedDoctorsCount);
	const plannedHasAdministrator =
		staff.some((m) => m.role === "administrator") ||
		/(?:^|[^а-яё])администратор/i.test(prompt);

	return { staff, plannedDoctorsCount, plannedHasAdministrator };
}

export function parseClinicLaunchPrompt(rawPrompt: string): ParsedAiLaunchPrompt {
	const prompt = rawPrompt.trim();
	const innMatch = prompt.match(/(?:инн\D*)?(\d{10}|\d{12})/i);
	const inn = innMatch?.[1];

	let timezone = inferRussianTimezoneFromClinicRequisites(inn, prompt, DEFAULT_CLINIC_TIMEZONE);
	for (const [pattern, tz] of CITY_TIMEZONE_PATTERNS) {
		if (pattern.test(prompt)) {
			timezone = tz;
			break;
		}
	}

	const chairsMatch = prompt.match(/(\d{1,2})\s*(?:крес|кабинет|установ)/i);
	const rawChairsCount = chairsMatch?.[1] ? Number(chairsMatch[1]) : 1;
	const chairsCount = Math.max(1, Math.min(30, Number.isFinite(rawChairsCount) ? rawChairsCount : 1));

	const isExplicitSolo = /соло|один\s+врач|частн(?:ый|ая)\s+кабинет|аренд/i.test(prompt);
	const mode: LaunchScaleMode =
		isExplicitSolo || (chairsCount === 1 && !/клиника|центр|администратор/i.test(prompt))
			? "solo_doctor"
			: chairsCount >= 5
				? "clinic"
				: "small_clinic";

	const hoursMatch = prompt.match(/с\s*(\d{1,2})(?::00)?\s*до\s*(\d{1,2})(?::00)?/i);
	const workStartHour = hoursMatch?.[1] ? Math.max(0, Math.min(22, Number(hoursMatch[1]))) : 9;
	const workEndHour = hoursMatch?.[2]
		? Math.max(workStartHour + 1, Math.min(24, Number(hoursMatch[2])))
		: 20;

	const specialties: ClinicSpecialtyFilter[] = [];
	if (/терап/i.test(prompt)) specialties.push("therapy");
	if (/гигиен/i.test(prompt)) specialties.push("hygiene");
	if (/хирург|имплант/i.test(prompt)) specialties.push("surgery");
	if (/ортопед|коронк|протез/i.test(prompt)) specialties.push("prosthetics");
	if (/ортодонт|брекет|элайнер/i.test(prompt)) specialties.push("orthodontics");
	if (specialties.length === 0) {
		specialties.push("therapy", "hygiene");
	}

	const clinicName = extractClinicName(prompt);
	const { staff, plannedDoctorsCount, plannedHasAdministrator } = extractDoctorsFromPrompt(prompt);
	const selectedServices = buildInitialEditableServices(specialties)
		.filter((s) => s.selected)
		.map((s) => s.code);

	const chairs = Array.from({ length: chairsCount }, (_, idx) => ({
		name: idx === 0 ? "Кресло 1 (Терапия)" : `Кресло ${idx + 1}`,
	}));

	return {
		clinicName,
		inn,
		timezone,
		mode,
		chairsCount,
		workStartHour,
		workEndHour,
		specialties,
		staff,
		plannedDoctorsCount,
		plannedHasAdministrator,
		parsedFromLocalText: true,
		aiPreviewRequest: {
			...(clinicName ? { clinicName } : {}),
			timezone,
			chairsCount,
			chairs,
			doctors: staff.map((member) => ({
				fullName: member.fullName,
				role: member.role,
				specialty: member.specialty,
			})),
			selectedServiceCodes: selectedServices,
			workStartHour,
			workEndHour,
		},
	};
}
