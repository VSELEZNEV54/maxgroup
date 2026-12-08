.PHONY: init build up up-local preview sync refresh-offers test test-local check-urls logs stop
export RELEASE_AUTHOR ?= $(shell git config user.name || whoami)
export RELEASE_ID ?= $(shell python3 deploy/release.py id)
export RELEASE_COMMIT ?= $(shell git rev-parse HEAD)
export RELEASE_TITLE ?= $(shell git log -1 --format=%s) · рабочая сборка
init:
	@python3 deploy/init_env.py
build:
	docker build --build-context calculator=./src/js --build-context taxonomy=./data/seo-migration -t maxgroup-next:local frontend
	docker build --build-arg MAXGROUP_HOME_BRAND_PREVIEW --target app -t maxgroup-app:local .
	docker build --build-arg MAXGROUP_HOME_BRAND_PREVIEW --target proxy -t maxgroup-nginx:local .
up: init
	@python3 deploy/compose_lock.py write $(MAKE) up-local
up-local: build
	python3 deploy/release.py tag "$(RELEASE_ID)"
	docker compose up --no-build -d chat-model
	docker compose up --no-build -d --wait nginx worker-crm worker-import beat office-worker
	docker compose exec -T office-worker node server/reprice.ts
.PHONY: restore-release
restore-release:
	@python3 deploy/compose_lock.py write python3 deploy/release.py restore "$(RELEASE)"
preview: up
	docker compose logs --follow --tail=0 frontend web
sync: up
refresh-offers:
	docker run --rm --user "$$(id -u):$$(id -g)" -v "$(CURDIR):/project" -w /project node:24-bookworm-slim node tools/refresh-model-offers.mjs
	$(MAKE) up
test: init
	@python3 deploy/compose_lock.py read $(MAKE) test-local
test-local:
	python3 deploy/test_office.py
	docker run --rm -v "$(CURDIR)/deploy/indexnow:/opt/indexnow:ro" node:24-bookworm-slim node --test /opt/indexnow/worker.test.ts
	docker compose exec -T web python manage.py check
	docker compose exec -T web python manage.py makemigrations --check --dry-run
	docker compose exec -T web python manage.py test backend --settings=backend.test_settings
	docker compose exec -T web python - http://nginx < deploy/check_frontend.py
check-urls:
	@python3 deploy/compose_lock.py read docker compose exec -T web python - /app/release http://nginx --next < deploy/check_urls.py
logs:
	docker compose logs --tail=100 frontend web worker-crm worker-import beat office-worker
stop:
	@python3 deploy/compose_lock.py write docker compose stop
