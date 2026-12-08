export const arAePatients = {
	title: "سجل المرضى",
	newPatient: "مريض جديد",
	fullNameLabel: "الاسم الكامل للمريض",
	phoneLabel: "رقم الهاتف",
	birthDateLabel: "تاريخ الميلاد",
	preferredLocaleLabel: "اللغة المفضلة للمريض",
	allergyWarning: "حساسية: {allergens}",
	noAllergies: "لا توجد حساسية معروفة",
	balanceLabel: "رصيد المريض",
	visitsCount:
		"{count, plural, =0 {لا توجد زيارات} one {زيارة واحدة} two {زيارتان} few {# زيارات} many {# زيارة} other {# زيارة}}",
	teethAffected:
		"{count, plural, =0 {لا توجد أسنان مصابة} one {سن واحد} two {سنان} few {# أسنان} many {# سنًا} other {# سن}}",
	patientGreeting: "المريض: {patientName}",
} as const;
