/**
 * @file securityConstants.ts
 * @description Черные списки критических файлов, расширений и опасных команд ОС (Red Team Guard).
 */

export const FORBIDDEN_SYSTEM_SUBPATHS: readonly string[][] = [
	["windows", "system32", "config"],
	["windows", "system32", "sam"],
	["windows", "system32", "system"],
	["windows", "system32", "security"],
	["windows", "system32", "software"],
	["windows", "system32", "drivers", "etc"],
	["start menu", "programs", "startup"],
	["etc", "passwd"],
	["etc", "shadow"],
	["etc", "sudoers"],
];

export const FORBIDDEN_DIRECTORY_SEGMENTS: ReadonlySet<string> = new Set([
	".ssh",
	".aws",
	".git",
	"pgdata",
]);

export const FORBIDDEN_BASENAMES: ReadonlySet<string> = new Set([
	"ntuser.dat",
	"pagefile.sys",
	"hiberfil.sys",
	"swapfile.sys",
	"vault.secrets.bin",
	"id_rsa",
	"id_ed25519",
	".bash_history",
	".bashrc",
	".zshrc",
]);

export const FORBIDDEN_EXECUTABLE_EXTENSIONS: readonly string[] = [
	".exe",
	".bat",
	".cmd",
	".ps1",
	".vbs",
	".vbe",
	".js",
	".mjs",
	".cjs",
	".jse",
	".wsf",
	".wsh",
	".dll",
	".sys",
	".com",
	".scr",
	".pif",
	".msi",
	".reg",
	".hta",
	".cpl",
	".jar",
];

/** Script extensions allowed when EDITING existing workspace files outside system dirs. */
export const EDITABLE_SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
	".ps1",
	".bat",
	".cmd",
	".js",
	".mjs",
	".cjs",
]);

/** Strict allowlist of non-interpreter diagnostic utilities allowed in custom workstation checks. */
export const ALLOWED_CUSTOM_DIAGNOSTIC_BINARIES: ReadonlySet<string> = new Set([
	"ping",
	"ping.exe",
	"ipconfig",
	"ipconfig.exe",
	"ifconfig",
	"nslookup",
	"nslookup.exe",
	"tracert",
	"tracert.exe",
	"traceroute",
	"netstat",
	"netstat.exe",
	"hostname",
	"hostname.exe",
	"whoami",
	"whoami.exe",
	"arp",
	"arp.exe",
	"route",
	"route.exe",
	"systeminfo",
	"systeminfo.exe",
	"sc",
	"sc.exe",
	"lsusb",
	"scanimage",
	"uname",
]);

export const DANGEROUS_COMMAND_PATTERNS: readonly RegExp[] = [
	/\brm\s+-rf\s+[/\\]/i,
	/\bformat\s+[a-z]:/i,
	/\bdel(?:ete)?\b.*(?:^|[\s"'\\/])windows(?:[\\/]|$)/i,
	/\bdel\b.*(?:\*\.\*|\/[sq]\b)/i,
	/\brobocopy(?:\.exe)?\b.*\/mir\b/i,
	/\bcmd(?:\.exe)?\s+\/[ck]\b/i,
	/\bnode(?:\.exe)?\b[^|;&]*\s(?:-e|--eval|-p|--print)\b/i,
	/\bpython(?:3)?(?:\.exe)?\b[^|;&]*\s-c\b/i,
	/\breg\s+(delete|add|copy|save|restore)\s+hklm/i,
	/\bnet\s+user\s+.*\/add/i,
	/\bvssadmin\s+delete\s+shadows/i,
	/\bpowershell(?:\.exe)?\b[^|;&]*\s-(?:e|en|enc|enco|encodedcommand)\b/i,
	/\binvoke-expression\b/i,
	/\bdownloadstring\b/i,
	/\biwr\s+.*\|\s*iex\b/i,
	/\bcurl\s+.*\|\s*(bash|sh|cmd|powershell)\b/i,
	/\bcertutil(\.exe)?\s+.*-urlcache/i,
	/\bbitsadmin(\.exe)?\s+\/transfer/i,
	/\brundll32(\.exe)?\b/i,
	/\bmshta(\.exe)?\b/i,
	/\b(cscript|wscript)(\.exe)?\b/i,
	/\bshutdown(\.exe)?\s+.*\/[sr]/i,
	/\b(Restart-Computer|Stop-Computer)\b/i,
	/\bRemove-Item\b(?=.*(?:-Recurse|-r\b)).*(?:["'\s]|^)(?:[a-zA-Z]:[\\/]?|\/|(?:[a-zA-Z]:)?[\\/]+(?:windows|program files(?:\s*\(x86\))?))(?:["'\s\\/]|$)/i,
	/\bRemove-Item\b.*(?:[a-zA-Z]:)?[\\/]+(?:windows|program files(?:\s*\(x86\))?)(?:[\\/]|$)/i,
	/\bicacls(\.exe)?\s+.*\/grant/i,
	/\btakeown(\.exe)?\b/i,
	/\bnetsh(\.exe)?\s+advfirewall/i,
];
