# DENTE Dental CRM — установка и работа на macOS

Пакет устанавливает DENTE Dental CRM на компьютеры Apple Mac (Mac mini, iMac, MacBook) с процессорами Apple Silicon (`/opt/homebrew`) и Intel (`/usr/local`) под управлением macOS 12–15.

## Режимы работы и порты (стандарт 08V)

Установщик поддерживает четыре роли узла через флаг `--mode`:
- `solo_local` — один компьютер, база PostgreSQL 18 и сервер работают локально на `127.0.0.1`.
- `server_host` — главный компьютер клиники на 2–15 кабинетов с защищённым доступом по сети клиники (`https://dente.local:4443`) и подключением кабинетов по 6-значному коду.
- `client_workstation` — кабинет врача или второй ресепшен без локальной базы PostgreSQL 18.
- `cloud_saas` — работа с облаком без локальной базы.

| Порт | Протокол | Назначение | Доступ |
| :--- | :---: | :--- | :--- |
| **4443** | TCP | Основной HTTPS и WebSocket вход клиники (`dente.local:4443`) | Локальная сеть клиники |
| **4100** | TCP | Локальный сервер приложения на этом Mac | Только `127.0.0.1` |
| **4101** | UDP | Автопоиск главного компьютера клиники | Локальная сеть |
| **5353** | UDP | Обнаружение по имени `dente.local` (Bonjour / mDNS) | Локальная сеть |
| **5432 / 5438** | TCP | PostgreSQL 18 (резервный порт 5438 при конфликте) | Только `127.0.0.1` |

## Профили памяти (включая Mac с 4 ГБ ОЗУ)

Скрипты `install-macos.sh` и `db-preflight.sh` автоматически определяют объём памяти Mac через `sysctl -n hw.memsize` (или принимают `--ram-tier`):
- `potato` (до 4.5 ГБ): `shared_buffers = 128MB`, `max_connections = 15`, `PG_POOL_MAX = 5`, `NODE_OPTIONS = --max-old-space-size=1024`.
- `standard` (до 10 ГБ): `shared_buffers = 256MB`, `max_connections = 25`, `PG_POOL_MAX = 8`, `NODE_OPTIONS = --max-old-space-size=1024`.
- `pro` (от 10 ГБ): `shared_buffers = 256MB`, `max_connections = 25`, `PG_POOL_MAX = 10`, `NODE_OPTIONS = --max-old-space-size=1536`.

## Состав пакета `installer/macos/`

| Файл | Назначение |
| :--- | :--- |
| `install-macos.sh` | Установщик: проверяет Homebrew, Node.js (>= 20) и PostgreSQL 18, создаёт `dente.env`, сертификаты `lan-tls/` и регистрирует LaunchAgent `com.dente.crm`. |
| `db-preflight.sh` | Проверка БД перед стартом: очищает зависший `postmaster.pid`, переключает 5432 на 5438 при конфликте, задаёт `listen_addresses = '127.0.0.1'` и проверяет роль `dental` (`NOSUPERUSER NOBYPASSRLS`). |
| `service-runner.sh` | Стартовый скрипт под `launchd`: подгружает `PATH` Homebrew и `NODE_OPTIONS`, запускает `db-preflight.sh` и передаёт управление `service-bootstrap.mjs`. |
| `service-bootstrap.mjs` | Тонкая обёртка над `installer/shared/service-bootstrap-core.mjs` и `lan-tls-bootstrap.mjs`. |
| `com.dente.crm.plist` | Шаблон службы `launchd` с портами `4443` / `4100` / `4101` / `5353`. |
| `setup-dente-network-macos.sh` | Аудит портов, брандмауэра `socketfilterfw`, доступа к локальной сети на macOS 15 и импорта локального корневого сертификата. |
| `manage-macos.sh` | Управление службой: `status`, `start`, `stop`, `restart`, `logs`, `doctor`. |
| `Dente.command` | Ярлык для запуска из Finder и Рабочего стола: при необходимости поднимает службу и открывает `https://localhost:4443`. |
| `uninstall-macos.sh` | Безопасное удаление: останавливает службу, сохраняет архив базы на Рабочем столе и оставляет данные на месте без флага `--purge-data`. |

## Быстрый старт

```bash
# Главный компьютер клиники (режим по умолчанию)
bash installer/macos/install-macos.sh --mode server_host

# Один компьютер врача без публикации в сеть
bash installer/macos/install-macos.sh --mode solo_local

# Проверка сети и брандмауэра
bash installer/macos/setup-dente-network-macos.sh

# Управление службой
./installer/macos/manage-macos.sh status
./installer/macos/manage-macos.sh doctor
```

После установки откройте `https://localhost:4443` (или ярлык `Dente CRM.command` на Рабочем столе). Для подключения остальных кабинетов возьмите 6-значный код в разделе «Настройки → Сеть и режим работы».

## Безопасное удаление

```bash
bash installer/macos/uninstall-macos.sh
```

Архив с базой пациентов сохраняется на Рабочем столе (`~/Desktop/DenteCRM_Backup_<дата>.tar.gz`). Чтобы удалить каталог данных `~/Library/Application Support/DenteCRM`, передайте флаг `--purge-data`.
