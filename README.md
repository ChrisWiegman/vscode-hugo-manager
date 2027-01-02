# Kana CMS

A VS Code extension that turns the editor into a Content Management System (CMS) for Hugo sites. Find any page, write without front matter in the way, see the real page as you type and publish with a button.

![A draft in VS Code with the list of pages on the left, the text beside a live preview of the site, and the Details panel with its title, tags, images and publish buttons on the right](assets/screenshot.png)

This is an independent project. It isn't affiliated with or endorsed by the [Hugo](https://gohugo.io) project.

**There's nothing to set up.** Open a Hugo site and the extension works out your content types, fields, file names and drafts from Hugo and your newest pages.

## Getting started

**You need [Hugo](https://gohugo.io/installation/)** on your computer, and Git to send pages to your site.

1. **Install Kana CMS** from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=ChrisWiegman.vscode-kana-cms), or search for it in the Extensions view.
2. **Open your site folder** in VS Code and trust it.
3. **Select Kana CMS in the activity bar.** Your drafts, scheduled pages and the rest of the site are listed there.
4. **Open a page.** Its front matter folds away and the preview button appears above the editor.
5. **Press Show Details** above the editor. The title, tags, images and other fields open on the other side of the text, along with the buttons to publish.

## How to do things

| To do this | On a Mac | On Windows and Linux |
|---|---|---|
| Find a page by title, tag, year, phrase or URL | `Cmd+Alt+P` | `Shift+Alt+P` |
| Start a post | `Cmd+Alt+N` | `Shift+Alt+N` |
| Link to another page while writing | `Cmd+Alt+L` | `Shift+Alt+L` |
| Reuse an image from your site | `Cmd+Alt+I` | `Shift+Alt+M` |
| Preview the page | `Cmd+K V` or `Cmd+Shift+V` | `Ctrl+K V` or `Ctrl+Shift+V` |

The rest is in the Details panel, the **…** menus and the Command Palette, under **Kana CMS**:

| To do this | Do this |
|---|---|
| Publish or schedule | Press **Publish** or **Schedule…** in the Details panel, check what will happen and confirm |
| Send an edit to a live page | Press **Update** in the Details panel |
| Move a scheduled page | Press **Change Date…** in the Details panel |
| Take a page off the site | Press **Back to Draft** in the Details panel |
| Keep a draft online without publishing it | Press **Save Draft to GitHub** in the Details panel, or the name of your own host |
| Start a page, or anything else that isn't a post | **New Page or Other Content…** in the **…** menu of the content list |
| Add a new image | Paste it, or drag it in while holding `Shift`, then type the alt text. **Add an Image from This Computer…** is in the right-click menu |
| Write without distractions | **Start Writing Mode** in the **…** menu above the editor. Press `Escape` twice to leave |
| Show or hide the front matter | **Toggle Front Matter** in the **…** menu above the editor |

## Finding pages

- **The list follows your site:** pages in the order of your menus, posts by year and month, and other sections by folder. **Group By…** changes that to tags, categories or a plain list.
- **Icons show the status:** a green check for published, a yellow pencil for drafts, a blue clock for scheduled and a gray crossed circle for expired. An up arrow means the latest version is only on this computer.
- **Search covers the text too.** Add `in:books`, `in:pages` or `in:drafts` to search 1 section.
- **Pin to the Top** keeps a page within reach. Right-click it in the list.

## Starting a page

**A new post uses your site's own archetype and opens as a draft.** If your site has a drafts folder, it asks nothing. Saving names the file after its title, so tabs say which draft is which, and publishing gives it its final path. A name you pick yourself stays. Otherwise it asks for a title and suggests a path like those of your newest pages, which you can edit.

## Writing

- **Front matter folds away** when a page opens. Click the arrow beside the first line to open it.
- **The file is the only place anything is kept.** Changing a field changes that field and nothing else, including your comments, quotes and the order of the fields.
- **Tags are suggested** from what you wrote and what usually goes together. **Rename a Tag or Category…** in the **…** menu of the content list changes one everywhere, after naming the pages that have it. **Choose Pages…** lets you leave some out.
- **Related pages are listed** at the bottom of the Details panel, with a button to insert a link. So are the pages this one links to and those that link here. **Preview** shows any of them without leaving your text.
- **Writing mode is VS Code's Zen Mode** with the front matter folded. An open preview stays beside the text, and everything is back in place when you leave. The `zenMode` settings change what it hides.
- **The Details panel counts for you:** the characters in the title and description, how much you wrote since you opened the page and how long it takes to read.
- **The preview is your real site,** with drafts and scheduled pages. It updates while you type, before you save. On site pages it replaces VS Code's Markdown preview. **Open Hugo Preview in Browser** in the Command Palette shows the same page there.
- **The preview follows you.** It scrolls along with the editor, and double-clicking a paragraph takes you to it in the text. It can show the page as a phone, tablet or desktop does, and in light or dark if the site has both.
- **Card shows how a link to the page looks** on other sites, read from the built page, and says when its image or description is missing.
- **New images are named and filed for you.** An image without a name gets that of the page, and one your site already has isn't added again. They go in `assets/images` by year and month, unless the settings of Hugo Image Importer say otherwise.
- **Rename or replace an image** in the image browser. It names the pages that have it first, and names templates and other files that mention it.
- **Live addresses are protected.** If a new title would change the URL of a published page, the extension keeps the old one. You can also use the new one and redirect the old. The same goes for a page you take back to draft and publish again, or rename in the Explorer.

## Publishing

- **Nothing happens before you confirm.** When you publish or schedule, you can send the page or keep it **Only on This Computer**. The confirmation shows the date, the URL, where the file goes and every file that is sent, with its changes, along with anything worth fixing, such as an image that doesn't exist.
- **Only your page is sent.** The extension commits the page and its images, then pushes to the branch you're on. Other changed files stay where they are. Commits you haven't pushed yet go along, and the confirmation lists them.
- **Links follow a post that moves.** Pages that link to it are updated and sent along. If one of them holds other work you haven't sent, the extension stops and tells you.
- **Scheduling suggests your next free day** if you post on regular days, and you can pick any date and time. A scheduled page appears when your site is next built after its date, so the site needs a scheduled build. GitHub often starts those hours late, so a page can be due without being live.
- **Pages outside a section can get today's date when you update them,** which suits a page such as Now. **Update** alone leaves the date as it is.
- **Check the Live Page** in the Details panel looks at your public site when you ask. It says whether the page has the text you sent, and separately how the build on GitHub went. When a workflow gives a warning a title, such as `::warning title=IndexNow::It didn't answer`, that shows on a line of its own. An old page doesn't count, and what it can't find out is shown as unknown.
- **Without a Git remote,** publishing changes the file and leaves the rest to you.
- **If something fails, the page goes back to how it was.** If only the sending fails, the page is ready on your computer and **Send** or **Update** tries again.

## Planning

**The Publishing view appears once you post on regular days or schedule something.** If you do neither, you never see it.

- **It shows the next 4 weeks:** what's live, what's scheduled and which of your usual days are still open.
- **Select an open day** to start a draft for it, give it a draft you already have or skip it.
- **A pencilled-in page is still a draft.** The day is kept in the date field of its front matter, and nothing is published until you schedule it. `hugo-publish` replaces that date.
- **Drag a page to another day,** or right-click it and use **Pick a Day…**. A scheduled page goes through the usual confirmation.

## Works with

None of these are needed, and each works without Kana CMS too:

- **[Hugo Linker](https://marketplace.visualstudio.com/items?itemName=ChrisWiegman.vscode-hugo-linker)** suggests pages as you type a link, and reads them from Kana CMS.
- **[Hugo Image Importer](https://marketplace.visualstudio.com/items?itemName=ChrisWiegman.vscode-hugo-image-importer)** shares its image folder settings, and handles dropped images when it's installed.
- **[Markdown Word Count](https://marketplace.visualstudio.com/items?itemName=chriswiegman.cw-markdown-word-count)** counts the words, so both show the same number.
- **[hugo-tools](https://github.com/ChrisWiegman/hugo-tools)** publishes from the command line. Kana CMS follows the time zone and rules for posts in its `.hugo-tools.json`.

## Requirements

- **VS Code 1.151** or newer.
- **[Hugo](https://gohugo.io/installation/)**, installed locally.
- **Git**, with a branch that tracks a remote, to send pages to your site.
- **A trusted workspace**, because the extension runs Hugo and Git in your site folder.

## Configuration

**Every setting is optional.** Look for **Kana CMS** in VS Code's settings.

| Setting | Default | Description |
|---|---|---|
| `kanaCms.hugoPath` | `hugo` | Path to the Hugo executable. Change it when Hugo isn't on your `PATH`. This is a user setting and can't be set per workspace. |
| `kanaCms.frontMatter.fold` | `true` | Fold front matter when a page opens. |
| `kanaCms.schedule.defaultTime` | Empty | Time to start with when scheduling, such as `08:00`. When empty, it's the time you usually post, or 08:00 if that isn't clear. |
| `kanaCms.schedule.timeZone` | Empty | Time zone for dates, such as `America/Chicago`. When empty, it's the one in the site's `.hugo-tools.json` or Hugo config, or the one of your computer. |
| `kanaCms.schedule.days` | Empty | Days you post on, such as `mon`, `wed` and `fri`. When empty, they come from your newest posts. |
| `kanaCms.publish.requiredFields` | Empty | Fields a page needs before it can be published, by section, such as `{ "posts": ["tags"] }`. Use `pages` for pages outside a section. |
| `kanaCms.publish.recommendedFields` | Empty | Fields to mention when they're empty, by section. Fields most pages have are always mentioned. |

## Known limits

- VS Code can't hide lines completely, so 1 dimmed line of front matter stays visible.
- JSON front matter can only be edited in the file. So can fields more than 1 level deep.
- Only Markdown pages can be edited with it.
- On a site with several content folders, only the main one is used.
- Pages in a Git submodule can't be sent from here. Use Source Control for those.
- There's nothing yet to manage translations on a site with more than 1 language.
- Build times and build results are only read from GitHub workflows.
- On a site whose dates have no time, a draft can't be pencilled in for today, as it looks the same as one you just started.
- Codespaces and SSH aren't supported yet.

## Getting help

**If something doesn't work,** check the **Kana CMS** output channel, then [open an issue](https://github.com/ChrisWiegman/vscode-kana-cms/issues) with what it says and your versions of Hugo and VS Code. Take out anything private first.

## License

[MIT](LICENSE.txt)
