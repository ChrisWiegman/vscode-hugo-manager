# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Read [plan.md](plan.md) before changing how anything works.** It says what the extension should feel like and why. [research.md](research.md) has the background.

## Commands

```bash
npm run compile          # Type check + bundle with esbuild (output to dist/)
npm run watch            # Bundle on every change, without type checks
npm run lint             # ESLint
npm test                 # Compile + unit tests (Mocha, no VS Code host)
npm run test:extension   # Integration tests (requires VS Code host)
make package             # Build .vsix for distribution
```

To run a single unit test, use Mocha's `--grep` flag:

```bash
npx mocha --grep "publishedPath"
```

**After changing `frontMatter.ts`, test it on real sites.** This edits and restores every field of every page in memory, without writing to the site. It also publishes and schedules a page on a temporary copy with its own remote, and prints what was detected:

```bash
HUGO_SITE=/path/to/site npm test
```

`npm run test:extension` builds a throwaway site and Git remote in the temp folder and uses `test/fakeHugo.ts`, so Hugo isn't needed. Unit tests that need the real Hugo are skipped without it.

**To test all 4 of our extensions together,** compile the others first, then:

```bash
WITH_EXTENSIONS=../vscode-hugo-linker:../vscode-hugo-image-importer:../vscode-markdown-word-count npm run test:extension
```

## Rules

- **No setup.** If Hugo knows it, use Hugo's answer. If it doesn't, learn it from the newest pages. If that's unclear, show an editable guess. Don't add a setting for it.
- **The file is the only place anything is kept.** Panels show the open document and edit it.
- **Never change more than the field being edited.** `setField` makes the smallest edit it can, parses the result again and refuses when anything else changed.
- **URLs always come from Hugo.** `predictPage` asks for the URL of text that isn't saved. Don't work it out from filenames.
- **Publishing can always be undone when it fails.** Go through `changePage`, which puts everything back.
- **Keep Git out of sight** and only commit files that belong to the page.
- **Never test publishing on a real site.** Pushing can deploy it. Use a copy with a local bare repository as its remote.

## Architecture

Files that import `vscode` are kept apart from those that don't, so the logic can be unit tested.

**Without `vscode`:**

- `site.ts`: finds the site, runs Hugo and reads its pages.
- `frontMatter.ts`: reads and edits YAML and TOML.
- `conventions.ts`: reads `.hugo-tools.json` and picks the time zone. Use `store.zone`, never the zone of the computer.
- `builds.ts`: reads the workflows that build the site, their schedules and which pushes start them.
- `planner.ts`: arranges the coming weeks. A pencilled-in draft has a date and stays a draft.
- `terms.ts`: suggests and renames tags and categories.
- `links.ts`: finds, resolves and repairs links between pages. Use `store.links`, as making the index takes a while.
- `related.ts`: ranks pages about the same things.
- `stats.ts`: counts words, headings, links and images.
- `types.ts`: detects content types, fields, file names and drafts.
- `publish.ts`: dates, free days, paths and checks. `transaction.ts` changes and moves the file.
- `live.ts`: compares the public page with what was sent and reads the build on GitHub. Only when someone asks.
- `outsideLinks.ts`: runs Lychee for links to other sites. Options given to it replace those in `lychee.toml`, so don't add any that a site may set.
- `send.ts`: commits 1 page and pushes it.
- `search.ts` and `images.ts`: find pages and images.
- `imageFiles.ts`: names, places and duplicates of new images. `importImage.ts` picks, pastes and drops them, and `changeImage.ts` renames and replaces those the site has.
- `overlay.ts`: a temporary folder that Hugo reads ahead of `content/`, for unsaved text.
- `blocks.ts`: finds the same paragraph in the text and on the page, for the preview.
- `card.ts`: reads what a built page shares with other sites.
- `proxy.ts`: sits between the preview and `hugo server`, so any site can be shown in a panel. It adds `webview/frame.ts` to every page.

**With `vscode`:**

- `siteStore.ts`: keeps the pages of each site up to date.
- `contentTree.ts`, `findPage.ts`, `newPage.ts`, `detailsView.ts`, `planView.ts`, `publisher.ts`, `preview.ts` and `imageBrowser.ts`: 1 for each part people see.
- `api.ts`: the pages other extensions such as Hugo Linker can read. Only add to a version. Anything else needs a new one.
- `linkCheck.ts`: lists broken links to other sites in the Problems view.
- `addresses.ts`: notices when an edit would change a live URL.
- `fold.ts`: folds front matter.

**Webviews** are in `src/webview/` and talk to the extension through the types in `messages.ts`. Their content policy blocks inline styles, so use classes.

## Things that aren't obvious

- `editor.fold` needs our own folding provider, as the built-in Markdown one skips front matter.
- `hugo list all` leaves out headless bundles. `unlistedPages` adds them.
- Sites can keep Dart Sass in `node_modules/.bin`, so `hugoEnv` adds that to `PATH`.
- A second Hugo config replaces the site's mounts, so `Overlay` repeats them.
- Hugo misses the first file written to a new folder, so `Overlay` writes it twice.
- `git rebase --autostash` unstages everything, so `keepStaged` in `send.ts` stages it again.
- Setting `hasCustomMarkdownPreview` hides VS Code's own preview buttons. It's only set on site pages, so other Markdown files keep them.
- **The editor title bar gets 1 button,** the preview. Show Details joins it only while the panel is closed. Put anything else in the **…** menu or the panel.
- VS Code restores the sidebar before it knows there is a Hugo site, so `DetailsView.restore` opens the panel again.

## Commits

- Commit directly to `main`. Commit or push only when asked.
- One logical change per commit, with its tests, README updates and changelog entry included.
- Subject: a short imperative sentence in sentence case with no prefix, such as "Detect every Hugo config file name". Add a body only when the reason isn't obvious.
- End AI-assisted commits with a `Co-Authored-By` trailer naming the model.
- `npm run lint`, `npm test` and `npm run test:extension` must pass first.

## Changelog

Every change a user would notice needs a [Changie](https://changie.dev) entry. Never edit `CHANGELOG.md` or released files in `.changes/` by hand.

```bash
npx changie new --interactive=false --kind "Features" --body "Describe the change for users"
```

Kinds are listed in `.changie.yaml`: Breaking Changes, Security Fixes, Features, Bug Fixes and Chores.

## Releases

Only release when asked.

1. `make changelog <version>` batches the entries and updates `CHANGELOG.md`.
2. Set the same version in `package.json` and `package-lock.json`.
3. Commit as "Preparing release <version>".
4. Tag the commit with the bare version, with no leading `v`. Pushing the tag runs the tests, creates the GitHub release and publishes to the Marketplace, which trusts `release.yml` through a trusted publishing policy, so no token is needed.

## Dependencies

Keep dependencies and `engines.vscode` current for security. Don't lower the minimum VS Code version for wider compatibility. Everything is bundled, so all packages are `devDependencies`.
