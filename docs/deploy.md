# Выкладка на собственный сервер

Новый выпуск работает на сервере с Docker: на отдельном VPS или в основной системе прежнего сервера, где старый сайт остаётся в своём контейнере ([Общий сервер со старым сайтом](#общий-сервер-со-старым-сайтом)). До переключения DNS старый сайт продолжает работать, после переключения он остаётся резервом для возврата. Порядок работ: подготовка сервера, стенд на техническом домене, приёмка, переключение домена и работы после него. Каталог и формы проверяются на стенде до того, как на сервер придёт рабочий трафик.

Файлы для сервера лежат в [`deploy/server`](../deploy/server). Выпуск собирает и доставляет GitHub Actions, сервер получает проверенные образы по digest. [Скрипт выпуска](../deploy/activate.sh) · [Пакет переходов со старых адресов](domain-migration.md) · [SEO-приёмка](seo-launch.md)

## Что запросить у заказчика

| Что | Зачем |
|---|---|
| VPS: Ubuntu 24.04 LTS, amd64, 2 vCPU, 4 ГБ RAM, 40 ГБ NVMe, публичный IPv4, вход root по SSH-ключу | Сайт, админка, база, очереди и внешний Nginx на одной машине |
| Доступ к DNS `maxgroupvl.ru` в REG.RU или исполнитель на время работ | Запись `new.maxgroupvl.ru` для стенда, TXT для сертификата, A-записи при переключении |
| Доступ к CDN Timeweb, через который сейчас открывается `www`, или согласие отказаться от CDN | Направить `www` на новый сервер |
| Почта для уведомлений Let's Encrypt | Письма об истечении сертификата |
| Доступ к Яндекс.Вебмастеру, Search Console и Метрике | Проверки после переключения |
| Адрес и токен выгрузки каталога, если машины должны обновляться автоматически | `CATALOG_FEED_URL`, `CATALOG_FEED_SOURCE`, `CATALOG_FEED_TOKEN` |

Профиль Битрикс24 уже подготовлен на прежнем сервере и переносится при переключении, см. шаг 5.

## Размер сервера

Замер локального стека 8 декабря 2026 года без нагрузки:

| Сервис | Память |
|---|---:|
| Django `web` и воркеры Celery `worker-crm`, `worker-import`, `beat` | 0,7 ГБ |
| PostgreSQL, Next.js, `office-worker`, Redis, Nginx | 0,3 ГБ |
| Итого | ≈ 1 ГБ |

Рекомендуемый сервер — 2 vCPU, 4 ГБ памяти и 40 ГБ диска. Запас памяти нужен на посетителей, импорт каталога и выкладку новой версии, `bootstrap.sh` дополнительно включает swap на 4 ГБ. На диске размещаются около 2,5 ГБ образов на каждый выпуск, база около 0,7 ГБ, архив фото лотов и копии базы, которые создаются перед каждым выпуском и ежедневно. Образы прежних выпусков не удаляются автоматически, команда очистки приведена в разделе «Эксплуатация».

ИИ-ответы в чате выключены. Чат сайта принимает вопрос и контакты без модели. Модель Qwen (сервис `chat-model`) включается отдельно профилем `ai` и потребует ещё около 2,2 ГБ памяти и двух ядер.

## 1. Подготовка сервера

На своём компьютере, из корня репозитория, создайте отдельный ключ, через который GitHub будет выкладывать выпуски. Скопируйте на сервер скрипты, пакет переходов и образец окружения:

```sh
ssh-keygen -t ed25519 -N '' -C github-actions-maxgroup -f ~/.ssh/maxgroup_deploy
scp -r deploy/server root@НОВЫЙ_IP:/root/maxgroup-server
scp -r data/seo-migration/nginx root@НОВЫЙ_IP:/root/maxgroup-server/seo-stage
scp .env.example root@НОВЫЙ_IP:/root/maxgroup-server/
ssh root@НОВЫЙ_IP "DEPLOY_PUBKEY='$(cat ~/.ssh/maxgroup_deploy.pub)' bash /root/maxgroup-server/bootstrap.sh"
```

`bootstrap.sh` выполняет подготовку:

- ставит Docker с Compose и Nginx из репозитория nginx.org с модулем njs, нужным пакету переходов, а также certbot;
- создаёт пользователя `deploy` в группе `docker` с ключом GitHub и каталог `/srv/maxgroup`;
- включает ротацию журналов Docker, swap и ufw: открыты SSH, 80 и 443, сайт контейнера слушает только `127.0.0.1:8000`;
- устанавливает внешний Nginx с пакетом переходов, команду `maxgroup-compose` и ежедневную копию базы в 03:30.

Повторный запуск безопасен. Группа `docker` даёт права root на этом сервере, поэтому закрытый ключ `maxgroup_deploy` храните только в секретах GitHub и у себя.

## 2. Окружение production в GitHub

В репозитории откройте **Settings → Environments** и создайте окружение `production`. В **Deployment branches** оставьте только `main`. Если выпуски должен подтверждать отдельный человек, добавьте его в **Required reviewers**.

| Тип | Имя | Значение |
|---|---|---|
| Variable | `DEPLOY_HOST` | IP нового сервера |
| Variable | `DEPLOY_USER` | `deploy` |
| Variable | `DEPLOY_PORT` | `22` или порт SSH сервера |
| Secret | `DEPLOY_SSH_KEY` | Содержимое `~/.ssh/maxgroup_deploy`, закрытая часть |
| Secret | `DEPLOY_KNOWN_HOSTS` | Вывод `ssh-keyscan -p 22 -t ed25519 НОВЫЙ_IP` |
| Variable | `DEPLOY_ROOT` | Каталог выпусков, если он отличается от `/srv/maxgroup` |

Перед сохранением сверьте отпечаток ключа сервера из `ssh-keyscan` с отпечатком в консоли провайдера или с тем, что показал первый вход по SSH. Образы публикуются в GHCR как `ghcr.io/vseleznev54/maxgroup-app`, `-next` и `-nginx`. Если после первого выпуска пакеты окажутся закрытыми, выполните на сервере от имени `deploy` команду `docker login ghcr.io` с токеном, у которого есть только право `read:packages`.

## 3. Стенд на техническом домене

В DNS добавьте A-запись `new.maxgroupvl.ru` с IP нового сервера. После её появления выполните на сервере:

```sh
cd /root/maxgroup-server
python3 make_env.py --template .env.example --stage new.maxgroupvl.ru
chown deploy:deploy /srv/maxgroup/.env
CERTBOT_EMAIL=почта@заказчика bash enable-site.sh stage new.maxgroupvl.ru
```

`make_env.py` создаёт `/srv/maxgroup/.env` со случайными паролями базы, ключом Django и паролем администратора. Стенд закрыт от индексации (`SITE_INDEXABLE=0` и заголовок `X-Robots-Tag`), заявки остаются в базе (`CRM_ENABLED=0`), IndexNow и Метрика выключены. Файл CRM-профиля на стенд не переносите: `activate.sh` подключает его автоматически, если файл есть.

Первый выпуск: **Actions → «Max Group · CI и выпуск» → Run workflow**, ветка `main`, отметка «Развернуть проверенный выпуск». Workflow проверяет код, публикует образы и запускает `activate.sh` на сервере.

## 4. Приёмка стенда

| Проверка | Как |
|---|---|
| Выпуск прошёл проверку | В журнале workflow есть строка «Выпуск … прошёл проверку». На сервере `maxgroup-compose ps` показывает все сервисы `healthy`. |
| Публичные страницы | Главная, каталог Японии, Кореи и Китая, карточка лота, калькулятор, доставка, блог, 404. Телефон и компьютер. |
| Вход в админку | `https://new.maxgroupvl.ru/admin/`, логин `LOCAL_ADMIN_USER`, пароль `LOCAL_ADMIN_PASSWORD` из `/srv/maxgroup/.env`. Сразу задайте владельцу свой пароль: `maxgroup-compose exec web python manage.py changepassword manager`. После этого пароль из `.env` перестаёт действовать. Стенд и рабочий домен используют одну базу, поэтому учётная запись с паролем сохраняется при переключении. Затем создайте личные учётные записи сотрудникам. |
| Заявка | Отправить форму и сообщение из чата. Обращение появляется в журнале заявок со статусом «Сохранена локально». |
| Редактирование | Изменить заголовок страницы в CMS, опубликовать, открыть анонимно, вернуть прежнюю версию. |
| Копия базы | После первой ночи в `/srv/maxgroup/backups` есть файл `daily-*.dump`. |

## 5. Переключение

**За сутки.** В DNS уменьшите TTL записей `maxgroupvl.ru` и `www` до 300 секунд. Выпустите сертификат основного домена через запись TXT: старый сайт продолжает работать, а HTTP-проверка Let's Encrypt до смены DNS невозможна.

```sh
certbot certonly --manual --preferred-challenges dns --cert-name maxgroupvl.ru -d www.maxgroupvl.ru -d maxgroupvl.ru
```

Certbot покажет два значения `_acme-challenge.maxgroupvl.ru`. Добавьте оба как TXT-записи, дождитесь их появления и продолжите.

**В день запуска**, после приёмки последнего выпуска на стенде:

1. Перенесите профиль Битрикс24 со старого сервера по закрытому каналу. Содержимое идёт напрямую между серверами и не выводится на экран. Затем создайте профиль выпуска:

   ```sh
   ssh старый-сервер 'cat /workspace/state/maxgroup-next/bitrix.env' |
     ssh root@НОВЫЙ_IP 'umask 077; cat > /srv/maxgroup/bitrix.env && chown deploy:deploy /srv/maxgroup/bitrix.env'
   ssh root@НОВЫЙ_IP "printf 'CRM_ENABLED=1\nCRM_DESTINATIONS=bitrix\nMAXGROUP_BITRIX_ENV_FILE=/srv/maxgroup/bitrix.env\n' > /srv/maxgroup/crm-release.env && chown deploy:deploy /srv/maxgroup/crm-release.env && chmod 600 /srv/maxgroup/crm-release.env"
   ```

2. Переведите окружение на рабочий домен, подключите сайт во внешнем Nginx и примените настройки повторной активацией текущего выпуска. `activate.sh` проверит CRM, сохранит копию базы и проверит выпуск.

   ```sh
   cd /root/maxgroup-server
   python3 make_env.py --production
   rm /etc/nginx/conf.d/maxgroup-stage.conf
   bash enable-site.sh production
   sudo -iu deploy bash /srv/maxgroup/current/deploy/activate.sh
   maxgroup-compose exec -T office-worker node server/check-crm.ts --bitrix-read-only
   ```

3. Проверьте новый сервер до смены DNS, подставив его IP вручную:

   ```sh
   curl -sI --resolve www.maxgroupvl.ru:443:НОВЫЙ_IP https://www.maxgroupvl.ru/
   curl -sI --resolve www.maxgroupvl.ru:443:НОВЫЙ_IP https://www.maxgroupvl.ru/cars/toyota
   curl -sI --resolve maxgroupvl.ru:80:НОВЫЙ_IP http://maxgroupvl.ru/
   ```

   Ожидается 200 на главной, один 301 на страницу категории для старого адреса и 301 на `https://www.maxgroupvl.ru/` для адреса без www.

4. Смените DNS. Для `maxgroupvl.ru` укажите A-запись с IP нового сервера. Для `www` предпочтителен вариант без CDN: удалите CNAME на CDN Timeweb и добавьте A-запись с тем же IP. Если CDN нужно оставить, укажите в его настройках новый сервер источником, протокол к источнику HTTPS и заголовок `Host: www.maxgroupvl.ru`. При HTTP к источнику внешний Nginx снова переадресует на HTTPS, и получится цикл. Добавьте в `/etc/nginx/nginx.conf` подсети CDN через `set_real_ip_from` с `real_ip_header X-Forwarded-For`, иначе ограничения чата будут считать всех посетителей одним адресом.

5. Когда DNS обновится, переведите продление сертификата на автоматическую HTTP-проверку:

   ```sh
   certbot certonly --webroot -w /var/www/letsencrypt --cert-name maxgroupvl.ru -d www.maxgroupvl.ru -d maxgroupvl.ru --force-renewal
   certbot renew --dry-run
   ```

## 6. После переключения

- Повторите проверки из шага 4 на рабочем домене. Отправьте одну согласованную тестовую заявку и найдите её в Битрикс24.
- Проверьте Вебмастер, Search Console и Метрику по таблице [«Настройки выпуска и поисковых кабинетов»](seo-launch.md#настройки-выпуска-и-поисковых-кабинетов). Отправьте `https://www.maxgroupvl.ru/sitemap.xml`.
- IndexNow включайте после проверки: `python3 make_env.py --set INDEXNOW_KEY=ключ --set INDEXNOW_MODE=live`, затем `sudo -iu deploy bash /srv/maxgroup/current/deploy/activate.sh` и `maxgroup-compose --profile seo up -d --no-deps indexnow`.
- Через неделю стабильной работы включите HSTS: раскомментируйте строку в `/etc/nginx/conf.d/maxgroup.conf`, выполните `nginx -t` и `systemctl reload nginx`.
- Перед выключением старого сервера сохраните копию его базы со старыми заявками. Не выключайте его раньше чем через две недели после переключения.

## Возврат

**К старому сайту.** Верните прежние DNS-записи: A-запись `maxgroupvl.ru` на прежний IP и CNAME `www` на CDN Timeweb. Старый сервер на время переключения не меняется. Заявки, поступившие на новый сайт, остаются в его базе и в Битрикс24. Браузеры могут помнить уже полученные постоянные переходы со старых адресов.

**К предыдущему выпуску на новом сервере.** `activate.sh` возвращает предыдущие образы сам, если проверка нового выпуска не прошла и набор миграций не изменился. Вручную: `sudo -iu deploy bash /srv/maxgroup/releases/<прежний выпуск>/deploy/activate.sh`. При изменённой схеме базы восстановление выполняется из копии в `/srv/maxgroup/backups`, с учётом заявок, поступивших после копии.

## Общий сервер со старым сайтом

Прежний сервер — VPS Timeweb Cloud MSK 40: 2 vCPU, 2 ГБ памяти, 40 ГБ диска, Ubuntu 24.04. Старый сайт работает на нём в контейнере Podman. Диск контейнера смонтирован в `/srv/maxgroup`, системный Nginx 1.24 передаёт `www.maxgroupvl.ru` в контейнер. Docker и Compose установлены в основной системе, поэтому новый выпуск размещается рядом со старым сайтом.

| Что | Как на общем сервере |
|---|---|
| Каталог выпусков | `/srv/maxgroup-site`, потому что `/srv/maxgroup` занят диском старого сайта |
| Внешний Nginx | Системный. Его `nginx.conf` и сайт старого выпуска не меняются, стенд добавляется файлом в `conf.d` |
| Межсетевой экран | Не меняется: на сервере работают правила контейнера старого сайта и агент мониторинга |
| Память | Старый сайт занимает 0,4–0,5 ГБ после блокировки робота накрутки, новый — около 1 ГБ. Остаток покрывает swap 2 ГБ |

Подготовка от root в скопированной папке `deploy/server`:

```sh
MAXGROUP_ROOT=/srv/maxgroup-site EDGE_NGINX=system FIREWALL=off DEPLOY_PUBKEY="$(cat deploy.pub)" bash bootstrap.sh
python3 make_env.py --template .env.example --stage ТЕХНИЧЕСКИЙ_ДОМЕН
chown deploy:deploy /srv/maxgroup-site/.env
bash enable-site.sh stage ТЕХНИЧЕСКИЙ_ДОМЕН
```

`bootstrap.sh` записывает каталог выпусков в `/etc/default/maxgroup`. Его читают `make_env.py`, `maxgroup-compose`, ежедневная копия базы и `push_release.sh`. Пока у `new.maxgroupvl.ru` нет записи DNS, стенд работает на имени вида `maxgroup.<IP через дефисы>.sslip.io`: сервис sslip.io возвращает IP, записанный в имени, а сертификат выпускается обычной HTTP-проверкой.

Перед переключением на этом сервере пакет переходов подключается к системному Nginx отдельной задачей. Модуль njs ставится пакетом `libnginx-mod-http-js` и загружается через `modules-enabled`, поэтому строка `load_module` из `main.conf` пакета не нужна.

## Выпуск с компьютера разработчика

Пока окружение `production` в GitHub не настроено (шаг 2), выпуск собирается и передаётся с компьютера разработчика:

```sh
make test && make check-urls
DEPLOY_SSH=maxgroup-deploy bash deploy/push_release.sh
```

`push_release.sh` собирает образы linux/amd64 из коммита HEAD в отдельной рабочей копии и передаёт их на сервер через `docker save` и `docker load`, около 1 ГБ в сжатом виде. Затем он запускает `activate.sh`: копия базы, запуск, проверка выпуска и возврат при ошибке. Незакоммиченные правки в выпуск не попадают. `DEPLOY_SSH` — запись `~/.ssh/config` для пользователя `deploy` с отдельным ключом. Образы такого выпуска хранятся только на сервере, поэтому вернуться к нему можно, пока очистка образов их не удалила.

## Эксплуатация

| Задача | Команда на сервере |
|---|---|
| Состояние сервисов | `maxgroup-compose ps` |
| Журналы | `maxgroup-compose logs --tail=200 web frontend office-worker`; внешний Nginx — `/var/log/nginx/` |
| Проверка CRM | `maxgroup-compose exec -T office-worker node server/check-crm.ts` |
| Изменить настройку | `python3 make_env.py --set КЛЮЧ=значение`, затем `sudo -iu deploy bash /srv/maxgroup/current/deploy/activate.sh` |
| Сменить пароль входа в админку | `maxgroup-compose exec web python manage.py changepassword логин`. Пароль вводится дважды и не отображается на экране. |
| Копии базы | `/srv/maxgroup/backups`: перед каждым выпуском и ежедневно `daily-*.dump`, ежедневные хранятся 14 дней |
| Освободить место | `docker image prune -af --filter until=720h` удаляет образы старше 30 дней, которые не использует ни один контейнер. При возврате к старому выпуску его образы снова загружаются из GHCR. |

Копии лежат на том же диске. Для защиты от потери сервера настройте выгрузку `/srv/maxgroup/backups` и томов `maxgroup-prod_uploads` и `maxgroup-prod_auction-photos` во внешнее хранилище. Восстановление проверяйте по разделу «Релизы, резервирование и передача» в [инструкции по сопровождению](operations.md).
