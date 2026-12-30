# Most Hugo Sites Fit One Model — Research · 29 Dec, 2026

**One model covers most Hugo sites, as long as it learns from each site's own content.** Theme presets won't work. There are too many themes, and people don't follow them closely.

**Why it matters:** chriswiegman.com is unusual in the places the plan leaned on it most. Drafts in their own folder, files renamed when published and an archetype per type are all rare.

## What was measured

- **2,991 public sites** on GitHub, with 404,390 Markdown pages.
- **671 themes,** nearly all of the official Hugo theme list.
- **4,601 repos were fetched.** Themes, duplicates, sites with fewer than 5 pages and repos with no Hugo config were left out.

**The catch:** these are public repos found through GitHub search. Private and company sites aren't here, and drafts people never commit can't be counted. Files were read directly and the sites weren't built.

## How chriswiegman.com compares

"Main section" is the section with the most dated pages. 2,413 sites have one with at least 3.

| | chriswiegman.com | Everyone else |
|---|---|---|
| **Where drafts live** | `content/drafts/` | Of 914 sites with drafts, 99% have some in their final section. 20 use a drafts folder, and only 6 of those have it at the top of `content/` |
| **One file or a folder per page** | One file | 31% mostly use a folder per page (a page bundle) |
| **Date in the path** | `2026/12-30-slug.md` | 21% have a date in the path or filename |
| **Main section** | `posts` | `posts` 36%, `post` 15%, `blog` 13%, then a long tail |
| **Front matter** | YAML | YAML 81%, TOML 18%, JSON 0.2% |
| **After publishing** | Writes `draft: false` | 39% mostly write it, 49% never do |
| **Archetypes** | 5, from the theme | 68% have their own, but only 17% have one for a specific type |
| **Image field** | `images`, a list | No standard. `image` 14%, `cover` 6%, `images` 6%, then many others |
| **Languages** | 1 | 15% have more than 1 |
| **Scheduled builds** | Daily | 10% of the 1,681 sites with a Hugo workflow on GitHub |

## What this says about the design

- **Learn from recent pages, not the theme.** There were more than 700 theme names, and the most popular (PaperMod) had about 11% of sites.
- **Recent pages are a good guide.** In 88% of main sections, at least 8 of the newest 10 pages share 1 file layout. In 93%, the newest page only used fields seen in the 20 before it.
- **Archetypes are a starting point, not a definition.** In 75% of main sections with an archetype, it lacks a field that at least half the pages use. In 28%, it's in a different format from the pages.
- **Most publishing is small.** For most sites it means changing the draft flag and date. The file stays where it is.
- **Filenames can't be assumed from titles.** Only 11% of sites mostly match a simple slug of the title, so the name needs to be a suggestion people can edit.
- **Fields can be nested.** 26% of main sections have at least 1 nested field, often `cover` with an `image` inside.

## What Hugo already does for us

Tested with Hugo 0.173.2:

- **`hugo new content --kind books`** uses the book archetype wherever the file goes, including a drafts folder. Without `--kind`, a book in `content/drafts/books/` gets the wrong archetype.
- **`hugo list all`** reports drafts correctly even when a parent page sets `draft` for a whole section. The file alone doesn't show that.
- **`hugo config`** gives the taxonomies, permalinks and which front matter fields count as dates. 5% of sites change the date rules.
- **Archetypes can fail.** The `posts` archetype in `kana-hugo-theme` gives an error on a timestamp filename.

**The verdict:** detect how a site works, let people correct it and treat chriswiegman.com as a configured site rather than the default.
