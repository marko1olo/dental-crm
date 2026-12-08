export const ruRuPatients = {
	title: "Картотека пациентов",
	newPatient: "Новый пациент",
	fullNameLabel: "ФИО пациента",
	phoneLabel: "Телефон",
	birthDateLabel: "Дата рождения",
	preferredLocaleLabel: "Предпочитаемый язык пациента",
	allergyWarning: "Аллергия: {allergens}",
	noAllergies: "Аллергоанамнез не отягощён",
	balanceLabel: "Баланс пациента",
	visitsCount:
		"{count, plural, =0 {Нет визитов} one {# визит} few {# визита} many {# визитов} other {# визитов}}",
	teethAffected:
		"{count, plural, =0 {Без поражений} one {# зуб} few {# зуба} many {# зубов} other {# зубов}}",
	patientGreeting: "Пациент: {patientName}",
} as const;
