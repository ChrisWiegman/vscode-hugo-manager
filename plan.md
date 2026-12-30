# Hugo Manager — Plan · 29 Dec, 2026

**Hugo Manager turns VS Code into a CMS for Hugo sites.** Pick a content type, write without front matter in the way, fill in the details beside the editor, see the real page as you type and publish with a button.

**Why it matters:** Hugo is great at building a site and offers nearly nothing for running one. Today that gap is filled with shell tasks, copied YAML and remembering which folder things go in.

**The catch:** VS Code has no supported way for an extension to fully hide lines in its text editor. Folding gets close, leaving 1 line visible. That's the riskiest part of this plan, so it gets tested before any features are built.

## Hugo does the work, with no setup

**Open a Hugo site and everything works.** No setup wizard, no content type definitions and no settings to fill in. `hugo -D serve` already knows how to build the whole site, so the extension asks Hugo instead of asking people.

- **If Hugo knows it, use Hugo's answer.** Never work it out again or ask for it.
- **If Hugo doesn't, learn it from the newest pages.**
- **If that's unclear, show a sensible guess where it's used,** such as an editable path when creating a page.
- **Keep the machinery out of sight.** No server controls, status panels or list of Git changes. Publishing gets a page to the site without anyone thinking about Git.

## A week of blogging is the real test

**Picture a blogger who posts every Monday, Wednesday and Friday,** schedules ahead, links to old posts and reuses images. Running that blog from VS Code should be as easy as WordPress. **It's a demanding example, not a required routine.** Someone who posts twice a year and never schedules should find it just as easy, and never see a scheduling feature they didn't ask for. chriswiegman.com works this way: 86 of its 87 posts since the start of 2025 are dated on those 3 days.

| The job | How it should feel |
|---|---|
| **Start a post** | 1 shortcut, no questions. Type the title, press Enter and write |
| **Link to an old post** | Select the words, press a shortcut, pick the post |
| **Add a new image** | Paste or drag it in, then type the alt text |
| **Reuse an old image** | Search by what its post was about, press Enter |
| **Add tags** | Type a few letters, pick from tags already in use |
| **See how it looks** | 1 button, then it keeps up as you type |
| **Publish it** | 1 button and 1 confirmation |
| **Schedule it instead,** if you want to | Pick a date. If you post on regular days, the next free one is suggested |
| **Know it went out** | The list shows what's live, what's scheduled and what hasn't been sent yet |
| **Move a scheduled post** | Change the date. The file follows |
| **Fix a typo in an old post** | Find it, fix it, press **Update** |

**Every step is judged against this table.** If a job needs a terminal, Finder, a browser tab or a hand-typed path, it isn't done.

## Six things matter most

1. **Drafts.** Every draft is easy to find, has a known type and gets to the live site from 1 button.
2. **Posts and pages first.** Other sections work too, each with its own fields, but they never get in the way of blogging.
3. **Front matter out of the way.** It's folded in the editor and edited in a panel on the opposite side.
4. **Finding things.** Any page can be found by what someone remembers about it, and the list is arranged like the site.
5. **A real preview.** The actual page, built by Hugo with the site's own theme, beside the editor.
6. **Reusing images.** Old images can be found by sight or by the page they were used on.

**Preview and browsing images come after 0.1.0.** Also not in it: bulk editing, multiple languages, theme management and any hosted service.

## What it looks like

**An activity bar icon opens the content list:**

- **Drafts,** newest first, by title. Untitled drafts show their first line of text, as a timestamp filename says nothing.
- **Scheduled,** soonest first, with the day and date: `Mon 04 Jan`. The group only appears when something is scheduled.
- **The site,** arranged the way visitors see it. More on that [below](#finding-1-page-among-hundreds).
- **Find** and **New** buttons at the top.

**Icons show the status at a glance:** a green check for published, a yellow pencil for drafts, a blue clock for scheduled and a gray crossed circle for expired. Shape and color both differ, so it doesn't rely on color alone. **An up arrow means it's only on this computer,** so a scheduled post that was never sent can't be missed.

**A Details panel sits on the opposite side of the editor,** in VS Code's secondary sidebar. The list and the details are both visible while writing, each at full height.

- **Extensions can put a panel there by default.** VS Code 1.151 supports it, and people can still drag it elsewhere.
- **It shares that space with chat,** as another tab. Only 1 tab shows at a time.
- **It opens by itself only for a new post,** with the cursor in the title. Otherwise **Show Details** is a command and an editor title button. After that, VS Code remembers whether it was open.

```text
DETAILS
  Post · Draft
  Title        [ How I Work in 2027            ]
  Description  [ My tools and habits this year ]
  Categories   [ Technology x ] [ + ]
  Tags         [ Tools x ] [ Writing x ] [ + ]
  Images       [ /images/2027/01/desk.jpg    x ]
  > More fields (2)

  Usually filled in: description
  [ Publish ]  [ Schedule... ]
```

## Finding 1 page among hundreds

**Search finds a page you remember. The list is for browsing.** chriswiegman.com has 723 posts, and 2022 alone has 137. No folder tree makes that quick to scan.

### Find a Page

**A search box that opens from anywhere,** like VS Code's Quick Open but for content. It's a command with its own shortcut and a button on the content list.

- **It matches words in any order** across the title, tags, categories, year and URL. `apple 2022` finds Apple posts from 2022.
- **Posts and pages come before other sections,** so 941 book files don't bury them. Title matches come first, then newest. With nothing typed, it shows recently edited pages.
- **The words inside a page count too,** listed after the title matches with the line that matched.
- **Each result shows** its title, date, type and status, with a button to open it on the live site. A preview button joins it in step 5.
- **Pasting a URL from the site** opens the file behind it.

### Link to Page

**Select some words, press a shortcut and pick the post.** It's the same search box, starting with the selected words, and it wraps them in a link. With nothing selected, it uses the page's title.

- **Hugo Linker stays the way to link while typing.** It suggests pages after `[text](`. This covers the other habit: write first, link later.
- **Scheduled pages show their date,** as a link to one is broken until it's live.
- **Internal links are picking up.** Posts from 2026 have 31 between them, against 1 in the 137 posts from 2022.

### The content list follows the site

```text
CONTENT                      [Find] [New] [Group by]
> Drafts
> Scheduled
v Pages
    About
    What I Use
    Now
v Posts
  v 2026
    > December
    > November
  > 2025
> Books
```

- **Pages** follow the order of the site's menus, then the rest by title.
- **Posts** follow their URLs. `/:year/:month/:slug/` becomes year, then month. The busiest month on chriswiegman.com has 14 posts, so every list stays short.
- **Other sections** follow their folders and start closed.
- **Group by** switches a type to any taxonomy or a plain list, newest first, and remembers the choice. Tags will help most here, with 39 of them. The 2 categories hold hundreds of posts each.
- **The open page is highlighted,** so its neighbors are 1 click away.
- **Titles, not filenames,** with the date beside them.

**The catch:** `hugo list all` doesn't report tags or page text, so those come from reading the files. They're kept in memory and re-read when a file changes. Nothing is written to disk.

## Picking an image you already have

**Browse Images opens a grid of thumbnails,** from the **+** on an image field in the Details panel or from a command while writing.

**Why it matters:** filenames aren't enough. Of the 401 images on chriswiegman.com, about 70 have names like `IMG_1242.jpeg` and only 125 have alt text. About 300 are used in a page though, and that page's title says what the image is about.

- **Search covers** the filename, alt text, date and the titles and tags of pages using the image. Searching `desk` finds the image in a post about desks, whatever the file is called.
- **Newest first, grouped by month,** using the date in the folder, such as `images/2025/08/`. Without one, it uses the first page to use the image, then the file's own date.
- **Filters:** used on this page, used elsewhere and not used in content.
- **Selecting an image** shows it larger, with its size and every page using it.
- **Choosing it does the right thing:** it fills the field if opened from the panel. Otherwise it inserts Markdown at the cursor, with the alt text from its last use ready to edit.
- **It works by keyboard,** including moving around the grid.

**It looks where Hugo looks:** `assets/`, `static/` and the current page's own folder if it's a bundle. Images in other bundles are left out, as a page can't normally use them by a simple path. It writes the same paths as Hugo Image Importer, which stays the way to add *new* images. The **+** offers both: **Reuse** or **From This Computer**.

**The catch:** 39 of those images are over 1 MB and the largest is 19 MB, so thumbnails load only as they scroll into view. If that's still slow, make small ones in memory. No thumbnail files on disk.

**It's a picker, not a media manager.** Renaming, deleting and resizing come later, because they can break pages already using the image. "Not used in content" also isn't proof an image is unused, as a template or slide deck may need it.

## One model fits most Hugo sites

**Hugo answers most questions, and the site's own pages answer the rest.** There are no theme presets. [A study of 2,991 public sites and 671 themes](research.md) found more than 700 theme names in use, and archetypes that often don't match the real pages.

| Question | Who answers | On chriswiegman.com |
|---|---|---|
| **What types are there?** | Hugo's sections. Files at the root are pages | Posts and pages, plus books from a script |
| **Which is the main one?** | Hugo's `mainSections` | `posts` |
| **What's the URL and status?** | `hugo list all` | `/2026/08/i-miss-teaching/`, published |
| **Which fields are dates, tags or categories?** | `hugo config` | `date`, `tags` and `categories` |
| **What's in a new page?** | Hugo's archetypes, through `hugo new content` | `drafts.md` |
| **How are files named?** | The newest pages | `2026/08-14-i-miss-teaching.md` |
| **Which other fields, and what kind?** | The newest 20 pages, then the archetype | `title`, `description`, `images` |
| **Is there a regular posting day or time?** | The newest 20 posts, only when scheduling. Often the answer is no | Monday, Wednesday and Friday at 08:00 |
| **Which field is the image?** | The newest pages, by common names such as `image`, `images` or `cover.image` | `images` |

**When the guess is wrong, fix it where you see it.** **New** and **Publish** show the path before using it, and it can be edited. The next guess learns from the page that was just made, so there's nothing to save or configure. A clear path pattern showed up in 88% of the main sections studied.

**There are only 3 settings,** and most people will never open them:

- `hugoManager.hugoPath`, for when Hugo isn't on the `PATH`.
- `hugoManager.frontMatter.fold`, to turn folding off.
- `hugoManager.schedule.defaultTime`, for when the usual posting time isn't the one to start with.

**A new setting needs a real site that can't work without it.**

**Field types:** text, long text, number, yes/no, date, text list, taxonomy and image. Fields 1 level down, such as `cover.image`, can be edited too. Anything deeper is shown read-only with a link to its line in the file.

### Drafts

**In place is the default.** 99% of the studied sites with drafts keep at least some there. A drafts folder is supported because chriswiegman.com and a few others use one.

| Mode | When it's used | Where a draft lives |
|---|---|---|
| **In place** | By default | Its final section, with `draft: true` |
| **Folder in a section** | The section has a `drafts` folder | `content/posts/drafts/` |
| **Top-level folder** | `content/drafts/` or a `drafts` archetype exists | `content/drafts/`, for the main type only. Everything else is in place |

**On chriswiegman.com,** a new post starts in `content/drafts/`, where the `hugo-tools` commands and GitHub workflows expect it. Hugo picks the archetype by folder.

**Books need nothing special.** `hugo-tools` creates them from a script, so they're listed and searchable like any other section, and that's all.

**Hugo decides the status:** draft, scheduled, published or expired. It comes from `hugo list all`, as a parent page can mark a whole section as drafts without the file showing it. Publishing one of those has to write `draft: false`.

### New pages

**New Post asks nothing on a site with a drafts folder.** The file gets a timestamp name, as `hugo-tools` does today, and its real name comes from the title when it's published.

1. Create the draft with `hugo new content`, so Hugo picks the archetype.
2. Open it with Details showing and the cursor in the title. **Enter** jumps to the body.
3. Make sure it's a draft, as some archetypes leave that out.

**Where drafts live in place,** the filename matters from the start, so it asks for a title first and shows the path, ready to edit. If pages are sorted into subfolders, it asks which one.

**New Page and other types** sit in a menu beside the button. If an archetype fails, show Hugo's error and offer a basic page with the usual fields.

### Publishing

**Publish and Schedule do the whole job, all the way to the live site.** In WordPress that's 1 button. Here it's a file move, a commit and a push, and missing the push means the post never appears.

**1 confirmation shows everything:** the date and time, the final URL and anything worth fixing. The button says **Publish and Send**, or **Schedule and Send** if a date was picked. **Only on This Computer** is the other choice.

1. Run the checks below. Only a missing title blocks publishing.
2. Work out the final date and path. If the file will move, show where and let it be edited. **Stop if anything is already there,** before changing anything.
3. Save the document, so unsaved text is never lost.
4. Set the date, or the chosen date for a scheduled post, in the field and format the site already uses.
5. Turn off the draft flag the way the site does: write `draft: false` or remove the line.
6. Save again.
7. Move the page only if it's in a drafts folder or its path contains the date. A page bundle moves as a whole folder, images included. Move through VS Code, so the open tab follows.
8. Send it to the site.

**If any step before sending fails,** put the date, draft flag and file back as they were and say what went wrong. The text is never touched. If only sending fails, the page stays ready on this computer with the up arrow, and **Send** tries again.

**Revert to Draft** does the reverse. It warns that the page's link will stop working once the site is next built.

**The checks,** each with a link to the spot:

- **Usual fields left empty,** such as tags or a description.
- **Links to pages that don't exist,** or that go live *after* this one. That's easy to do when scheduling a week at once.
- **Missing images,** and images without alt text.

#### Scheduling is optional

**Publish is the main button and means now.** **Schedule** sits beside it and does nothing until it's pressed. There are no reminders, goals or empty days to fill, and nothing to turn off.

**For people who do schedule:**

- **It opens a calendar** showing what's already planned. Any date and time works.
- **If recent posts follow regular days, the next free one is suggested.** With posts already set for Friday, 01 Jan and Monday, 04 Jan, it suggests Wednesday, 06 Jan at 08:00. Without a clear pattern, it suggests nothing and starts at tomorrow, 08:00. A setting changes the time it starts with.
- **Changing a scheduled date** renames the file to match and updates links to it from other posts. Nothing is live yet, so there's no redirect to set up.

**Scheduling needs an honest message.** A scheduled post appears only when the site is next built after that date. The extension reads the build times from the site's GitHub workflows and shows when the post will really appear. chriswiegman.com builds at 14:00 UTC, so an 08:00 post appears around 08:00 in winter and 09:00 in summer. If it can't find a scheduled build, it says so the first time someone schedules. Only about 10% of the studied sites with a Hugo workflow have one.

#### Sending to the site

**This is the only Git the extension does, and it doesn't look like Git.**

- **It sends only this page and the images it uses,** plus any post whose link to it was updated. Other changed files are left alone.
- **It writes the message:** "Schedule 04 Jan post", as chriswiegman.com does now.
- **Newer changes on GitHub are pulled in first.** The site's own workflows commit there every week, so this will be common. If they conflict, it stops and hands over to VS Code's Git tools.
- **If other commits are waiting,** it says so, as they'd go along too.
- **Edits to a published page** get an **Update** button that does the same.
- **Pages outside a section** can also be updated with today's date, as a page like Now says when it last changed. It's a second button, so fixing a typo doesn't change the date.
- **Drafts can be saved online** without publishing them. It skips the checks, as a draft doesn't have to be finished.
- **A page that moved but wasn't sent** remembers where it was, so sending it later also removes the old file.
- **Without Git or a remote,** the button isn't there.

**The catch:** on chriswiegman.com, sending deploys the site. That's the point, but it's why the confirmation always shows first.

### Keeping old links working

**Editing a published page can change its URL.** chriswiegman.com builds URLs from `:slug`, and 722 of its 723 posts don't set one, so Hugo uses the title. Fixing a typo in an old title would break every link to it.

- **Warn before it happens.** When an edit to a published page would change its URL, the panel shows the old and new ones.
- **Keep the current URL** is the default. For a title change, it writes the old slug to `slug`.
- **Use the new URL** adds the old one to `aliases`, so Hugo redirects it.
- **Dates count too.** Changing the year or month moves the page when they're in the URL. A slug can't fix that, so the choices are to use the new URL with an alias or cancel.
- **Drafts and scheduled posts skip all of this,** as they aren't live. Links from the site's own posts are updated instead.

The site's `permalinks` settings say which fields matter. Hugo's own list gives the current URL.

## Front matter folds away and moves to the Details panel

**The plan is to fold, then dim what's left.** When a Hugo content file opens, the extension folds the front matter and dims the 1 line that stays visible. The text is still there, so search, Git diffs and undo all work normally.

| Option | Result | Verdict |
|---|---|---|
| **Fold and dim** | 1 faint line remains. Uses supported APIs | **Build this** |
| **VS Code's built-in Markdown Editor** | Rich editing, already included in current versions. How it shows front matter is untested | Support it, don't depend on it |
| **A custom editor** | Hides everything, but we'd have to rebuild the editor and lose other extensions' features in it | Only if the first 2 disappoint |
| **CSS tricks or patching VS Code** | Looks right until an update breaks it | No |

**Rules for the fold:**

- Fold once on open. If someone unfolds it, leave it open for that session.
- **Toggle Front Matter** is a command, also in the editor's **…** menu. The arrow beside the folded line does the same.
- The `hugoManager.frontMatter.fold` setting turns it off.
- If the front matter can't be parsed, unfold it and show the error in the panel. Never edit it.

**Known risk:** VS Code has had [reports of folds reopening](https://github.com/microsoft/vscode/issues/170352) when lines are added or removed inside them from elsewhere. Adding a tag in the Details panel does exactly that. We may need to fold again after each edit, and it mustn't flicker or move the cursor.

**Rules for the panel:**

- **The file is the only source of truth.** The panel keeps no copy of its own.
- **Change only the field being edited.** Comments, key order, quoting and line endings stay as they were.
- **Edits go through the open document,** so undo works and nothing is saved behind anyone's back.
- **Follow the active tab, not only the active text editor,** so the panel works with the built-in Markdown Editor too.
- **YAML and TOML can both be edited from 0.1.0.** 18% of the studied sites mostly use TOML. JSON is read-only, as almost nobody uses it.

## Preview shows the actual page

**It works like VS Code's Markdown preview, but Hugo builds the page.** The theme, shortcodes and images are all real. It needs Hugo installed on the user's computer.

**What people see:**

- **Open Hugo Preview to the Side** is a command and an editor title button on content files.
- **It shows the page being edited,** as it will look on the site, and follows the active file. It isn't a browser for the whole site, so links to other pages open in the real browser.
- **The server is invisible.** Nothing to start, stop or configure, and no ports or logs unless something fails.
- It updates while typing, before saving.
- Drafts, scheduled and expired pages all show.
- **Open in Browser** opens the same page outside VS Code.
- If Hugo is missing, the preview says so, with a link to install it and a button to set its path.

**How it works:**

1. The first preview runs the same thing as `hugo -D serve`, with scheduled and expired pages included, on a free port and in memory, so it never touches `public/`. It's reachable only from the user's computer.
2. Hugo reports each file's URL, as permalink rules make guessing unreliable. The preview loads that URL in a panel.
3. Unsaved text goes to a temporary folder that Hugo reads ahead of `content/`. The real file isn't touched. Saving or closing the file removes the temporary copy.
4. Hugo's live reload refreshes the page.
5. The server stops when the last preview closes or VS Code exits.
6. **After a crash,** the next start removes any temporary files left behind and stops the old server, after checking it's one the extension started.

**Unsaved previews work in Hugo.** Showing them inside a VS Code panel is untested, so step 1 checks it. On a copy of chriswiegman.com with Hugo 0.173.2, the server was ready in a few seconds and unsaved changes were served in about 0.6 seconds or less. Removing the temporary file brought the saved version back.

**The catches:**

- **Site mounts:** the temporary folder is added with a second config file, and its mounts replace the site's own. On chriswiegman.com that dropped the reveal.js files. The extension has to copy the site's mounts into that file.
- **Broken front matter:** half-typed YAML makes Hugo return an error page. Keep the last good page and show the error above it.
- **Drafts folder:** a post in `content/drafts/` may render differently from one in `content/posts/`. Putting the temporary copy at its publish path should fix that, but it's untested.
- **Scrolling:** the preview won't follow the editor's scroll position at first.
- **Remote work:** desktop comes first. Codespaces and SSH need forwarded URLs, so they come later.

**If the temporary folder doesn't work for a site,** the preview updates on save instead, without asking.

## How it's built

**Hugo answers questions about the site. The open document answers questions about the file.** `hugo list all` took about 0.3 seconds on chriswiegman.com (1,675 Markdown files), so it can refresh after a save without anyone noticing.

| Module | Job | Uses `vscode` |
|---|---|---|
| `site` | Find the site root, run Hugo, parse its output | No |
| `frontMatter` | Parse fields and produce the smallest possible edit | No |
| `types` | Combine Hugo's answers with what the newest pages show | No |
| `publish` | Run the checks, work out dates, free days and paths | No |
| `send` | Commit 1 page with its images and push | No |
| `search` | Index titles, tags and text, and rank matches | No |
| `images` | Find images and the pages using them | No |
| `overlay` | Write unsaved text and the config that lets Hugo read it | No |
| `contentTree` | Content list in the activity bar | Yes |
| `findPage` | The search box for Find a Page and Link to Page | Yes |
| `imageBrowser` | Thumbnail grid (a webview) | Yes |
| `detailsView` | Details panel in the secondary sidebar (a webview) | Yes |
| `fold` | Fold, dim and toggle front matter | Yes |
| `preview` | Run `hugo server` and show the current page (a webview) | Yes |

- **Match the other extensions:** TypeScript, Mocha, ESLint, Changie, the same release workflow and a `CLAUDE.md`.
- **1 difference:** this needs YAML and TOML parsers, so it also needs esbuild to bundle them.
- **Reuse:** site detection and `hugo list all` parsing from Hugo Linker. Date, slug and publish checks from `hugo-tools`. Copy them for now, and share a package only if they start to drift.
- **Trusted workspaces only,** because it runs Hugo. The path to Hugo (`hugoManager.hugoPath`) is a user setting that a site can't change.
- **The Details panel** follows the VS Code theme, works by keyboard and loads nothing from the internet. The preview loads whatever the site does.

## Build it in 8 steps

### 0. Set up the project

Use the other extensions as the scaffold, so this one is built, tested and released the same way. **Start from Hugo Linker,** as it's the newest and closest in purpose.

- **Copy as is:** Changie config and changelog header, ESLint rules, TypeScript config, `.npmrc`, license, editor settings and both GitHub workflows (test and release).
- **Adapt:** `package.json`, `Makefile`, `.gitignore`, `.vscodeignore`, `launch.json`, `README.md` and `CLAUDE.md`. The last one keeps the same commit, changelog and release rules, and points to this plan.
- **Keep the structure:** `src/` for code, `test/` for unit tests and `test/suite/` for tests that run inside VS Code.
- **Add esbuild.** It bundles the extension into `dist/`, which is what ships. `tsc` still checks types and builds the tests into `out/`.
- **Start with almost no code:** an extension that activates, plus Hugo Linker's site detection and its tests.
- **Draw an icon in the same style as the other Hugo extensions:** 1 simple shape on a dark rounded square (`#1e1e2e`), in light gray (`#e2e2e2`) and blue (`#4a90d9`). The suggested shape is a page beside a sidebar, as that's what the extension adds. It has to read clearly at small sizes and not use Hugo's logo.
- **Keep the icon editable:** `assets/icon.svg` is the source and `assets/icon.png` (128 x 128) is what the Marketplace shows. Only the PNG ships. The activity bar needs its own 1-color version, `assets/sidebar-icon.svg`, as Changie has. That one ships with the content list in step 2, and the Details panel needs one in step 3.
- **Needed before 0.1.0:** a GitHub repo and a trusted publishing policy on the Marketplace.

**Done when** lint, both sets of tests and `make package` pass, the package holds only what ships and Chris has approved the icon.

### 1. Prove the risky parts

A throwaway extension with a fold, a panel holding only title and tags, and a bare preview. **The front matter part passes if:**

- Front matter is folded on open with no visible jump.
- Adding and removing tags in the panel leaves it folded, with the cursor where it was.
- Undo restores the change.
- Typing in the panel never loses focus.
- We know what the built-in Markdown Editor does with front matter.

**The preview part passes if** a page from `hugo server` shows inside a VS Code panel with its theme and images, and refreshes by itself after a change.

**If the fold fails,** dim the whole block instead and keep the panel. **If the preview fails,** open it in the browser instead. The rest of the plan stands either way.

### 2. Content list and Find a Page

Type detection, the content list, grouping, search and **Link to Page**. **Apart from adding a link where you're typing, this step only reads files,** so it's useful early and can't damage anything. **Done when:**

- Any of the 723 posts can be found in a few seconds from part of its title, a tag and year or a phrase inside it.
- Results keep up with typing on chriswiegman.com.
- **Link to Page** adds a link to an old post without touching the mouse or leaving the sentence.
- The list matches the site: menu order for pages, year and month for posts.
- Detection gets the path, fields and image field right on chriswiegman.com, with no settings.
- Status icons match what Hugo reports. The up arrow comes in step 4, with sending.

### 3. Details panel

Fold, toggle and the full panel with detected fields, taxonomy suggestions and URL warnings, for YAML and TOML. **Done when:**

- **Changing 1 field on a copy of every page on chriswiegman.com changes nothing else in any file.** The same goes for a set of TOML pages. This is an automated test.
- Editing the title of a published post keeps its URL unless someone chooses otherwise.
- A week of writing needs no hand-edited front matter.

### 4. Drafts and publishing

**New,** page bundles, all 3 draft modes, checks, publish, schedule, send, update and revert. **Done on chriswiegman.com when:**

- **2 weeks of Monday, Wednesday and Friday posts are written, scheduled and live** without a terminal or the Git view.
- Starting a post takes 1 shortcut. Publishing takes 1 button and 1 confirmation, and scheduling adds only the date.
- **Someone who never schedules never sees anything about it** beyond the 1 button. Test this on a site with irregular posts.
- Sending never includes a file that isn't part of the post, tested on a copy of the site with other changes waiting and newer commits on the remote.
- It replaces the Create Draft, Add Tags and both Publish Draft tasks.
- A failure forced at each publishing step leaves the draft as it was.

**Then test other sites, before anything is public.** Use copies of 10 that differ: PaperMod, Blowfish, Stack and Docsy, page bundles, dated filenames, TOML and a drafts folder in a section.

- Detection gets the path, fields and image field right on at least 8 of the 10.
- Publishing works correctly on all 10, editing the suggested path where the guess is wrong.
- The 1-field test from step 3 passes on all 10.

**This is 0.1.0,** the first public release.

### 5. Preview

Start with preview on save, then add unsaved text. **Done when:**

- A post, a page and a draft of each look the same as they do once published.
- Typing updates the preview without saving the file.
- A front matter mistake shows an error and clears when it's fixed.
- Closing the preview or VS Code leaves no `hugo` process or temporary files behind. After a forced quit, the next start cleans up.

### 6. Browse images

The thumbnail grid, search, filters and inserting. Until then, image fields take a typed path with suggestions. **Done when:**

- **The whole [week of blogging](#a-week-of-blogging-is-the-real-test) table is true.**
- An old image can be found by what its post was about and reused without opening Finder.
- The grid scrolls smoothly with all 401 images on chriswiegman.com.
- It inserts the right path for `assets/`, `static/` and page bundles.

### 7. The pack

Publish the extension pack.

**After that,** in rough order: suggested related posts to link to, managing images (rename, delete and resize), managing tags and categories, multiple languages, preview scroll sync and remote preview.

### The road to 1.0

**0.1.0 is the start of testing, not the finish.** Like the other Hugo extensions, this stays on 0.x for months of real use. Preview, image browsing and the pack arrive in 0.x releases.

**It's ready for 1.0 when:**

- It has run chriswiegman.com for months without losing or damaging a file.
- People with other themes have used it, and the detection problems they report are fixed.
- It still needs no setup, and any settings added along the way have stopped changing.

## The extension pack

A pack is only a Marketplace listing that installs other extensions, so each stays useful by itself.

- **Hugo Manager**
- **Hugo Linker** for internal links
- **Hugo Image Importer** for dragging in images
- **Markdown Word Counter**

### What the other extensions need

**The jobs above cross all 4 extensions, so 2 of the others need small changes:**

| Extension | Change | Why |
|---|---|---|
| **Hugo Image Importer** | Accept pasted images | Screenshots are the quickest way to add an image, and it only handles drops today |
| **Hugo Image Importer** | Put the cursor in the alt text after inserting | It leaves the alt text empty |
| **Hugo Image Importer** | Offer its import as a command others can call | Folding hides the front matter people drop featured images on. The image field in Details needs to do it instead |
| **Hugo Linker** | Rank posts and pages before other sections | Books would otherwise mix in with posts |

These can ship at any time, as each is useful by itself. The import command is needed by step 3.

Kana stays out, as a CMS shouldn't pick someone's theme.

## Others already do some of this

**Chris tried both in December 2026, and neither fits.**

| | What it is | Verdict |
|---|---|---|
| [Front Matter CMS](https://marketplace.visualstudio.com/items?itemName=eliostruyf.vscode-front-matter) | About 88,000 installs. Supports many site generators and centers on a dashboard | Far too complicated, with too much setup for things Hugo already knows |
| [Hugo Desk](https://marketplace.visualstudio.com/items?itemName=gene891212.hugo-desk) | A Hugo-only sidebar, in preview | The status icons make sense, so we're using the same idea. The Server and Changes sections don't, and it does little else |

**Our angle:** Hugo only, no setup, real content types and a quiet editor.

## Decisions to make

| Question | Suggested answer |
|---|---|
| Should popular themes get presets? | No. Learn from content, as presets would need constant upkeep and cover few sites |
| Should short notes be detected by word count, like `hugo-tools`? | No. Notes are a type someone picks |
| Should publishing commit and push? | **Decided: yes,** for that page only and after 1 confirmation. Revisit after using it in step 4, so keep sending separate from publishing in the code. Without it, a scheduled post can sit on a laptop and never go out. There's still no Git view |
| Should the preview update while typing or on save? | While typing, since that's how the Markdown preview works. On save is the fallback |
| Should browsing images wait until after preview? | Yes. Preview helps with every page written, and typed paths with suggestions cover the gap. If reusing images is the bigger daily annoyance, swap steps 5 and 6, as neither depends on the other |

**Next step:** set up the project in step 0, then build the prototype in step 1, which settles the biggest unknowns before anything depends on them.
