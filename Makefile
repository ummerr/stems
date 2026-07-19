# Stems — local-first stem splitter
# Usage: make install | make dev | make test | make lint

.DEFAULT_GOAL := help
SHELL := /bin/bash

BACKEND_DIR := backend
FRONTEND_DIR := frontend
VENV := $(BACKEND_DIR)/.venv
PYTHON := $(VENV)/bin/python
PIP := $(VENV)/bin/pip

.PHONY: help install install-backend install-frontend dev dev-backend dev-frontend test test-backend test-frontend lint lint-backend lint-frontend format clean

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

install: ## Verify deps, build backend venv, install frontend packages
	@bash scripts/install_dependencies.sh

install-backend: ## Create venv and install backend packages
	@python3 -m venv $(VENV)
	@$(PIP) install --upgrade pip >/dev/null
	@$(PIP) install -e "$(BACKEND_DIR)[dev]"

install-frontend: ## Install frontend packages
	@cd $(FRONTEND_DIR) && npm install

dev: ## Start backend + frontend together
	@bash scripts/dev.sh

dev-backend: ## Start only the backend (uvicorn, :8000)
	@$(PYTHON) -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --app-dir $(BACKEND_DIR)

dev-frontend: ## Start only the frontend (vite, :5173)
	@cd $(FRONTEND_DIR) && npm run dev

test: test-backend ## Run the default test suite (backend, no ML model)

test-backend: ## Run backend unit tests (fake engine, no Demucs)
	@$(VENV)/bin/pytest $(BACKEND_DIR)/tests -m "not slow" -q

test-integration: ## Run the optional slow integration test (real Demucs)
	@$(VENV)/bin/pytest $(BACKEND_DIR)/tests -m slow -q

test-frontend: ## Run frontend unit tests
	@cd $(FRONTEND_DIR) && npm run test -- --run

lint: lint-backend lint-frontend ## Lint backend + frontend

lint-backend: ## Ruff lint backend
	@$(VENV)/bin/ruff check $(BACKEND_DIR)

lint-frontend: ## Typecheck + eslint frontend
	@cd $(FRONTEND_DIR) && npm run typecheck && npm run lint

format: ## Auto-format backend (ruff) and frontend (prettier)
	@$(VENV)/bin/ruff format $(BACKEND_DIR)
	@$(VENV)/bin/ruff check --fix $(BACKEND_DIR)
	@cd $(FRONTEND_DIR) && npm run format

clean: ## Remove venv, node_modules, caches (keeps user data)
	@rm -rf $(VENV) $(FRONTEND_DIR)/node_modules $(FRONTEND_DIR)/dist
	@find $(BACKEND_DIR) -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
	@rm -rf $(BACKEND_DIR)/.pytest_cache $(BACKEND_DIR)/.ruff_cache
