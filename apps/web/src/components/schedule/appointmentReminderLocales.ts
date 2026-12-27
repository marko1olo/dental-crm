import {
	clinicLocaleCodeSchema,
	type ClinicLocaleCode,
} from "@dental/shared";
import { isPlainRecord } from "../../utils/typeGuards";

export type PrepInstructionCategory =
	| "pediatric"
	| "consult"
	| "surgery"
	| "hygiene"
	| "therapy"
	| "perio"
	| "ortho"
	| "prostho";

export interface LocalizedAppointmentMessageCopy {
	readonly patientFallback: string;
	readonly clinicFallback: string;
	readonly dateTimeJoiner: string;
	readonly addressPrefix: string;
	readonly doctorWithSpec: (specialty: string, name: string) => string;
	readonly doctorSimple: (name: string) => string;
	readonly phonePrefix: (phone: string) => string;
	readonly prepPrefix: (instruction: string) => string;
	readonly shiftedLabel: (minutes: number) => string;
	readonly templates: {
		readonly reminder_24h: string;
		readonly confirmation: string;
		readonly time_shift: string;
		readonly sms_concise: string;
	};
	readonly confirmHeader: string;
	readonly confirmButton: string;
	readonly rescheduleButton: string;
	readonly prepByCategory: Record<PrepInstructionCategory, string>;
}

const LOCALIZED_COPY: Record<
	Exclude<ClinicLocaleCode, "ru-RU">,
	LocalizedAppointmentMessageCopy
> = {
	"en-US": {
		patientFallback: "Patient",
		clinicFallback: "DENTE Dental Clinic",
		dateTimeJoiner: "at",
		addressPrefix: " at ",
		doctorWithSpec: (specialty, name) => ` with ${specialty} ${name}`,
		doctorSimple: (name) => ` with Dr. ${name}`,
		phonePrefix: (phone) => ` or by calling ${phone}`,
		prepPrefix: (instruction) => `\n\n[Note] Preparation: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} min)`,
		templates: {
			reminder_24h:
				"Hello, {patientName}! Reminder of your appointment at {clinicName}{addressTitle}: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nPlease confirm your visit by replying YES{phoneTitle}. See you soon!",
			confirmation:
				"Hello, {patientName}! Your appointment at {clinicName} is confirmed: {dateTime}{doctorTitle}{cabinetTitle}. Address: {address}{phoneTitle}. See you soon!",
			time_shift:
				"Hello, {patientName}! Your appointment time at {clinicName} has been updated to {newTime}{doctorTitle}. Thank you for understanding!",
			sms_concise:
				"{patientName}, appointment at {clinicName}: {date} at {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "Confirm your visit:",
		confirmButton: "[Confirm]",
		rescheduleButton: "[Reschedule]",
		prepByCategory: {
			pediatric:
				"Please make sure your child is rested and has eaten 1 hour before the visit. Feel free to bring a favorite toy.",
			consult:
				"If you have previous dental X-rays or CBCT/OPG scans, please bring them with you.",
			surgery:
				"Please eat well before your visit and avoid aspirin or blood thinners for 24 hours prior to surgery.",
			hygiene:
				"Please avoid smoking and staining foods or drinks (coffee, tea, berries) for 2 hours before and after the procedure.",
			therapy:
				"We recommend having a snack 1–1.5 hours before your appointment, as eating will be restricted for 2 hours after local anesthesia.",
			perio:
				"Please brush gently and have a light meal 1 hour before your visit.",
			ortho:
				"Please brush your teeth thoroughly before your visit and bring your current aligners/retainers and protective case.",
			prostho:
				"Please eat well before your visit. If you wear removable dentures or prostheses, please bring them along.",
		},
	},
	"kk-KZ": {
		patientFallback: "Пациент",
		clinicFallback: "DENTE стоматологиялық клиникасы",
		dateTimeJoiner: "сағат",
		addressPrefix: " мекенжайы бойынша: ",
		doctorWithSpec: (specialty, name) => `, дәрігер (${specialty}) ${name}`,
		doctorSimple: (name) => `, дәрігер ${name}`,
		phonePrefix: (phone) => ` немесе ${phone} нөмірі арқылы`,
		prepPrefix: (instruction) => `\n\n[Ескертпе] Қабылдауға дайындық: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} мин)`,
		templates: {
			reminder_24h:
				"Сәлеметсіз бе, {patientName}! {clinicName}{addressTitle} клиникасына жазылуыңыз туралы еске саламыз: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nКелетініңізді ИӘ деп жауап беру арқылы растаңыз{phoneTitle}. Кездескенше!",
			confirmation:
				"Сәлеметсіз бе, {patientName}! {clinicName} клиникасына жазылуыңыз расталды: {dateTime}{doctorTitle}{cabinetTitle}. Мекенжай: {address}{phoneTitle}.",
			time_shift:
				"Сәлеметсіз бе, {patientName}! {clinicName} клиникасындағы қабылдау уақыты {newTime} уақытына өзгертілді{doctorTitle}.",
			sms_concise:
				"{patientName}, {clinicName}: {date} {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "Келуіңізді растаңыз:",
		confirmButton: "[Растау]",
		rescheduleButton: "[Уақытын ауыстыру]",
		prepByCategory: {
			pediatric:
				"Баланың демалғанына және қабылдаудан 1 сағат бұрын тамақтанғанына көз жеткізіңіз.",
			consult:
				"Бұрынғы рентген немесе КТ/ОПТГ суреттеріңіз болса, өзіңізбен бірге алыңыз.",
			surgery:
				"Операциядан бұрын жақсылап тамақтанып, 24 сағат бұрын аспирин ішпеңіз.",
			hygiene:
				"Процедурадан 2 сағат бұрын және кейін кофе, шай және темекіден бас тартыңыз.",
			therapy:
				"Қабылдаудан 1–1.5 сағат бұрын тамақтанып алуды ұсынамыз.",
			perio:
				"Қабылдаудан 1 сағат бұрын жеңіл тамақтанып, тісті жұмсақ тазалаңыз.",
			ortho:
				"Тісіңізді мұқият тазалап, қазіргі капа/элайнерлеріңізді алып келіңіз.",
			prostho:
				"Қабылдау алдында тамақтаныңыз. Алмалы протездеріңіз болса, өзіңізбен алыңыз.",
		},
	},
	"uz-Latn-UZ": {
		patientFallback: "Bemor",
		clinicFallback: "DENTE stomatologiya klinikasi",
		dateTimeJoiner: "soat",
		addressPrefix: ", manzil: ",
		doctorWithSpec: (specialty, name) => `, shifokor (${specialty}) ${name}`,
		doctorSimple: (name) => `, shifokor ${name}`,
		phonePrefix: (phone) => ` yoki ${phone} raqamiga qoʻngʻiroq qiling`,
		prepPrefix: (instruction) => `\n\n[Eslatma] Qabulga tayyorgarlik: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} daq)`,
		templates: {
			reminder_24h:
				"Assalomu alaykum, {patientName}! {clinicName}{addressTitle} klinikasidagi qabulingizni eslatamiz: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nTashrifingizni HA deb javob berish orqali tasdiqlang{phoneTitle}. Koʻrishguncha!",
			confirmation:
				"Assalomu alaykum, {patientName}! {clinicName} klinikasidagi qabulingiz tasdiqlandi: {dateTime}{doctorTitle}{cabinetTitle}. Manzil: {address}{phoneTitle}.",
			time_shift:
				"Assalomu alaykum, {patientName}! {clinicName} klinikasidagi qabul vaqtingiz {newTime} ga oʻzgartirildi{doctorTitle}.",
			sms_concise:
				"{patientName}, {clinicName}: {date} soat {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "Tashrifingizni tasdiqlang:",
		confirmButton: "[Tasdiqlash]",
		rescheduleButton: "[Koʻchirish]",
		prepByCategory: {
			pediatric:
				"Bolaning dam olganiga va qabuldan 1 soat oldin ovqatlanganiga ishonch hosil qiling.",
			consult:
				"Avvalgi rentgen yoki KT/OPTG suratlaringiz boʻlsa, oʻzingiz bilan olib keling.",
			surgery:
				"Operatsiyadan oldin yaxshi ovqatlaning va 24 soat oldin aspirin ichmang.",
			hygiene:
				"Muolajadan 2 soat oldin va keyin kofe, choy va chekishdan saqlaning.",
			therapy:
				"Qabuldan 1–1.5 soat oldin ovqatlanib olishingizni tavsiya qilamiz.",
			perio:
				"Qabuldan 1 soat oldin yengil ovqatlaning va tishlarni yumshoq tozalang.",
			ortho:
				"Tishlaringizni yaxshilab tozalang va joriy kapa/elaynerlaringizni olib keling.",
			prostho:
				"Qabuldan oldin ovqatlaning. Olinadigan protezlaringiz boʻlsa, oʻzingiz bilan oling.",
		},
	},
	"de-DE": {
		patientFallback: "Patient",
		clinicFallback: "Zahnklinik DENTE",
		dateTimeJoiner: "um",
		addressPrefix: ", Adresse: ",
		doctorWithSpec: (specialty, name) => ` bei ${specialty} ${name}`,
		doctorSimple: (name) => ` bei Dr. ${name}`,
		phonePrefix: (phone) => ` oder telefonisch unter ${phone}`,
		prepPrefix: (instruction) => `\n\n[Hinweis] Vorbereitung: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} Min.)`,
		templates: {
			reminder_24h:
				"Guten Tag, {patientName}! Erinnerung an Ihren Termin in {clinicName}{addressTitle}: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nBitte bestätigen Sie Ihren Termin mit JA{phoneTitle}. Bis bald!",
			confirmation:
				"Guten Tag, {patientName}! Ihr Termin in {clinicName} ist bestätigt: {dateTime}{doctorTitle}{cabinetTitle}. Adresse: {address}{phoneTitle}.",
			time_shift:
				"Guten Tag, {patientName}! Ihre Terminzeit in {clinicName} wurde auf {newTime} verschoben{doctorTitle}.",
			sms_concise:
				"{patientName}, Termin in {clinicName}: {date} um {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "Termin bestätigen:",
		confirmButton: "[Bestätigen]",
		rescheduleButton: "[Verschieben]",
		prepByCategory: {
			pediatric:
				"Bitte achten Sie darauf, dass Ihr Kind ausgeruht ist und 1 Stunde vor dem Termin gegessen hat.",
			consult:
				"Falls Sie frühere Röntgen- oder DVT/OPG-Aufnahmen haben, bringen Sie diese bitte mit.",
			surgery:
				"Bitte essen Sie vor dem Eingriff ausreichend und vermeiden Sie 24 Stunden vorher Aspirin.",
			hygiene:
				"Bitte verzichten Sie 2 Stunden vor und nach der Behandlung auf Kaffee, Tee und Rauchen.",
			therapy:
				"Wir empfehlen, 1–1,5 Stunden vor dem Termin eine Kleinigkeit zu essen.",
			perio:
				"Bitte putzen Sie die Zähne sanft und essen Sie 1 Stunde vor dem Besuch leicht.",
			ortho:
				"Bitte putzen Sie Ihre Zähne gründlich und bringen Sie aktuelle Schienen/Aligner mit.",
			prostho:
				"Bitte essen Sie vor dem Termin ausreichend und bringen Sie ggf. Ihren Zahnersatz mit.",
		},
	},
	"es-ES": {
		patientFallback: "Paciente",
		clinicFallback: "Clínica dental DENTE",
		dateTimeJoiner: "a las",
		addressPrefix: ", dirección: ",
		doctorWithSpec: (specialty, name) => ` con ${specialty} ${name}`,
		doctorSimple: (name) => ` con el Dr. ${name}`,
		phonePrefix: (phone) => ` o llamando al ${phone}`,
		prepPrefix: (instruction) => `\n\n[Nota] Preparación: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} min)`,
		templates: {
			reminder_24h:
				"Hola, {patientName}. Le recordamos su cita en {clinicName}{addressTitle}: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nPor favor, confirme su asistencia respondiendo SÍ{phoneTitle}. ¡Le esperamos!",
			confirmation:
				"Hola, {patientName}. Su cita en {clinicName} está confirmada: {dateTime}{doctorTitle}{cabinetTitle}. Dirección: {address}{phoneTitle}. ¡Le esperamos!",
			time_shift:
				"Hola, {patientName}. El horario de su cita en {clinicName} se ha actualizado a las {newTime}{doctorTitle}. Gracias por su comprensión.",
			sms_concise:
				"{patientName}, cita en {clinicName}: {date} a las {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "Confirme su visita:",
		confirmButton: "[Confirmar]",
		rescheduleButton: "[Cambiar hora]",
		prepByCategory: {
			pediatric:
				"Procure que el niño descanse y haya comido 1 hora antes de la visita. Puede traer su juguete favorito.",
			consult:
				"Si dispone de radiografías o pruebas CBCT/OPG previas, tráigalas consigo.",
			surgery:
				"Coma bien antes de la visita y evite aspirina o anticoagulantes durante las 24 horas previas salvo indicación médica.",
			hygiene:
				"Evite fumar y tomar café, té o alimentos con colorantes 2 horas antes y después de la limpieza.",
			therapy:
				"Recomendamos tomar algo ligero 1–1,5 horas antes de la cita, ya que tras la anestesia local conviene esperar 2 horas para comer.",
			perio:
				"Cepíllese suavemente y realice una comida ligera 1 hora antes de la cita.",
			ortho:
				"Cepíllese bien los dientes y traiga sus alineadores o retenedores actuales con su funda.",
			prostho:
				"Coma bien antes de la cita. Si lleva prótesis removible, tráigala consigo.",
		},
	},
	"ar-AE": {
		patientFallback: "المريض",
		clinicFallback: "عيادة DENTE لطب الأسنان",
		dateTimeJoiner: "الساعة",
		addressPrefix: "، العنوان: ",
		doctorWithSpec: (specialty, name) => ` لدى الطبيب (${specialty}) ${name}`,
		doctorSimple: (name) => ` لدى د. ${name}`,
		phonePrefix: (phone) => ` أو عبر الاتصال على ${phone}`,
		prepPrefix: (instruction) => `\n\n[ملاحظة] تعليمات التحضير: ${instruction}`,
		shiftedLabel: (minutes) => `(+${minutes} د)`,
		templates: {
			reminder_24h:
				"مرحباً {patientName}! نذكّركم بموعدكم في {clinicName}{addressTitle}: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nيرجى تأكيد الحضور بالرد بكلمة نعم{phoneTitle}. ننتظركم!",
			confirmation:
				"مرحباً {patientName}! تم تأكيد موعدكم في {clinicName}: {dateTime}{doctorTitle}{cabinetTitle}. العنوان: {address}{phoneTitle}.",
			time_shift:
				"مرحباً {patientName}! تم تعديل وقت موعدكم في {clinicName} إلى {newTime}{doctorTitle}.",
			sms_concise:
				"{patientName}، موعدكم في {clinicName}: {date} {time}.{doctorTitle}{cabinetTitle} {clinicPhone}",
		},
		confirmHeader: "تأكيد الموعد:",
		confirmButton: "[تأكيد]",
		rescheduleButton: "[إعادة جدولة]",
		prepByCategory: {
			pediatric:
				"يرجى التأكد من راحة الطفل وتناول وجبة قبل الموعد بساعة واحدة.",
			consult:
				"إذا كانت لديكم صور أشعة أو أشعة مقطعية سابقة، يرجى إحضارها معكم.",
			surgery:
				"يرجى تناول وجبة جيدة قبل الموعد وتجنب الأسبرين أو مميعات الدم قبل 24 ساعة.",
			hygiene:
				"يرجى تجنب التدخين والقهوة والشاي والمشروبات الملونة لمدة ساعتين قبل الإجراء وبعده.",
			therapy:
				"ننصح بتناول وجبة خفيفة قبل الموعد بساعة إلى ساعة ونصف قبل التخدير الموضعي.",
			perio:
				"يرجى تنظيف الأسنان بلطف وتناول وجبة خفيفة قبل الموعد بساعة.",
			ortho:
				"يرجى تنظيف الأسنان جيداً وإحضار القوالب أو التقويم الشفاف الحالي مع العلبة.",
			prostho:
				"يرجى تناول الطعام قبل الموعد، وإحضار التركيبات المتحركة إن وجدت.",
		},
	},
};

export function resolveClinicLocaleCode(raw: unknown): ClinicLocaleCode {
	const parsed = clinicLocaleCodeSchema.safeParse(raw);
	return parsed.success ? parsed.data : "ru-RU";
}

export function resolvePatientReminderLocale(patient: unknown): ClinicLocaleCode {
	if (!isPlainRecord(patient)) return "ru-RU";
	const adminProfile = isPlainRecord(patient.administrativeProfile)
		? patient.administrativeProfile
		: null;
	if (adminProfile && "preferredLocale" in adminProfile) {
		const parsedAdmin = clinicLocaleCodeSchema.safeParse(adminProfile.preferredLocale);
		if (parsedAdmin.success) return parsedAdmin.data;
	}
	if ("preferredLocale" in patient) {
		const parsedDirect = clinicLocaleCodeSchema.safeParse(patient.preferredLocale);
		if (parsedDirect.success) return parsedDirect.data;
	}
	return "ru-RU";
}

export function getLocalizedAppointmentMessageCopy(
	locale: ClinicLocaleCode,
): LocalizedAppointmentMessageCopy | null {
	if (locale === "ru-RU") return null;
	return LOCALIZED_COPY[locale];
}

export function buildLocalizedInteractiveLinksBlock(
	locale: ClinicLocaleCode,
	confirmUrl: string,
	rescheduleUrl: string,
): string {
	const copy = getLocalizedAppointmentMessageCopy(locale);
	if (!copy) {
		return `\n\nПодтвердите ваш визит:\n[Подтвердить]: ${confirmUrl}\n[Перенести]: ${rescheduleUrl}`;
	}
	return `\n\n${copy.confirmHeader}\n${copy.confirmButton}: ${confirmUrl}\n${copy.rescheduleButton}: ${rescheduleUrl}`;
}
