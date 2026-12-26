export function dentalTermPattern(source: string): RegExp {
	return new RegExp(
		`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`,
		"giu",
	);
}

export const spokenToothNumberMap: Array<[RegExp, string]> = [
	[dentalTermPattern(String.raw`один\s+один|одиннадцат(?:ый|ого|ом)?`), "11"],
	[dentalTermPattern(String.raw`один\s+два|двенадцат(?:ый|ого|ом)?`), "12"],
	[dentalTermPattern(String.raw`один\s+три|тринадцат(?:ый|ого|ом)?`), "13"],
	[dentalTermPattern(String.raw`один\s+четыре|четырнадцат(?:ый|ого|ом)?`), "14"],
	[dentalTermPattern(String.raw`один\s+пять|пятнадцат(?:ый|ого|ом)?`), "15"],
	[dentalTermPattern(String.raw`один\s+шесть|шестнадцат(?:ый|ого|ом)?`), "16"],
	[dentalTermPattern(String.raw`один\s+семь|семнадцат(?:ый|ого|ом)?`), "17"],
	[dentalTermPattern(String.raw`один\s+восемь|восемнадцат(?:ый|ого|ом)?`), "18"],
	[dentalTermPattern(String.raw`два\s+один|двадцать\s+перв(?:ый|ого|ом)?`), "21"],
	[dentalTermPattern(String.raw`два\s+два|двадцать\s+втор(?:ой|ого|ом)?`), "22"],
	[dentalTermPattern(String.raw`два\s+три|двадцать\s+трет(?:ий|ьего|ьем)?`), "23"],
	[dentalTermPattern(String.raw`два\s+четыре|двадцать\s+четверт(?:ый|ого|ом)?`), "24"],
	[dentalTermPattern(String.raw`два\s+пять|двадцать\s+пят(?:ый|ого|ом)?`), "25"],
	[dentalTermPattern(String.raw`два\s+шесть|двадцать\s+шест(?:ой|ого|ом)?`), "26"],
	[dentalTermPattern(String.raw`два\s+семь|двадцать\s+седьм(?:ой|ого|ом)?`), "27"],
	[dentalTermPattern(String.raw`два\s+восемь|двадцать\s+восьм(?:ой|ого|ом)?`), "28"],
	[dentalTermPattern(String.raw`три\s+один|тридцать\s+перв(?:ый|ого|ом)?`), "31"],
	[dentalTermPattern(String.raw`три\s+два|тридцать\s+втор(?:ой|ого|ом)?`), "32"],
	[dentalTermPattern(String.raw`три\s+три|тридцать\s+трет(?:ий|ьего|ьем)?`), "33"],
	[dentalTermPattern(String.raw`три\s+четыре|тридцать\s+четверт(?:ый|ого|ом)?`), "34"],
	[dentalTermPattern(String.raw`три\s+пять|тридцать\s+пят(?:ый|ого|ом)?`), "35"],
	[dentalTermPattern(String.raw`три\s+шесть|тридцать\s+шест(?:ой|ого|ом)?`), "36"],
	[dentalTermPattern(String.raw`три\s+семь|тридцать\s+седьм(?:ой|ого|ом)?`), "37"],
	[dentalTermPattern(String.raw`три\s+восемь|тридцать\s+восьм(?:ой|ого|ом)?`), "38"],
	[dentalTermPattern(String.raw`четыре\s+один|сорок\s+перв(?:ый|ого|ом)?`), "41"],
	[dentalTermPattern(String.raw`четыре\s+два|сорок\s+втор(?:ой|ого|ом)?`), "42"],
	[dentalTermPattern(String.raw`четыре\s+три|сорок\s+трет(?:ий|ьего|ьем)?`), "43"],
	[dentalTermPattern(String.raw`четыре\s+четыре|сорок\s+четверт(?:ый|ого|ом)?`), "44"],
	[dentalTermPattern(String.raw`четыре\s+пять|сорок\s+пят(?:ый|ого|ом)?`), "45"],
	[dentalTermPattern(String.raw`четыре\s+шесть|сорок\s+шест(?:ой|ого|ом)?`), "46"],
	[dentalTermPattern(String.raw`четыре\s+семь|сорок\s+седьм(?:ой|ого|ом)?`), "47"],
	[dentalTermPattern(String.raw`четыре\s+восемь|сорок\s+восьм(?:ой|ого|ом)?`), "48"],
];

export const spokenAnatomicToothQuadrants = [
	{
		archPattern: String.raw`верхн(?:яя|ей|юю|ий|его|ем)?`,
		sidePattern: String.raw`прав(?:ая|ой|ую|ый|ого|ом)?`,
		quadrant: "1",
	},
	{
		archPattern: String.raw`верхн(?:яя|ей|юю|ий|его|ем)?`,
		sidePattern: String.raw`лев(?:ая|ой|ую|ый|ого|ом)?`,
		quadrant: "2",
	},
	{
		archPattern: String.raw`нижн(?:яя|ей|юю|ий|его|ем)?`,
		sidePattern: String.raw`лев(?:ая|ой|ую|ый|ого|ом)?`,
		quadrant: "3",
	},
	{
		archPattern: String.raw`нижн(?:яя|ей|юю|ий|его|ем)?`,
		sidePattern: String.raw`прав(?:ая|ой|ую|ый|ого|ом)?`,
		quadrant: "4",
	},
];

export const spokenAnatomicToothPositions: Array<[string, string]> = [
	["1", String.raw`единиц(?:а|ы|у|ей|е)?|перв(?:ый|ого|ому|ым|ом)?`],
	[
		"2",
		String.raw`двойк(?:а|и|у|ой|е)?|двоечк(?:а|и|у|ой|е)?|втор(?:ой|ого|ому|ым|ом)?`,
	],
	[
		"3",
		String.raw`тройк(?:а|и|у|ой|е)?|клык(?:а|ом|е)?|трет(?:ий|ьего|ьему|ьим|ьем)?`,
	],
	[
		"4",
		String.raw`четверк(?:а|и|у|ой|е)?|четверочк(?:а|и|у|ой|е)?|четверт(?:ый|ого|ому|ым|ом)?`,
	],
	[
		"5",
		String.raw`пятерк(?:а|и|у|ой|е)?|пятерочк(?:а|и|у|ой|е)?|пят(?:ый|ого|ому|ым|ом)?`,
	],
	["6", String.raw`шестер(ка|ки|ку|кой|ке)?|шест(?:ой|ого|ому|ым|ом)?`],
	["7", String.raw`семерк(?:а|и|у|ой|е)?|седьм(?:ой|ого|ому|ым|ом)?`],
	["8", String.raw`восьмерк(?:а|и|у|ой|е)?|восьм(?:ой|ого|ому|ым|ом)?`],
];

export const spokenAnatomicToothMap: Array<[RegExp, string]> =
	spokenAnatomicToothQuadrants.flatMap(
		({ archPattern, sidePattern, quadrant }) =>
			spokenAnatomicToothPositions.flatMap(([position, positionPattern]) => {
				const replacement = `зуб ${quadrant}${position}`;
				const pairs: Array<[RegExp, string]> = [
					[
						dentalTermPattern(
							String.raw`${archPattern}\s+${sidePattern}\s+(?:${positionPattern})`,
						),
						replacement,
					],
					[
						dentalTermPattern(
							String.raw`${sidePattern}\s+${archPattern}\s+(?:${positionPattern})`,
						),
						replacement,
					],
					[
						dentalTermPattern(
							String.raw`(?:${positionPattern})\s+${archPattern}\s+${sidePattern}`,
						),
						replacement,
					],
				];
				return pairs;
			}),
	);
