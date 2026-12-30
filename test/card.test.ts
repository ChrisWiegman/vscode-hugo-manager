import * as assert from "assert";
import { readShared, shareNotes } from "../src/card";

const URL = "http://localhost:1/2026/01/a/";

describe("readShared", () => {
	it("reads what is shared, however it is written", () => {
		const page = readShared(`<title>Page - Site</title>
			<!-- <meta property="og:title" content="Commented out"> -->
			<script>'<meta property="og:title" content="In a script">'</script>
			<meta content="It&#39;s &quot;here&quot; &gt; there" property="og:title" /><meta property=og:title content=Second>
			<meta name="description" content="Plain"><meta property="og:description" content="Shared">
			<meta property="og:image" content="/images/a.jpg"><link rel="site.standard.document" href="at://x">`, URL);

		assert.deepStrictEqual(page, { title: "It's \"here\" > there", description: "Shared", image: "http://localhost:1/images/a.jpg", alt: "", hasOpenGraph: true, isDocument: true });
	});

	it("falls back to the title and description of the page", () => {
		assert.deepStrictEqual(readShared("<title>Only &amp; title</title><meta name=description content='Text'>", URL), { title: "Only & title", description: "Text", image: "", alt: "", hasOpenGraph: false, isDocument: false });
	});
});

describe("shareNotes", () => {
	const page = { title: "A", description: "B", image: "http://x/a.jpg", alt: "", hasOpenGraph: true, isDocument: false };
	const large = { found: true, size: 2_400_000, type: "image/jpeg" };

	it("says nothing about a good card", () => {
		assert.deepStrictEqual(shareNotes(page, { ...large, size: 1000 }, { description: "B" }), []);
		assert.deepStrictEqual(shareNotes(page, undefined, { description: "B" }), []);
		assert.deepStrictEqual(shareNotes(page, large, { description: "B" }), []);
	});

	it("tells which outputs are affected", () => {
		assert.match(shareNotes({ ...page, isDocument: true }, large, { description: "B" }).join(), /^The image is 2\.4 MB\. Standard\.site/);
		assert.match(shareNotes(page, { found: false, size: 0, type: "" }, { description: "B" }).join(), /^The image can't be found/);
		assert.match(shareNotes(page, undefined, { description: "" }).join(), /^The description field is empty/);
		assert.match(shareNotes({ ...page, hasOpenGraph: false, image: "" }, undefined, { description: "B" }).join(), /^Your theme doesn't add/);
	});
});
