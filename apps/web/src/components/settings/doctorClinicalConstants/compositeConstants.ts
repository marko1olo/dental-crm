import type { ClinicalMaterialOption, CompositeMaterial } from "../../../store/doctorPreferencesStore";

export const COMPOSITE_OPTIONS: readonly ClinicalMaterialOption<CompositeMaterial>[] = [
	{
		id: "filtek_ultimate", key: "filtek_ultimate", name: "Наногибридный композит универсальный",
		title: "Наногибридный композит универсальный", manufacturer: "США",
		description: "Универсальный материал для всех групп зубов с высокой прочностью и стойким блеском",
		popularityRank: 1, isFavoriteDefault: false, category: "Наногибрид универсал",
	},
	{
		id: "estelite_asteria", key: "estelite_asteria", name: "Субмикронный композит со сферическим наполнителем",
		title: "Субмикронный композит со сферическим наполнителем", manufacturer: "Япония",
		description: "Субмикронный сферический наполнитель с выраженным эффектом оптической адаптации",
		popularityRank: 2, isFavoriteDefault: true, category: "Субмикронный",
	},
	{
		id: "gradia_direct", key: "gradia_direct", name: "Микрогибридный композит с опалесценцией",
		title: "Микрогибридный композит с опалесценцией", manufacturer: "Япония",
		description: "Микрогибридный композит для естественной эстетики живого зуба",
		popularityRank: 3, isFavoriteDefault: false, category: "Микрогибрид",
	},
	{
		id: "harmonize", key: "harmonize", name: "Адаптивный наногибридный композит",
		title: "Адаптивный наногибридный композит", manufacturer: "США",
		description: "Наногибридный композит с адаптивным светорассеянием частиц",
		popularityRank: 4, isFavoriteDefault: false, category: "Наногибрид адаптивный",
	},
	{
		id: "charisma_classic", key: "charisma_classic", name: "Микрогибридный композит классический",
		title: "Микрогибридный композит классический", manufacturer: "Германия",
		description: "Микрогибрид второго поколения с хорошей полируемостью",
		popularityRank: 5, isFavoriteDefault: false, category: "Микрогибрид",
	},
	{
		id: "ceram_x_sphere_tec", key: "ceram_x_sphere_tec", name: "Композит со сферическим гранулированным наполнителем",
		title: "Композит со сферическим гранулированным наполнителем", manufacturer: "Германия",
		description: "Гранулированный сферический наполнитель для лёгкой адаптации без прилипания",
		popularityRank: 6, isFavoriteDefault: false, category: "Сферический наполнитель",
	},
	{
		id: "brilliant_everglow", key: "brilliant_everglow", name: "Субмикронный гибридный композит",
		title: "Субмикронный гибридный композит", manufacturer: "Швейцария",
		description: "Субмикронный гибрид с пластичным моделированием и стойким блеском",
		popularityRank: 7, isFavoriteDefault: false, category: "Субмикронный гибрид",
	},
	{
		id: "tetric_n_ceram", key: "tetric_n_ceram", name: "Наногибрид для высокопрочных реставраций",
		title: "Наногибрид для высокопрочных реставраций", manufacturer: "Лихтенштейн",
		description: "Наногибрид с оптимизированной матрицей для жевательной и фронтальной групп",
		popularityRank: 8, isFavoriteDefault: false, category: "Наногибрид",
	},
	{
		id: "omnichroma", key: "omnichroma", name: "Композит со структурным цветом",
		title: "Композит со структурным цветом", manufacturer: "Япония",
		description: "Структурный цвет без химических пигментов, универсальный подбор оттенка",
		popularityRank: 9, isFavoriteDefault: false, category: "Структурный цвет",
	},
	{
		id: "esthet_x_hd", key: "esthet_x_hd", name: "Микроматричный композит высокой плотности",
		title: "Микроматричный композит высокой плотности", manufacturer: "США",
		description: "Микроматричный композит для художественных реставраций",
		popularityRank: 10, isFavoriteDefault: false, category: "Микроматричный",
	},
	{
		id: "grandio_admira", key: "grandio_admira", name: "Ормокер / наногибрид с низкой усадкой",
		title: "Ормокер / наногибрид с низкой усадкой", manufacturer: "Германия",
		description: "Композит на основе кремнийорганической матрицы со сверхнизкой полимеризационной усадкой",
		popularityRank: 11, isFavoriteDefault: false, category: "Ормокер / Наногибрид",
	},
	{
		id: "enamel_plus_hri", key: "enamel_plus_hri", name: "Эмалево-преломляющий композит",
		title: "Эмалево-преломляющий композит", manufacturer: "Италия",
		description: "Композит с коэффициентом преломления, близким к натуральной эмали",
		popularityRank: 12, isFavoriteDefault: false, category: "Эмалево-преломляющий",
	},
	{
		id: "clearfil_majesty_es2", key: "clearfil_majesty_es2", name: "Наногибридный композит шкалы VITA",
		title: "Наногибридный композит шкалы VITA", manufacturer: "Япония",
		description: "Точный подбор оттенков по шкале VITA с эффектом светорассеяния",
		popularityRank: 13, isFavoriteDefault: false, category: "Наногибрид VITA",
	},
	{
		id: "spectrum_tph3", key: "spectrum_tph3", name: "Субмикронный гибрид для полостей I–V",
		title: "Субмикронный гибрид для полостей I–V", manufacturer: "Германия",
		description: "Субмикронный гибридный композит для реставраций всех классов полостей",
		popularityRank: 14, isFavoriteDefault: false, category: "Субмикронный гибрид",
	},
	{
		id: "dentlight", key: "dentlight", name: "Микрогибридный светоотверждаемый композит (РФ)",
		title: "Микрогибридный светоотверждаемый композит (РФ)", manufacturer: "Россия",
		description: "Отечественный светоотверждаемый микрогибридный композит, рентгеноконтрастный",
		popularityRank: 15, isFavoriteDefault: false, category: "Микрогибрид РФ",
	},
	{
		id: "sdr_plus_bulk_fill", key: "sdr_plus_bulk_fill", name: "Текучий композит объёмного внесения до 4 мм",
		title: "Текучий композит объёмного внесения до 4 мм", manufacturer: "Германия",
		description: "Базовый текучий композит с самовыравниванием и слоем внесения до 4 мм",
		popularityRank: 16, isFavoriteDefault: false, category: "Объёмное внесение",
	},
];
