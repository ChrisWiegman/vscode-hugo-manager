# Hugo Manager

A VS Code extension that turns the editor into a CMS for Hugo sites. Find any page, write without front matter in the way, see the real page as you type and publish with a button.

**There's nothing to set up.** Open a Hugo site and the extension works out your content types, fields, file names and drafts from Hugo and your newest pages.

## Usage

Open your site folder in VS Code, trust it and select **Hugo Manager** in the activity bar.

| To do this | Do this |
|---|---|
| Find a page | `Cmd+Alt+P`, then type part of a title, a tag, a year, a phrase or a URL |
| Find it in 1 section | Add `in:books`, `in:pages` or `in:drafts` to the search |
| Keep a page within reach | Right-click it in the list and use **Pin to the Top** |
| Start a post | `Cmd+Alt+N` |
| Link to another page | `Cmd+Alt+L` while writing |
| Change the title, tags and other fields | Use the **Details** panel beside the editor |
| Publish or schedule | Press the button in the Details panel, check what will happen and confirm |
| Keep a draft online without publishing it | **Save Draft to GitHub** in the Details panel |
| Write without distractions | **Start Writing Mode** in the **…** menu above the editor. Press `Escape` twice to leave |
| See the page | Press the preview button above the editor or `Cmd+K V` |
| Add a new image | Paste it or drag it in while holding `Shift`, then type the alt text |
| Reuse an image | `Cmd+Alt+I` or right-click while writing, or press **Reuse…** on an image field |

On Windows and Linux, use `Shift+Alt` in place of `Cmd+Alt`, and `Shift+Alt+M` for images.

## Writing

- **Front matter folds away** when a page opens. Click the arrow beside the first line to open it.
- **The file is the only place anything is kept.** Changing a field changes that field and nothing else, including your comments, quotes and the order of the fields.
- **Tags are suggested** from what you wrote and what usually goes together. **Rename a Tag or Category** changes one everywhere, and shows every change first.
- **Related pages are listed** at the bottom of the Details panel, with a button to insert a link. So are the pages this one links to and those that link here. **Preview** shows any of them without leaving your text.
- **Writing mode is VS Code's Zen Mode** with the front matter folded. An open preview stays beside the text, and everything is back in place when you leave. The `zenMode` settings change what it hides.
- **The Details panel counts for you:** the characters in the title and description, how much you wrote since you opened the page and how long it takes to read. With [Markdown Word Count](https://marketplace.visualstudio.com/items?itemName=chriswiegman.cw-markdown-word-count) installed, both count the same way.
- **The preview is your real site,** with drafts and scheduled pages. It updates while you type, before you save. On site pages it replaces VS Code's Markdown preview.
- **The preview follows you.** It scrolls along with the editor, and double-clicking a paragraph takes you to it in the text. It can show the page as a phone, tablet or desktop does, and in light or dark if the site has both.
- **Card shows how a link to the page looks** on other sites, read from the built page, and says when its image or description is missing.
- **New images go where your others are.** An image without a name gets that of the page, and one your site already has isn't added again. The folder comes from the settings of [Hugo Image Importer](https://marketplace.visualstudio.com/items?itemName=ChrisWiegman.vscode-hugo-image-importer), or `assets/images` by year and month.
- **Rename or replace an image** in the image browser. It shows every page that has it first, and names templates and other files that mention it.
- **Live addresses are protected.** If an edit would change the URL of a published page, the extension keeps the old one or redirects it.

## Publishing

- **Nothing happens before you confirm.** The confirmation shows the date, the URL, where the file goes and every file that is sent, with its changes, along with anything worth fixing, such as an image that doesn't exist.
- **Only your page is sent.** The extension commits the page and its images, then pushes to the branch you're on. Other changed files stay where they are. Commits you haven't pushed yet go along, and the confirmation lists them.
- **Links follow a post that moves.** Pages that link to it are updated and sent along. If one of them holds other work you haven't sent, the extension stops and tells you.
- **Scheduling suggests your next free day** if you post on regular days, and you can pick any date and time. A scheduled page appears when your site is next built after its date, so the site needs a scheduled build. GitHub often starts those hours late, so a page can be due without being live.
- **Pages can get today's date when you update them,** which suits a page that says when it last changed. **Update** alone leaves the date as it is.
- **Check the Live Page** in the Details panel looks at your public site when you ask. It says whether the page has the text you sent, and separately how the build on GitHub went. When a workflow gives a warning a title, such as `::warning title=IndexNow::It didn't answer`, that shows on a line of its own. An old page doesn't count, and what it can't find out is shown as unknown.
- **Check Links to Other Sites** in the **…** menu of the content list tries every link on your site that leads elsewhere, and puts the broken ones in the Problems view. It needs [Lychee](https://lychee.cli.rs/guides/getting-started/), uses the site's `lychee.toml` if there is one and only runs when you ask.
- **Without a Git remote,** publishing changes the file and leaves the rest to you.

## Planning

**The Publishing view appears once you post on regular days or schedule something.** If you do neither, you never see it.

- **It shows the next 4 weeks:** what's live, what's scheduled and which of your usual days are still open.
- **Select an open day** to start a draft for it, give it a draft you already have or skip it.
- **A pencilled-in page is still a draft.** The day is kept in the date field of its front matter, and nothing is published until you schedule it. `hugo-publish` replaces that date.
- **Drag a page to another day,** or right-click it and use **Pick a Day…**. A scheduled page goes through the usual confirmation.

## Requirements

- **[Hugo](https://gohugo.io/installation/)**, installed locally.
- **Git**, with a branch that tracks a remote, to send pages to your site.
- **[Lychee](https://lychee.cli.rs/guides/getting-started/)**, only to check links to other sites.
- **A trusted workspace**, because the extension runs Hugo and Git in your site folder.

## Configuration

| Setting | Default | Description |
|---|---|---|
| `hugoManager.hugoPath` | `hugo` | Path to the Hugo executable. Change it when Hugo isn't on your `PATH`. This is a user setting and can't be set per workspace. |
| `hugoManager.frontMatter.fold` | `true` | Fold front matter when a page opens. |
| `hugoManager.schedule.defaultTime` | Empty | Time to start with when scheduling, such as `08:00`. When empty, it's the time you usually post, or 08:00 if that isn't clear. |
| `hugoManager.schedule.timeZone` | Empty | Time zone for dates, such as `America/Chicago`. When empty, it's the one in the site's `.hugo-tools.json` or Hugo config, or the one of your computer. |
| `hugoManager.schedule.days` | Empty | Days you post on, such as `mon`, `wed` and `fri`. When empty, they come from your newest posts. |
| `hugoManager.publish.requiredFields` | Empty | Fields a page needs before it can be published, by section, such as `{ "posts": ["tags"] }`. Use `pages` for pages outside a section. |
| `hugoManager.publish.recommendedFields` | Empty | Fields to mention when they're empty, by section. Fields most pages have are always mentioned. |

## Known limits

- VS Code can't hide lines completely, so 1 dimmed line of front matter stays visible.
- JSON front matter can only be edited in the file.
- Codespaces and SSH aren't supported yet.

If something doesn't work, check the **Hugo Manager** output channel.

## License

MIT
