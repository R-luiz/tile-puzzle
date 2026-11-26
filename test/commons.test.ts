import assert from "node:assert/strict";
import { test } from "node:test";
import { isPlayable, plainText, toPuzzleImage } from "../src/commons.ts";

/** A page as the Commons API answered it on 2026-11-26 (fields the client asks for). */
const page = {
  pageid: 17567634,
  ns: 6,
  title: "File:Crepuscular rays at Sunset near Waterberg Plateau.jpg",
  imageinfo: [
    {
      size: 12573712,
      width: 5610,
      height: 3738,
      thumburl:
        "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/92/Crepuscular_rays_at_Sunset_near_Waterberg_Plateau.jpg/500px-Crepuscular_rays_at_Sunset_near_Waterberg_Plateau.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
      thumbwidth: 500,
      thumbheight: 333,
      url: "https://upload.wikimedia.org/wikipedia/commons/9/92/Crepuscular_rays_at_Sunset_near_Waterberg_Plateau.jpg",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:Crepuscular_rays_at_Sunset_near_Waterberg_Plateau.jpg",
      extmetadata: {
        Artist: {
          value:
            '<a href="//commons.wikimedia.org/wiki/User:Alchemist-hp" title="User:Alchemist-hp">Alchemist-hp</a> (<a rel="nofollow" class="external text" href="http://www.pse-mendelejew.de">www.pse-mendelejew.de</a>)',
          source: "commons-desc-page",
        },
        LicenseShortName: { value: "FAL", source: "commons-desc-page", hidden: "" },
        LicenseUrl: { value: "http://artlibre.org/licence/lal/en", source: "commons-desc-page" },
      },
      mime: "image/jpeg",
    },
  ],
};

function withInfo(changes: Record<string, unknown>): unknown {
  return { ...page, imageinfo: [{ ...page.imageinfo[0], ...changes }] };
}

test("a Commons page becomes an image with a readable title and its credit", () => {
  assert.deepEqual(toPuzzleImage(page), {
    id: "c17567634",
    title: "Crepuscular rays at Sunset near Waterberg Plateau",
    width: 5610,
    height: 3738,
    thumb: page.imageinfo[0].thumburl,
    large: "",
    author: "Alchemist-hp (www.pse-mendelejew.de)",
    license: "FAL",
    licenseUrl: "https://artlibre.org/licence/lal/en",
    page: "https://commons.wikimedia.org/wiki/File:Crepuscular_rays_at_Sunset_near_Waterberg_Plateau.jpg",
  });
});

test("media that cannot be cut into tiles are left out", () => {
  assert.equal(toPuzzleImage(withInfo({ mime: "video/webm" })), null);
  assert.equal(toPuzzleImage(withInfo({ mime: "image/svg+xml" })), null);
  assert.equal(toPuzzleImage(withInfo({ width: 0 })), null);
  assert.equal(toPuzzleImage({ pageid: 1, title: "File:Gone.jpg", missing: true }), null);
  assert.equal(toPuzzleImage(null), null);
});

test("only https addresses on Wikimedia hosts are accepted for the picture", () => {
  assert.equal(toPuzzleImage(withInfo({ thumburl: "https://example.org/a.jpg" })), null);
  assert.equal(toPuzzleImage(withInfo({ thumburl: "http://upload.wikimedia.org/a.jpg" })), null);
  assert.equal(toPuzzleImage(withInfo({ thumburl: "javascript:alert(1)" })), null);
  assert.equal(toPuzzleImage(withInfo({ thumburl: "https://wikimedia.org.example.org/a.jpg" })), null);
  assert.equal(toPuzzleImage(withInfo({ descriptionurl: "https://example.org/x" }))?.page, "");
});

test("a licence link that is not a web address is dropped", () => {
  const metadata = (LicenseUrl: unknown) => withInfo({ extmetadata: { LicenseUrl: { value: LicenseUrl } } });
  assert.equal(toPuzzleImage(metadata("javascript:alert(1)"))?.licenseUrl, "");
  assert.equal(toPuzzleImage(metadata("//creativecommons.org/licenses/by-sa/4.0"))?.licenseUrl, "https://creativecommons.org/licenses/by-sa/4.0");
  assert.equal(toPuzzleImage(metadata(undefined))?.licenseUrl, "");
});

test("a missing credit gives empty fields, a very long author is cut", () => {
  const bare = toPuzzleImage(withInfo({ extmetadata: undefined }));
  assert.deepEqual([bare?.author, bare?.license, bare?.licenseUrl], ["", "", ""]);
  const long = toPuzzleImage(withInfo({ extmetadata: { Artist: { value: "x".repeat(200) } } }));
  assert.equal(long?.author.length, 90);
  assert.ok(long?.author.endsWith("…"));
});

test("credits written in HTML are read as text", () => {
  assert.equal(plainText('<bdi><a href="https://www.wikidata.org/wiki/Q57175365"><span title="photographe">Frank Schulenburg</span></a></bdi>'), "Frank Schulenburg");
  assert.equal(plainText("Diego&nbsp;Delso,\n  <i>CC&#160;BY-SA</i> &amp; co &#x263A; &bogus;"), "Diego Delso, CC BY-SA & co ☺ &bogus;");
  assert.equal(plainText("a<script>alert(1)</script>b<style>p{}</style>c"), "a b c");
  assert.equal(plainText("&#1114112; &#0;"), "&#1114112; &#0;");
});

test("panoramas and tall strips are not offered", () => {
  const sized = (width: number, height: number) => toPuzzleImage(withInfo({ width, height }))!;
  assert.ok(isPlayable(sized(3000, 2000)));
  assert.ok(isPlayable(sized(2000, 3000)));
  assert.ok(!isPlayable(sized(21495, 4649)));
  assert.ok(!isPlayable(sized(1000, 2500)));
});
