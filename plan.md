# Kana CMS — Plan · 30 Dec, 2026

**Kana CMS turns VS Code into a CMS for Hugo sites.** Pick a content type, write without front matter in the way, fill in the details beside the editor, see the real page as you type and publish with a button.

**The roadmap is built, but Kana CMS isn't released yet.** [What to build next](#what-to-build-next) says what's left. The rest records the design and the original acceptance tests.

## What to build next

**Test it, then release it.** All 4 stages of the roadmap are built, apart from the leftovers listed under each. Kana CMS is still at 0.0.0, with 37 changelog entries waiting. In order:

1. **Try what tests can't.** Use the [list below](#to-try-by-hand).
2. **Write 2 weeks of real posts with it.** The risky cases in [P0](#p0-make-every-publish-safe-and-predictable) now run as a test in seconds. What a test can't say is whether it feels right.
3. ~~Test 10 other sites.~~ Done on 30 Dec, 2026 with 11. [The results](#the-other-sites) are in step 4.
4. **Release 0.1.0** on the Marketplace, after checking that its trusted publishing policy is there. Release Hugo Image Importer and Markdown Word Count around the same time.
5. **Then the pack** in its own repository, the blog's recommendations and the `hugo-vscode` scaffold, which need Kana CMS on the Marketplace.

### Where each repository stands

As of 31 Dec, 2026, 4 repositories have something to release:

| Repository | State |
|---|---|
| vscode-kana-cms | On GitHub, with its tests passing there. Never released |
| hugo-tools | Released as 0.6.2. Only tests and docs since |
| vscode-hugo-linker | Released as 0.2.0: finds a site's own tools, lists posts first and uses Kana CMS's pages. **1 change waits:** it looks for Kana CMS by its new name, so release it along with Kana CMS |
| vscode-hugo-image-importer | Released as 0.3.0. **3 new features wait:** nested fields, a size warning and an import command |
| vscode-markdown-word-count | Released as 0.8.0. **1 new feature waits:** sharing its count |
| kana-hugo-theme | Released as 4.1.0 |
| chriswiegman.com | Live, with hugo-tools 0.6.2. The `notification-warnings` branch waits for a merge |

### To try by hand

- **Paste an image** from the clipboard and check that Kana CMS handles it, not VS Code's own Markdown paste.
- **Writing mode,** with and without the preview open. Leave it and check that the layout is back.
- **The preview panel inside VS Code.** Scrolling, sizes and the card were tested in a separate browser.
- **Check the Live Page after signing in to GitHub.** The blog's repository is private, so without signing in the build shows as unknown.
- **Run the publish workflow once on GitHub,** for **now** and for **later**. Only its shell steps were run, on a computer.

### The daily build runs late

**A post dated 08:00 in Chicago appears 4 to 9.5 hours later.** From 19 Dec to 30 Dec, 2026, GitHub started the 14:00 UTC run between 17:57 and 23:33 UTC. The workflow now asks for 08:00 in Chicago all year, which fixes the hour but not the delay.

**To decide:** accept it, or start the build from something other than GitHub's schedule. Kana CMS says a page is due, not published, until the build has had 12 hours to run or the live check has seen the page.

### Content to fix on the blog

- The 04 Jan post needs a `description`. That one is for Chris to write.
- The 2019 Samsung Chromebook 3 post links to `[1]`, which has no address, so the brackets show on the page. It was `https://amzn.to/2Sxk90A` until it was removed with other broken links.

### A publishing week to test

Use a fixed clock at 10:00 Chicago time on Wednesday, 30 Dec, 2026. The blog has 723 posts, 941 books, 8 standalone pages and a separate drafts folder. A production build has neither January post. Keep a small synthetic version of this example in tests so it works without a checkout of the blog.

| Day | What I want to see | What I can do |
|---|---|---|
| Wed 30 Dec | Looking Back on 2026 is due | Check the deployed page |
| Fri 01 Jan | 2027 Is the Year of 'Do It' is scheduled | Preview and reschedule |
| Mon 04 Jan | How I Work in 2027 has an empty description | Jump to the field, fill it and send the change without publishing early |
| Wed 06 Jan | Next opening at 08:00 Chicago time | Start a draft or assign an existing one |
| Fri 08 Jan | Open | Write, leave open or skip |

### P0. Make every publish safe and predictable

**Built, and proven over 2 simulated weeks.**

**Kana CMS owns the confirmation and recovery:**

- **1 confirmation shows everything:** the URL, date, time zone, files with their changes and any commits that go along. It asks again if more would change than it showed.
- **Unfinished work never rides along.** It stops when a page with a repaired link holds other changes, and leaves out changed images that other pages use. What was staged stays staged.
- **Moves remember every file they touched,** so sending later or after a failed push still includes repaired links.
- **Drafts show where their latest version is:** only on this computer, changed or saved online.
- **Nothing is overwritten** when a draft is made, and images stay inside the site.
- **A date that passed isn't proof.** Neither is a push. Only the live page is.

**Kana CMS and hugo-tools agree on what gets written:**

- **Time zones and days** come from the settings, then `.hugo-tools.json`, then Hugo and the newest posts. The blog sets `America/Chicago`.
- **File names, drafts and dates** are checked against the same examples in both projects.
- **The blog's rules for posts** come from its `.hugo-tools.json`: a category and a tag are required. Other sites stay permissive.

**The blog owns deployment and notifications:**

- **Pings follow what was deployed.** New and edited posts go to IndexNow, future ones don't and WebSub gets the feed's address. The first deployment with this was accepted by both.
- **The publish workflow checks its inputs** and commits only content.
- **A failed Standard.site sync** leaves a warning on the run, and the site stays live.

**How it's proven:**

- **2 weeks of posts across a new year** run inside VS Code on every test run, with a local remote. They include a simultaneous taxonomy commit, a refused push, someone else pushing first, an unsaved backlink and a move from December to January. Staged and unstaged work elsewhere stays exactly as it was.
- **Kana CMS and `hugo-publish` agree.** On a copy of the blog, the same draft gets the same fields, text, file and address from both. A build 1 minute before 08:00 leaves it out, and 1 minute after has it.
- **Both projects share examples** for file names, drafts, empty placeholders and dates, in `test/fixtures` here and `src/fixtures` in hugo-tools. Change them in both.
- **It found a bug, now fixed:** **Send** left out text that wasn't saved yet, but said it was sent.

**Passed when** 2 weeks of publishing on a disposable Git remote preserve unrelated edits and staging, even with a simultaneous taxonomy commit, a rejected push, an unsaved backlink and a December-to-January move. Run the same draft through Kana CMS and the CLI in separate copies. Compare fields, body, destination, resulting Hugo URL and inclusion in a production build before and after the scheduled instant.

### P1. Plan the week and catch unfinished work

**Built:**

- **The Publishing view** shows 4 weeks with live, scheduled and pencilled-in posts, open days and drafts without a day. Days can be filled or skipped, and posts dragged. It only appears for people who post regularly or schedule.
- **A pencilled-in page stays a draft.** Its day is kept in the date field, which `hugo-publish` replaces.
- **The same checks show in Details and the confirmation.** They cover empty text, unfinished notes, duplicate titles, links at the planned time, images and fields. Sites can require or recommend fields by section.
- **Tags are suggested** from the text and what usually goes with them. A different spelling is flagged, and a term can be renamed everywhere after 1 question that names the pages. Some can be left out in VS Code's own preview.
- **Pages can be pinned,** and `in:books` searches 1 section.

**Left out on purpose:** the 1 MB cover check, which was often wrong because themes resize covers. The card in the preview measures the real image instead.

**Pass when** the table above works from the keyboard, a reservation survives reopening without going live (now a test) and an occasional blogger can ignore planning completely.

### P2. Write, link and preview

**Built:**

- **1 link index** covers inline, reference and HTML links, full addresses, relative paths, `ref` and headings. It found 211 reference links on the blog that weren't checked before.
- **Details lists related pages, links from a page and links to it.** Each can be previewed without leaving the text, which brings the page being written back as soon as someone goes on typing. Books stay out of the suggestions.
- **Writing mode** is VS Code's Zen Mode with folded front matter. Details counts characters, words written, reading time, headings, links and images.
- **The preview follows the editor,** goes back to the text on a double-click, shows phone, tablet and desktop sizes and switches colors on sites that have both.
- **The card** shows how a shared link looks, from the built page.
- **Images can be pasted, dropped, picked, renamed and replaced.** Duplicates are reused, and every page or template that has an image is shown before it changes.

**Left out on purpose:**

- **Comparing the card with Standard.site.** In a build of the blog, all 721 posts had the same title and cover in both. The descriptions only differ where a post has none of its own, and then 1 is cut shorter than the other.
- **Resizing images,** as themes already do it.

**Pass when** I can write an annual review, find and cite last year's post, reuse a photo, inspect the mobile page and card, then exit writing mode with the editor restored.

### P3. Connect the tools and verify delivery

**Built:**

- **Check the Live Page** compares the public page with the text that was sent, and shows the build apart from it. It only looks when asked, and says unknown when it can't tell. Comparing 730 built pages with their source gave no false alarms.
- **Hugo Linker reads Kana CMS's pages** through a versioned, read-only index, so Hugo runs once. It still works alone.
- **Nothing leaks early.** In a production build of a copy of the blog, neither scheduled posts nor drafts showed up in any of the 1,639 HTML, feed, sitemap, search and Markdown files. Every published page had the right canonical address.
- **Book imports stay out of the way.** `hugo-import-books` keeps fields edited by hand. New books and covers show up by themselves and are never sent along with a post.
- **Redirects work.** In a build of the blog on 30 Dec, 2026, all 14 rules led somewhere, none hid a page and none led to another redirect.
- **Each service is reported apart.** The live check shows every warning a workflow gave a title, so a failed Standard.site sync shows up next to a page that is live.

**What's left:**

- **The pack** and everything that waits for a [release](#what-to-build-next). Keep custom settings and tasks, and retire duplicate tasks only after testing both routes.
- **Merge the blog's `notification-warnings` branch.** It's only on this computer. It gives Ping-O-Matic, WebSub and IndexNow a warning each when they fail, and tests the Standard.site sync without credentials, with stale records, against the deletion safeguard and with the server down.

**Pass when** a simulated failed deploy is visible after a successful push, a failed social sync leaves a verified page marked live and the editor still works with every optional extension disabled.

### How to verify each release

Keep fixed-clock tests for Chicago winter and summer, travel, midnight, leap days and year changes. Use small shared fixtures for the CLI and Kana CMS, the real blog for read-only corpus tests, and temporary copies with local bare remotes for publishing. Exercise missing dependencies and a site without Git, scheduled builds or hugo-tools. Run both projects' unit tests, Kana CMS's VS Code integration suite and the original cross-theme checks. Never publish a test post to the blog.

## Hugo does the work, with no setup

**Open a Hugo site and everything works.** No setup wizard, no content type definitions and no settings to fill in. `hugo -D serve` already knows how to build the whole site, so the extension asks Hugo instead of asking people.

- **If Hugo knows it, use Hugo's answer.** Never work it out again or ask for it.
- **If Hugo doesn't, learn it from the newest pages.**
- **If that's unclear, show a sensible guess where it's used,** such as an editable path when creating a page.
- **Keep the editor quiet.** Put the files and diff in the publishing confirmation. Offer planning and deployment details on demand.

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

All 6 are built. Bulk editing, multilingual support and remote preview remain later work.

## What it looks like

**An activity bar icon opens the content list:**

- **Pinned** pages, when there are any.
- **Drafts,** newest first, by title. Untitled drafts show their first line of text, as a timestamp filename says nothing.
- **Scheduled,** soonest first, with the day and date: `Mon 04 Jan`. The group only appears when something is scheduled.
- **The site,** arranged the way visitors see it. More on that [below](#finding-1-page-among-hundreds).
- **Find** and **New** buttons at the top.
- **Publishing,** a view of the coming weeks, for people who post regularly or schedule.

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

  * There is no description yet
  +312 words since you opened it · 6 min read
  [ Publish ]  [ Schedule... ]
  > Related (6)
  > Links here (2)
```

## Finding 1 page among hundreds

**Search finds a page you remember. The list is for browsing.** chriswiegman.com has 723 posts, and 2022 alone has 137. No folder tree makes that quick to scan.

### Find a Page

**A search box that opens from anywhere,** like VS Code's Quick Open but for content. It's a command with its own shortcut and a button on the content list.

- **It matches words in any order** across the title, tags, categories, year and URL. `apple 2022` finds Apple posts from 2022.
- **Posts and pages come before other sections,** so 941 book files don't bury them. Title matches come first, then newest. With nothing typed, it shows recently edited pages.
- **The words inside a page count too,** listed after the title matches with the line that matched.
- **Each result shows** its title, date, type and status, with buttons to preview it and open it on the live site.
- **`in:books` searches 1 section.** `in:pages` and `in:drafts` work too.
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

**It looks where Hugo looks:** `assets/`, `static/` and the current page's own folder if it's a bundle. Images in other bundles are left out, as a page can't normally use them by a simple path. New images follow the settings of Hugo Image Importer, so both write the same paths. Image fields offer both: **Reuse** or **From This Computer**. In the text, images can also be pasted or dropped.

**The catch:** 39 of those images are over 1 MB and the largest is 19 MB, so thumbnails load only as they scroll into view. If that's still slow, make small ones in memory. No thumbnail files on disk.

**It's a picker, not a media manager.** Renaming and replacing show every page that has the image first. Deleting and resizing aren't offered, because they can break those pages. "Not used in content" also isn't proof an image is unused, as a template or slide deck may need it.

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

There are 7 settings, and all are optional: `hugoPath`, `frontMatter.fold`, `schedule.defaultTime`, `schedule.timeZone`, `schedule.days`, `publish.requiredFields` and `publish.recommendedFields`. A site should still open without configuration.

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

**New Post asks nothing on a site with a drafts folder.** The file gets a timestamp name, as `hugo-tools` does today, and its final path comes from the title when it's published.

**Until then, a draft is named after its title,** so tabs say which one is which. This happens when it's saved, or 2 seconds after VS Code saves by itself, and only in a drafts folder:

- **The name follows the title** until someone picks another name. It never replaces another file, and gets `-2` instead.
- **Links, pins and the panel follow.** So does the version online, which goes when the draft is next sent.
- **It waits** while a page that links to the draft has other changes, as those would be sent along.
- **Translations keep their name,** as Hugo matches them by it.

1. Create the draft with `hugo new content`, so Hugo picks the archetype.
2. Open it with Details showing and the cursor in the title. **Enter** jumps to the body.
3. Make sure it's a draft, as some archetypes leave that out.

**Where drafts live in place,** the filename matters from the start, so it asks for a title first and shows the path, ready to edit. If pages are sorted into subfolders, it asks which one.

**New Page and other types** sit in a menu beside the button. If an archetype fails, show Hugo's error and offer a basic page with the usual fields.

### Publishing

**Publish and Schedule** prepare a page and offer to send it. A successful push starts the site's own deployment process when the branch and changed paths qualify.

One confirmation shows the date, time zone, final URL, files, outgoing commits and anything worth fixing. Offer **Publish and Send**, **Schedule and Send** or **Only on This Computer** as appropriate.

1. Run the checks below. Require a title and any explicit site requirements. Stop on unsafe file changes or conflicting URLs.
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
- **Signs that a page isn't finished,** such as no text, a TODO or a title another page has.

#### Scheduling is optional

**Publish** means now. **Schedule** opens the calendar. The optional week view stays out of the way until requested.

**For people who do schedule:**

- **It opens a calendar** showing what's already planned. Any date and time works.
- **If recent posts follow regular days, the next free one is suggested.** With posts already set for Friday, 01 Jan and Monday, 04 Jan, it suggests Wednesday, 06 Jan at 08:00. Without a clear pattern, it suggests nothing and starts at tomorrow, 08:00. A setting changes the time it starts with.
- **Changing a scheduled date** renames the file to match and updates links to it from other posts. Check whether the old address has ever been public before deciding about a redirect.

**Scheduling needs an honest message.** A scheduled post appears only when the site is next built after that date. The extension reads the build times from the site's GitHub workflows and shows when the next one is planned. **GitHub can start it hours late,** so the confirmation says that too, and a page that is due isn't called published yet. If it can't find a scheduled build, it says so the first time someone schedules. Only about 10% of the studied sites with a Hugo workflow have one.

#### Sending to the site

**This is the only Git the extension does, and it doesn't look like Git.**

- **It sends only this page and the images it uses,** plus any post whose link to it was updated. Other changed files are left alone.
- **It writes the message:** "Schedule 04 Jan post", as chriswiegman.com does now.
- **Newer changes on GitHub are pulled in first.** The site's own workflows commit there every week, so this will be common. If they conflict, it stops and hands over to VS Code's Git tools.
- **If other commits are waiting,** it says so, as they'd go along too.
- **Edits to a published page** get an **Update** button that does the same.
- **Pages outside a section** can also be updated with today's date, as a page like Now says when it last changed. It's a second button, so fixing a typo doesn't change the date.
- **Drafts can be saved online** without publishing them. Skip editorial requirements while retaining file and Git safety checks.
- **A page that moved but wasn't sent** remembers where it was, so sending it later also removes the old file. This includes pages moved in the Explorer and moves that were undone. A page undone back into the drafts folder is published again, never updated there.
- **Without Git or a remote,** the button isn't there.

On chriswiegman.com, a qualifying push to `main` triggers deployment. Show the expected effect before sending.

### Keeping old links working

**Editing a published page can change its URL.** chriswiegman.com builds URLs from `:slug`, and 722 of its 723 posts don't set one, so Hugo uses the title. Fixing a typo in an old title would break every link to it.

- **Warn before it happens.** When an edit to a published page would change its URL, the panel shows the old and new ones.
- **Keep the current URL** is the default. For a title change, it writes the old slug to `slug`.
- **Use the new URL** adds the old one to `aliases`, so Hugo redirects it.
- **Dates count too.** Changing the year or month moves the page when they're in the URL. A slug can't fix that, so the choices are to use the new URL with an alias or cancel.
- **Publishing again counts too.** A live page that went back to draft, or was renamed in the Explorer, gets the same choice before it can be sent.
- **For a page that has never been live,** repair internal links when its URL changes. Preserve any previously public address even after reverting to draft.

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
- The `kanaCms.frontMatter.fold` setting turns it off.
- If the front matter can't be parsed, unfold it and show the error in the panel. Never edit it.

**Known risk:** VS Code has had [reports of folds reopening](https://github.com/microsoft/vscode/issues/170352) when lines are added or removed inside them from elsewhere. Adding a tag in the Details panel does exactly that, so the extension folds again after an edit that opened the fold. It mustn't flicker or move the cursor.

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
- It scrolls along with the editor, and a double-click on a paragraph goes to it in the text.
- It can show the page at the size of a phone, tablet or desktop, in light or dark if the site has both and as the card other sites show.
- **Open in Browser** opens the same page outside VS Code.
- If Hugo is missing, the preview says so, with a link to install it and a button to set its path.

**How it works:**

1. The first preview runs the same thing as `hugo -D serve`, with scheduled and expired pages included, on a free port and in memory, so it never touches `public/`. It's reachable only from the user's computer.
2. Hugo reports each file's URL, as permalink rules make guessing unreliable. The preview loads that URL in a panel.
3. Unsaved text goes to a temporary folder that Hugo reads ahead of `content/`. The real file isn't touched. Saving or closing the file removes the temporary copy.
4. Hugo's live reload refreshes the page.
5. The server stops when the last preview closes or VS Code exits.
6. **After a crash,** the next start removes any temporary files left behind and stops the old server, after checking it's one the extension started.

**Unsaved previews are fast enough.** On a copy of chriswiegman.com with Hugo 0.173.2, the server was ready in a few seconds and unsaved changes were served in about 0.6 seconds or less. Removing the temporary file brought the saved version back.

**The catches:**

- **Site mounts:** the temporary folder is added with a second config file, and its mounts replace the site's own. On chriswiegman.com that dropped the reveal.js files. The extension copies the site's mounts into that file.
- **Broken front matter:** half-typed YAML makes Hugo return an error page, so the last good page stays with the error above it.
- **Drafts folder:** a post in `content/drafts/` may render differently from one in `content/posts/`. The temporary copy goes at its publish path, with a temporary date if it has none.
- **Matching paragraphs:** scrolling compares the text itself, so it needs nothing from the theme. Tables and text made by shortcodes are skipped.
- **Remote work:** desktop comes first. Codespaces and SSH need forwarded URLs, so they come later.

**If the temporary folder doesn't work for a site,** the preview updates on save instead, without asking.

## How it's built

**Hugo answers questions about the site. The open document answers questions about the file.** `hugo list all` took about 0.3 seconds on chriswiegman.com (1,675 Markdown files), so it can refresh after a save without anyone noticing.

| Module | Job | Uses `vscode` |
|---|---|---|
| `site` | Find the site root, run Hugo, parse its output | No |
| `frontMatter` | Parse fields and produce the smallest possible edit | No |
| `links` | Find, resolve and repair links between pages | No |
| `related` | Rank pages about the same things | No |
| `types` | Combine Hugo's answers with what the newest pages show | No |
| `publish` | Run the checks, work out dates, free days and paths | No |
| `send` | Commit 1 page with its images and push | No |
| `live` | Compare the public page with what was sent and read the build | No |
| `builds` | Read when and why the site is built | No |
| `conventions` | Read `.hugo-tools.json` and pick the time zone | No |
| `planner` | Arrange the coming weeks | No |
| `terms` | Suggest and rename tags | No |
| `search` | Index titles, tags and text, and rank matches | No |
| `images` | Find images and the pages using them | No |
| `imageFiles` | Name and place new images, and spot duplicates | No |
| `blocks` | Match a paragraph in the text with the page | No |
| `card` | Read what a page shares with other sites | No |
| `stats` | Count words, headings, links and images | No |
| `overlay` | Write unsaved text and the config that lets Hugo read it | No |
| `contentTree` | Content list in the activity bar | Yes |
| `findPage` | The search box for Find a Page and Link to Page | Yes |
| `imageBrowser` | Thumbnail grid (a webview) | Yes |
| `detailsView` | Details panel in the secondary sidebar (a webview) | Yes |
| `planView` | The Publishing view | Yes |
| `publisher` | The confirmation, and undoing what fails | Yes |
| `draftNames` | Name drafts after their title when they're saved | Yes |
| `importImage` | Paste, drop and pick images | Yes |
| `changeImage` | Rename and replace images | Yes |
| `api` | Pages other extensions can read | Yes |
| `fold` | Fold, dim and toggle front matter | Yes |
| `preview` | Run `hugo server` and show the current page (a webview) | Yes |

- **Match the other extensions:** TypeScript, Mocha, ESLint, Changie, the same release workflow and a `CLAUDE.md`.
- **1 difference:** this needs YAML and TOML parsers, so it also needs esbuild to bundle them.
- **Reuse:** site detection and `hugo list all` parsing from Hugo Linker. Date, slug and publish checks from `hugo-tools`. Use shared fixtures to catch differences before extracting common code.
- **Trusted workspaces only,** because it runs Hugo. The path to Hugo (`kanaCms.hugoPath`) is a user setting that a site can't change.
- **The Details panel** follows the VS Code theme, works by keyboard and loads nothing from the internet. The preview loads whatever the site does.

## Original milestones and acceptance tests

These were the original build targets. Use them for regression and release checks. The [current roadmap](#what-to-build-next) supersedes the original sequencing. **Steps 0 to 6 are built.** The 10 other sites are tested. 2 weeks of real posts in step 4 are still to do, and step 7 waits for a release.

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

#### The other sites

**Publishing works on all 11 sites tested,** and the 1-field test passes on every page of them. Each ran on a temporary copy with a local remote: `HUGO_SITE=/path/to/site npm test` repeats it.

| Site | Posts | How it names files | New pages land where the last 20 did | Image field |
|---|---|---|---|---|
| PaperMod example | `posts` | `:name` | 8 of 13, as the rest are in 2 subfolders | None found. Only a draft has one |
| Blowfish example | `docs` | `:name/index` | 20 of 20 | `featureimage` |
| Stack starter | `post` | `:name/index` | 5 of 5 | `image` |
| Docsy example | `docs` | `:folder/:name` | 13 of 13 | None |
| HugoBlox academic | `blog` | `:name/index` | 6 of 6 | `cover.image` |
| edmundgoodman.github.io | `posts`, with `posts/drafts` | `:name` | 12 of 12 | None |
| mateusz.loskot.net | `post`, with `post/drafts` | `:year/:month/:day/:name` | 17 of 20 | None |
| sigma957.net | `posts`, with `posts/drafts` | `:name` | 19 of 20 | `images` |
| danielmangum.com | `posts`, in TOML | `:name` | 15 of 20. The rest are named after their date | None |
| jborza.github.io | `post`, with `post/drafts` | `:year-:month-:day-:name/index` | 17 of 20 | `image` |
| chriswiegman.com | `posts`, with `drafts` | `:year/:month-:day-:name` | 20 of 20 | `images` |

**It found 2 bugs, both fixed:**

- **Sites that set mounts in `config/_default`,** such as HugoBlox, ignored the temporary folder. Unsaved previews and the promised address didn't work there.
- **A time written as `9:00:00` was dropped** when scheduling.

**What it can't show:** the older sites use settings that Hugo 0.173 no longer has, so those were renamed in the copies first. A full build confirmed the result on 6 of the 11. The other 5 can't be built here, because of old themes or missing npm packages, so Hugo's own list confirmed the address and status.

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

Publish the [extension pack](#the-extension-pack) from its own repository.

Multilingual support and Codespaces or SSH preview remain follow-up work.

### The road to 1.0

**0.1.0 is the start of testing, not the finish.** Like the other Hugo extensions, this stays on 0.x for months of real use. The preview and image browsing are already built, so 0.1.0 has them. The pack follows as its own extension.

**It's ready for 1.0 when:**

- It has run chriswiegman.com for months without losing or damaging a file.
- People with other themes have used it, and the detection problems they report are fixed.
- It still needs no setup, and any settings added along the way have stopped changing.

## The extension pack

A pack is only a Marketplace listing that installs other extensions, so each stays useful by itself. **It waits until Kana CMS is on the Marketplace.**

**It gets its own repository,** `vscode-hugo-pack`, with a `package.json`, a README, an icon and the release workflow. It has its own version and changelog, and that workflow publishes 1 extension per repository. Making Kana CMS the pack would force the others on everyone who installs it.

| Extension | Responsibility | Done | What's left |
|---|---|---|---|
| Kana CMS | Own the site index, editorial workflow and searchable link picker. Paste images | Shares a versioned, read-only index with change notifications | Release it |
| Hugo Linker | Suggest pages while typing a link | Uses Kana CMS's index, finds a site's own tools, ignores what builds write and lists posts first | |
| Hugo Image Importer | Import dropped images. Kana CMS leaves drops to it when both are installed | Same names and folders as Kana CMS. Fills in nested fields, warns above 25 MB and has an import command others can call | Release it |
| Markdown Word Count | Count prose and fields | Reads TOML front matter and skips shortcodes. Details uses its count, and counts for itself without it | Release it |
| Code Spell Checker | Optional spelling help the blog already recommends | | Respect existing dictionaries and allow it to be disabled |

**Pasting belongs to Kana CMS,** as the importer never had it. That way an image is never added twice.

**When the pack is ready:**

- Add it to the blog's `.vscode/extensions.json` and the `hugo-vscode` scaffold in hugo-tools, both at once.
- Run the tests with all 4 of our own extensions once more. They passed together on 30 Dec, 2026: dropped images go to the importer only, front matter stays folded, each page is suggested once and the word counts match.

Use Kana for visual testing alongside light and high-contrast themes. Keep theme choice, Changie and AI Usage Limits independent of the pack.

## Others already do some of this

**Chris tried both in December 2026, and neither fits.**

| | What it is | Verdict |
|---|---|---|
| [Front Matter CMS](https://marketplace.visualstudio.com/items?itemName=eliostruyf.vscode-front-matter) | About 88,000 installs. Supports many site generators and centers on a dashboard | Far too complicated, with too much setup for things Hugo already knows |
| [Hugo Desk](https://marketplace.visualstudio.com/items?itemName=gene891212.hugo-desk) | A Hugo-only sidebar, in preview | The status icons make sense, so we're using the same idea. The Server and Changes sections don't, and it does little else |

**Our angle:** Hugo only, no setup, real content types and a quiet editor.

## Design decisions

- Infer content conventions without theme presets. Keep Hugo authoritative for URLs.
- Let writers choose a content type. Keep the CLI's optional short-note rule explicit where enabled.
- Confirm sending separately from preparing a local page. Keep both choices in one card.
- Preview unsaved text when possible and fall back to preview on save.
- Keep editing usable without any sibling extension, remote service or dashboard.
- Only say a page is live after seeing it. A date, a push or a schedule isn't proof.
- Look online only when someone asks.
