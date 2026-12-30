# Hugo Manager — Plan · 30 Dec, 2026

**Hugo Manager turns VS Code into a CMS for Hugo sites.** Pick a content type, write without front matter in the way, fill in the details beside the editor, see the real page as you type and publish with a button.

The [current roadmap](#what-to-build-next) starts with safe publishing, then covers planning, writing and deployment. The rest of this document records the product design and original acceptance tests.

## What to build next

**Start with publishing reliability.** The editor, Details panel, draft saving, scheduling, Hugo preview and image browser already exist. The [original milestones](#original-milestones-and-acceptance-tests) below preserve their design and release checks. The four stages here set the current order of work. Each stage can ship independently.

### A publishing week to test

Use a fixed clock at 10 a.m. Chicago time on Wednesday, December 30, 2026. The blog has 723 posts, 941 books, 8 standalone pages and a separate drafts folder. The local production manifest contains 721 posts and neither January post. Keep a small synthetic version of this example in tests so it works without a checkout of the blog.

| Day | What I want to see | What I can do |
|---|---|---|
| Wed Dec 30 | Looking Back on 2026 is due | Check the deployed page |
| Fri Jan 1 | 2027 Is the Year of 'Do It' is scheduled | Preview and reschedule |
| Mon Jan 4 | How I Work in 2027 has an empty description | Jump to the field, fill it and send the change without publishing early |
| Wed Jan 6 | Next opening at 08:00 Chicago time | Start a draft or assign an existing one |
| Fri Jan 8 | Open | Write, leave open or skip |

### P0. Make every publish safe and predictable

**Built, but not fully proven.** What's left:

- The 2 weeks of publishing on a disposable remote. The integration tests cover single cases on a throwaway site.
- The daily build starts late. From 19 Dec to 30 Dec, 2026, GitHub started the 14:00 UTC run between 17:57 and 23:33 UTC. A post dated 08:00 in Chicago appeared 4 to 9.5 hours later. Being on time needs something other than GitHub's schedule to start the build.
- The changed publish workflow hasn't run on GitHub. Only its shell steps were run, on this computer.
- The CLI and Manager only share examples for file names. Drafts, placeholders and dates each have their own tests.
- The blank `description` on the 04 Jan post is for Chris to write.
- The blog and theme are live as of 30 Dec, 2026. The CLI fixes reach the blog with the next hugo-tools release.

**Manager owns the confirmation and recovery.**

- Show the final Hugo URL, date, time zone, destination branch, affected files and outgoing commits in one confirmation. Expand a file to review its diff. Include old paths, moved bundles, images and backlinks. Recheck before writing and ask again if the scope changed.
- Check staged, unstaged, untracked and unsaved changes separately. A saved but unfinished Uses page must never ride along with a link correction. Isolate the correction or stop and explain which file needs attention. Treat modified shared images the same way. Check every save result, and preserve unrelated staged changes across pull and rebase instead of letting `git rebase --autostash` unstage them.
- If a reschedule changes a URL, either include all agreed repairs or stop before sending. Remember the full set—including companion backlink files, not just moved paths—across **Only on This Computer**, a restart and a failed push. Undo edits and moves together on failure before committing. After a commit, retry the push without duplicating it.
- Show whether a draft is local, backed up or changed since backup in both the sidebar and Details (rather than suppressing `unsent` on drafts). Explain which files **Save Draft to GitHub** sends. On this blog, a push confined to `content/drafts/` skips deployment. A new image under `assets/` can trigger a build. Verify the draft stays out of production in both cases.
- Fix file-creation and preview overlay edge cases: never overwrite an existing file in the archetype-failure fallback (`wx` only), validate that `hugoImageImporter.imagesDir` stays inside the site root, inject a temporary date in the preview overlay for dateless drafts so they do not render or collide at `/1/01/`, and guard the overlay's 600 ms repeat timer against removed files.
- Distinguish the date Hugo considers publishable, the Git state and evidence that a deployment succeeded. Refresh at the next publication or expiry and on window focus or wake. A date passing or a successful push alone cannot establish that the public page changed.

**Manager and hugo-tools agree on what gets written.**

- Use Hugo for effective content paths, dates and URLs. Read explicit `.hugo-tools.json` conventions where present. Validate paths and time zones, explain conflicts before writing and keep sites without the CLI working. Allow optional `hugoManager.schedule.timeZone` and `hugoManager.schedule.days` overrides alongside `defaultTime`. Prefer an explicit editor preference, then the site's stated preference, then inference or local defaults. Show the effective zone.
- Set `timeZone = "America/Chicago"` explicitly in `chriswiegman.com/hugo.toml` (today Hugo reports no time zone, so travel shifts `findRhythm` and scheduled offsets—for example to `16:00` in Athens). Use the effective time zone for calendar slots, draft timestamps, dated paths and image folders. Preserve Hugo's interpretation of offset-free dates. Compare the actual written instant to the expected build. Flag ambiguous or impossible times around daylight saving changes.
- Share examples across the editor, CLI and GitHub workflows for timestamped drafts, YAML placeholders, title punctuation, slashes, Unicode, name collisions, date versus publishDate and year boundaries. Today the CLI strips slashes while Manager turns them into hyphens. Preserve existing live URLs. Use exclusive creation so two drafts in the same second cannot overwrite each other. Harden `kana-hugo-theme/archetypes/posts.md` against non-`MM-DD-` filenames.
- Match the blog's CLI rules for posts. Require a title, category and tag. Keep description and image visible even when blank. The blog sets `notesDir` to an empty string, so a short personal piece is still a post. Keep generic Manager defaults permissive and other sites' note behavior explicit. Never silently strip fields when switching types.

**The blog owns deployment and notifications.**

- Show the next expected build separately from the requested time. The daily 14:00 UTC run is 08:00 CST and 09:00 CDT. Align the blog's build with 08:00 Chicago year-round if exact timing matters. Test both seasons, delayed builds and a missed run. Recognize the composite build action without depending on its display name. Ignore weekly taxonomy jobs.
- Verify the target branch and trigger. This site deploys pushes to `main`. The manual publish workflow explicitly deploys its resulting commit for **now** and relies on the daily build for **later**. Test both alongside editor pushes. Keep manual draft selection and dates validated, and scope workflow commits to intended paths.
- Fix `.github/workflows/ping.yml` before relying on publication notifications. It selects non-drafts from `hugo list all` by commit time, which can include future posts and miss a newly live post committed weeks ago; it also checks out default `HEAD` instead of the deployed `ref`, runs a redundant full Hugo build without reading `public/`, and pings PubSubHubbub with `SITE_URL` instead of `RSS_URL` (where `kana-hugo-theme/layouts/rss.xml` advertises the hub). Select from the deployed revision's production output, include newly live URLs, exclude future, expired and reverted posts, ping `RSS_URL` for WebSub, and keep the most recently edited list as a supplement.
- Clean up existing blog content issues found in review: fill the blank `description` in `content/posts/2027/01-04-how-i-work-in-2027.md`, change `# Media` to `## Media` in `content/now.md`, and add the leading `/` to the image path in `content/about.md`.

**Pass when** two weeks of publishing on a disposable Git remote preserve unrelated edits and staging, even with a simultaneous taxonomy commit, a rejected push, an unsaved backlink and a December-to-January move. Run the same draft through Manager and the CLI in separate copies. Compare fields, body, destination, resulting Hugo URL and inclusion in a production build before and after the scheduled instant.

### P1. Plan the week and catch unfinished work

**Built.** The 1 MiB cover check moved to the card in the preview, which measures the image the theme really shares. What's left is using a reservation across a restart by hand.

- Add an optional **Publishing** view showing two to four weeks, occupied and open days, how far ahead I am, unassigned drafts and warnings. Start from the existing calendar and inferred rhythm. Let me skip a day, assign a draft, or move a post by keyboard or drag and drop. Route all changes through the same confirmation. Keep irregular sites quiet.
- A tentative slot keeps `draft: true`. Distinguish a reservation from a scheduled publication. Use a compatible date field only with a clear explanation of how the CLI handles it. The CLI currently replaces dates and removes publishDate. Warn on double booking and release a slot when its draft moves or is removed.
- Put the same actionable checks in Details, the week view and confirmation. Separate blockers from advice. Support optional per-type required fields and `hugoManager.publish.recommendedFields`. Only 11 of the latest 20 posts had descriptions, so the current 80% rule misses January 4. Keep the field in new drafts and warn when empty.
- Check empty bodies, unfinished TODO/FIXME markers outside code, duplicate titles, empty taxonomy entries, image paths, alt text and cover image size limits (1 MiB for Standard.site/Bluesky blobs and 25 MiB for the blog's pre-commit hook). Respect `disableKinds` when validating taxonomy index URLs (e.g. `/tags/` and `/categories/` do not exist when `disableKinds = ["taxonomy"]`). Check links against the target's publication and expiry **at the planned time**. Link each finding to its field or line. Allow rough drafts to be saved.
- Suggest tags from current content, including unsaved edits. Show recent and commonly paired terms, warn on case variants and preview affected pages before renaming a term. Keep weekly snippets for other editors. Test `Workflow` from January 4 against the older generated suggestions.
- Pin Now, Uses, About, Library and Speaking. Allow section filters in search, related posts and planning. Keep books searchable. Verify a typo fix preserves the date and **Update with Today's Date** changes the rendered `last-updated` shortcode on Now and Uses without changing the URL.

**Pass when** the table above works from the keyboard, a reservation survives reopening without going live and an occasional blogger can ignore planning completely.

### P2. Write, link and preview

**Built.** What's left:

- Pasting has only been tested through its provider. Whether VS Code picks it over its own Markdown paste needs a try by hand.
- The card reads Open Graph tags. It doesn't compare them with the title and description Standard.site gets, as only the blog's own build knows those.
- Images can be renamed and replaced, but not resized.

- Build one link index for checking, backlinks and safe repairs. Cover root-relative and same-site absolute URLs, relative Markdown, reference definitions, Hugo ref/relref, aliases and heading fragments. Preserve query strings, anchors, link text and code samples, and handle whitespace or `<...>` link targets safely during replacement. Flag uncertain destinations for review. The archive includes 22 matches for absolute links to the blog in inline Markdown.
- Show inbound, outbound and related pages. Rank posts using shared terms, titles and existing links. Open, preview or insert a result. Keep books out of post suggestions by default.
- Add an optional writing mode with centered text, wrapping, folded front matter and a side preview. Restore the previous layout on exit. Show prose words, session change, reading time, live `title` and `description` character counts, headings, links and images without duplicating the status bar.
- Add preview scroll sync, phone/tablet/desktop widths, theme switching where supported, navigation back to source and a social card based on rendered metadata. Compare Open Graph and Standard.site title, description and cover fallbacks. Show when a missing asset or oversized cover affects one output.
- Support clipboard paste (`registerDocumentPasteEditProvider`), drag-and-drop and file selection, filename review, duplicate detection, alt text (prompting or placing the cursor inside `![|]` on insert) and image usage across pages. Warn before importing files above the blog hook's 25 MiB limit or Standard.site's 1 MiB cover limit. Preview affected references before replace, rename or resize. Keep deletion separate and account for templates, slides and book covers.

**Pass when** I can write an annual review, find and cite last year's post, reuse a photo, inspect the mobile page and card, then exit writing mode with the editor restored.

### P3. Connect the tools and verify delivery

**Partly built.** Hugo Linker uses Manager's index, **Check the Live Page** keeps the page and the build apart, and a production build of a copy of the blog has no trace of drafts or scheduled posts. What's left:

- The blog's recommendations, the `hugo-vscode` scaffold and the pack wait until Manager is on the Marketplace.
- Failed jobs, such as the ping, are named by the live check. A failed Standard.site sync only shows as a warning on the GitHub run, as that step never fails the deploy.
- Ping-O-Matic, WebSub and IndexNow share 1 job, so they aren't reported apart. Missing credentials, stale records and the deletion safeguard have no fixtures yet.
- Goodreads imports and a wider link check from the editor.
- Pasting stays in Manager for now. Hugo Image Importer handles drops, and Manager leaves those to it when it's installed.

- Follow the [extension pack plan](#the-extension-pack). Keep the CLI available to terminals, automation and writers without Manager. Update the blog's recommendations and `hugo-vscode` scaffold together. Preserve custom settings and tasks. Retire duplicate interactive tasks only after testing both routes.
- Offer an optional deployment check for the pushed revision with links to the workflow and public page. Show queued, failed, deployed and verified separately. Verify the intended content or revision, since an old page can return HTTP 200. Treat unavailable evidence as unknown. Keep publishing usable offline and without provider credentials.
- On a copy of the blog, compare the draft-enabled preview with the production build using the pinned theme submodule, Node dependencies, Hugo Extended and Git history. Check HTML, RSS, sitemap, search JSON, Markdown and agent outputs for premature exposure. Check redirects and the final canonical URL. Keep the build-only Standard.site manifest out of public assets.
- Report Cloudflare deployment, Standard.site/Bluesky sync and Ping-O-Matic, WebSub and IndexNow notifications separately. Sync can fail after a successful deployment. Exercise missing credentials, stale records and the deletion safeguard with fixtures. Keep credentials and retries in the existing workflows. Offer the existing Lychee link check for a wider audit.
- Leave Goodreads import in `hugo-import-books`. Refresh books, covers and Library after imports. Verify manual fields survive, an unchanged import leaves Library alone and a changed import updates its date. Never include imported files in a post commit.

**Pass when** a simulated failed deploy is visible after a successful push, a failed social sync leaves a verified page marked live, and the editor still works with every optional extension disabled.

### How to verify each release

Keep fixed-clock tests for Chicago winter and summer, travel, midnight, leap days and year changes. Use small shared fixtures for the CLI and Manager, the real blog for read-only corpus tests, and temporary copies with local bare remotes for publishing. Exercise missing dependencies and a site without Git, scheduled builds or hugo-tools. Run both projects' unit tests, Manager's VS Code integration suite and the original cross-theme checks. Never publish a test post to the blog.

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

Preview and image browsing are implemented. Bulk editing, multilingual support and remote preview remain later work.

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

The current settings are `hugoManager.hugoPath`, `hugoManager.frontMatter.fold` and `hugoManager.schedule.defaultTime`. The roadmap adds optional preferences for scheduling and editorial checks. A site should still open without configuration.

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

#### Scheduling is optional

**Publish** means now. **Schedule** opens the calendar. The optional week view stays out of the way until requested.

**For people who do schedule:**

- **It opens a calendar** showing what's already planned. Any date and time works.
- **If recent posts follow regular days, the next free one is suggested.** With posts already set for Friday, 01 Jan and Monday, 04 Jan, it suggests Wednesday, 06 Jan at 08:00. Without a clear pattern, it suggests nothing and starts at tomorrow, 08:00. A setting changes the time it starts with.
- **Changing a scheduled date** renames the file to match and updates links to it from other posts. Check whether the old address has ever been public before deciding about a redirect.

**Scheduling needs an honest message.** A scheduled post appears only when the site is next built after that date. The extension reads the build times from the site's GitHub workflows and estimates the next deployment. chriswiegman.com builds at 14:00 UTC, so an 08:00 post appears around 08:00 in winter and 09:00 in summer. If it can't find a scheduled build, it says so the first time someone schedules. Only about 10% of the studied sites with a Hugo workflow have one.

#### Sending to the site

**This is the only Git the extension does, and it doesn't look like Git.**

- **It sends only this page and the images it uses,** plus any post whose link to it was updated. Other changed files are left alone.
- **It writes the message:** "Schedule 04 Jan post", as chriswiegman.com does now.
- **Newer changes on GitHub are pulled in first.** The site's own workflows commit there every week, so this will be common. If they conflict, it stops and hands over to VS Code's Git tools.
- **If other commits are waiting,** it says so, as they'd go along too.
- **Edits to a published page** get an **Update** button that does the same.
- **Pages outside a section** can also be updated with today's date, as a page like Now says when it last changed. It's a second button, so fixing a typo doesn't change the date.
- **Drafts can be saved online** without publishing them. Skip editorial requirements while retaining file and Git safety checks.
- **A page that moved but wasn't sent** remembers where it was, so sending it later also removes the old file.
- **Without Git or a remote,** the button isn't there.

On chriswiegman.com, a qualifying push to `main` triggers deployment. Show the expected effect before sending.

### Keeping old links working

**Editing a published page can change its URL.** chriswiegman.com builds URLs from `:slug`, and 722 of its 723 posts don't set one, so Hugo uses the title. Fixing a typo in an old title would break every link to it.

- **Warn before it happens.** When an edit to a published page would change its URL, the panel shows the old and new ones.
- **Keep the current URL** is the default. For a title change, it writes the old slug to `slug`.
- **Use the new URL** adds the old one to `aliases`, so Hugo redirects it.
- **Dates count too.** Changing the year or month moves the page when they're in the URL. A slug can't fix that, so the choices are to use the new URL with an alias or cancel.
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
- **Reuse:** site detection and `hugo list all` parsing from Hugo Linker. Date, slug and publish checks from `hugo-tools`. Use shared fixtures to catch differences before extracting common code.
- **Trusted workspaces only,** because it runs Hugo. The path to Hugo (`hugoManager.hugoPath`) is a user setting that a site can't change.
- **The Details panel** follows the VS Code theme, works by keyboard and loads nothing from the internet. The preview loads whatever the site does.

## Original milestones and acceptance tests

These were the original build targets. Use them for regression and release checks. The [current roadmap](#what-to-build-next) supersedes the original sequencing.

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

Multilingual support and Codespaces or SSH preview remain follow-up work.

### The road to 1.0

**0.1.0 is the start of testing, not the finish.** Like the other Hugo extensions, this stays on 0.x for months of real use. Preview, image browsing and the pack arrive in 0.x releases.

**It's ready for 1.0 when:**

- It has run chriswiegman.com for months without losing or damaging a file.
- People with other themes have used it, and the detection problems they report are fixed.
- It still needs no setup, and any settings added along the way have stopped changing.

## The extension pack

A pack is only a Marketplace listing that installs other extensions, so each stays useful by itself.

| Extension | Responsibility | Integration test |
|---|---|---|
| Hugo Manager | Own the site index, editorial workflow and searchable link picker | Expose a versioned, read-only index per site with change notifications |
| Hugo Linker | Inline Markdown completion with posts and pages ranked first | Use Manager's index when available; when standalone, fall back to its own Hugo process with `node_modules/.bin` on `PATH`, ignore `node_modules/`, `public/` and `themes/` in its watcher, rank posts/pages above books, and stay responsive under `editor.quickSuggestions.other: false` |
| Hugo Image Importer | Clipboard paste, drag-and-drop and a callable import command with alt-text prompt or cursor placement | Share naming, bundle handling, subfolder site detection (`findSiteRoot`), nested front-matter keys, fold preservation and size warnings with Details. Keep Manager's standalone picker |
| Markdown Word Count | Prose and field statistics | Support `+++` TOML front matter, strip Hugo shortcodes (`{{< ... >}}` / `{{% ... %}}`), expose counts for Details and verify selection and session counts independently |
| Code Spell Checker | Optional spelling help already recommended by the blog | Respect existing dictionaries and allow it to be disabled |

Standardize the Marketplace `"publisher"` casing across the first-party manifests (`ChrisWiegman` vs `chriswiegman` in Markdown Word Count and AI Usage Limits) and add Hugo Manager and Hugo Linker (or the pack) to `chriswiegman.com/.vscode/extensions.json` and `hugo-tools`'s `hugo-vscode` scaffold.

Test the four first-party extensions alone and together. Check that a content change triggers one shared index refresh and a drop inserts one image. Coordinate image behavior with `hugo-pick-image`, which moves the original and refuses collisions. The editor copies and chooses a free name. Make that distinction visible, validate the destination before touching the original and never lose a source on failure.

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
