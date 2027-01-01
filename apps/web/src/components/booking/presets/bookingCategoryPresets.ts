import type { BookingCategoryOption, ClinicBranch, ServiceCategory, BookingDoctorData } from "../contracts/bookingContracts";

export const CANONICAL_BOOKING_CATEGORIES: BookingCategoryOption[] = [
	{
		id: "therapy",
		title: "Лечение кариеса",
		subtitle: "Терапия, пломбы, эстетическая реставрация, лечение каналов",
		durationMinutes: 45,
		priceLabel: "",
		iconName: "Stethoscope",
		isPopular: true,
		badge: "Популярно",
	},
	{
		id: "hygiene",
		title: "Чистка зубов",
		subtitle: "Комплексная гигиена, снятие налёта, ультразвук и воздушно-абразивная полировка",
		durationMinutes: 60,
		priceLabel: "",
		iconName: "Sparkles",
		isPopular: true,
	},
	{
		id: "emergency",
		title: "Острая боль",
		subtitle: "Помощь в день обращения, чтобы снять боль",
		durationMinutes: 30,
		priceLabel: "",
		iconName: "Activity",
		badge: "Срочно",
	},
	{
		id: "consultation",
		title: "Консультация и осмотр",
		subtitle: "Осмотр врача, диагностика и план лечения",
		durationMinutes: 30,
		priceLabel: "",
		iconName: "Smile",
	},
	{
		id: "orthodontics",
		title: "Брекеты и элайнеры",
		subtitle: "Консультация ортодонта, диагностика прикуса и выравнивание зубов",
		durationMinutes: 45,
		priceLabel: "",
		iconName: "Smile",
	},
	{
		id: "surgery",
		title: "Имплантация и хирургия",
		subtitle: "Удаление зубов, дентальная имплантация, консультация хирурга",
		durationMinutes: 45,
		priceLabel: "",
		iconName: "Scissors",
	},
];

export const DEFAULT_BRANCHES: ClinicBranch[] = [];
export const DEFAULT_SERVICE_CATEGORIES: ServiceCategory[] = [];
export const DEFAULT_DOCTORS: BookingDoctorData[] = [];
