NPM := npm
NPX := npx
VSCE := node_modules/.bin/vsce

# Take the version from "make changelog <version>" and keep make from treating it as a target.
ifeq (changelog,$(firstword $(MAKECMDGOALS)))
# Tags and release notes have no leading "v", and Changie would keep one.
GIVEN := $(word 2,$(MAKECMDGOALS))
VERSION := $(patsubst v%,%,$(GIVEN))
ifeq (,$(VERSION))
$(error Usage: make changelog <version>)
endif
.PHONY: $(GIVEN)
$(GIVEN):
	@:
endif

.PHONY: install
install:
	$(NPM) ci

.PHONY: compile
compile:
	$(NPM) run compile

.PHONY: watch
watch:
	$(NPM) run watch

.PHONY: lint
lint:
	$(NPM) run lint

.PHONY: test
test:
	$(NPM) test
	$(NPM) run test:extension

.PHONY: test-unit
test-unit:
	$(NPM) test

.PHONY: test-extension
test-extension:
	$(NPM) run test:extension

.PHONY: package
package:
	rm -f *.vsix
	$(VSCE) package

.PHONY: clean
clean:
	rm -rf \
		dist \
		out \
		*.vsix \
		.vscode-test \
		node_modules \
		.claude

.PHONY: clean-ignored
clean-ignored:
	git clean -fdX

.PHONY: clean-all
clean-all: clean clean-ignored

.PHONY: changelog
changelog: install
	$(NPX) changie batch $(VERSION)
	$(NPX) changie merge

.PHONY: change
change: install
	$(NPX) changie new
