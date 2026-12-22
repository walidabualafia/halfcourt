.DEFAULT_GOAL := help
.PHONY: help dev test image tools syntax pin plan deploy tunnel
INVENTORY ?= infra/inventory.ini
PLAY := .venv/bin/ansible-playbook -i $(INVENTORY) infra/deploy.yml
export IMAGE

help:
	@echo 'App       make dev | test | image'
	@echo 'Jetson    make tools | syntax | pin IMAGE=ghcr.io/owner/halfcourt@sha256:... | plan | deploy | tunnel'

dev:
	node --watch server.js

test:
	node --test

image:
	docker build -t halfcourt:dev .

tools:
	uv venv --allow-existing --python 3.12 .venv
	uv pip install --python .venv/bin/python -r infra/requirements.txt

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
