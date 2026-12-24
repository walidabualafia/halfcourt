.DEFAULT_GOAL := help
.PHONY: help dev test image tools syntax pin plan deploy tunnel
INVENTORY ?= infra/inventory.ini
ANSIBLE_PYTHON := $(shell cat .python-version)
ANSIBLE_ENV := .ansible/venv-$(ANSIBLE_PYTHON)
PLAY := $(ANSIBLE_ENV)/bin/ansible-playbook -i $(INVENTORY) infra/deploy.yml
export IMAGE

help:
	@echo 'App       make dev | test | image'
	@echo 'ESPN      make espn | espn-config | backtest'
	@echo 'Jetson    make tools | syntax | pin IMAGE=ghcr.io/owner/halfcourt@sha256:... | plan | deploy | tunnel'

dev:
	node --watch server.js

test:
	node --test

image:
	docker build -t halfcourt:dev .

tools:
	uv venv --allow-existing --python $(ANSIBLE_PYTHON) $(ANSIBLE_ENV)
	uv pip install --python $(ANSIBLE_ENV)/bin/python -r infra/requirements.txt

syntax:
	$(PLAY) --syntax-check

pin:
	@node -e "const ref = process.env.IMAGE || ''; if (!/^ghcr[.]io\/[a-z0-9_.-]+\/[a-z0-9_.-]+@sha256:[a-f0-9]{64}$$/.test(ref)) throw Error('Expected a GHCR repository and digest'); require('node:fs').writeFileSync('infra/release.yml', 'halfcourt_image: ' + ref + '\\n')"

plan: infra/release.yml
	$(PLAY) -e @infra/release.yml --check --diff

deploy: infra/release.yml
	$(PLAY) -e @infra/release.yml

tunnel:
	ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:18080:127.0.0.1:18080 jetson

.PHONY: espn-config espn backtest
espn-config:
	python3 tools/setup_espn.py

espn:
	@test -f "$$HOME/.config/halfcourt/espn.json" || python3 tools/setup_espn.py
	@umask 077; mkdir -p "$$HOME/.local/share/halfcourt"
	HALFCOURT_HISTORY_FILE="$${HALFCOURT_HISTORY_FILE:-$$HOME/.local/share/halfcourt/history.sqlite}" HALFCOURT_ESPN_FILE="$$HOME/.config/halfcourt/espn.json" node server.js

backtest:
	@test -f "$$HOME/.config/halfcourt/espn.json" || python3 tools/setup_espn.py
	@HALFCOURT_ESPN_FILE="$$HOME/.config/halfcourt/espn.json" node tools/backtest.js
