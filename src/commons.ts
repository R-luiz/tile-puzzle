/**
 * Wikimedia Commons as the image base: its featured pictures, their renditions and their credits.
 * https://commons.wikimedia.org/wiki/Commons:Featured_pictures
 */

export interface PuzzleImage {
  /** `c` + Commons page id, or `m` + key of an image imported on this device. */
  readonly id: string;
  readonly title: string;
  /** Size of the original, in pixels. */
  readonly width: number;
  readonly height: number;
  /** Small rendition, for galleries. */
  readonly thumb: string;
  /** Rendition to play on; empty for a Commons image until `largeRendition` is asked. */
  readonly large: string;
  /** Credit, empty when unknown or imported. */
  readonly author: string;
  readonly license: string;
  readonly licenseUrl: string;
  /** Page describing the image on Commons. */
  readonly page: string;
}

const API = "https://commons.wikimedia.org/w/api.php";
/** Sent as `Api-User-Agent`, as the Wikimedia User-Agent policy asks of browser scripts. */
const CLIENT = "tile-puzzle/1.0 (https://github.com/R-luiz/tile-puzzle)";
/** Search keyword for the files assessed as featured pictures (Wikidata P6731 = Q63348049). */
const FEATURED = "haswbstatement:P6731=Q63348049";
const UNWANTED = "-nude -nudity -naked -erotic";
/** Formats Commons renders as a plain bitmap; leaves out vector drawings, animations, video, documents. */
const BITMAPS: Record<string, true> = { "image/jpeg": true, "image/png": true, "image/tiff": true, "image/webp": true };
const GALLERY_WIDTH = "500";
const IMAGE_FIELDS = {
  prop: "imageinfo",
  iiprop: "url|size|mime|extmetadata",
  iiurlwidth: GALLERY_WIDTH,
  iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text of an HTML fragment, as Commons gives credits. The result is text: never insert it as HTML. */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** `value` as an absolute https URL when it is one, on a Wikimedia host if `wikimedia`; else empty. */
function httpsUrl(value: unknown, wikimedia: boolean): string {
  if (typeof value !== "string" || value === "") return "";
  try {
    const url = new URL(value, API);
    if (url.protocol === "http:" && !wikimedia) url.protocol = "https:";
    if (url.protocol !== "https:") return "";
    return !wikimedia || url.hostname.endsWith(".wikimedia.org") ? url.href : "";
  } catch {
    return "";
  }
}

/** One page of an `imageinfo` answer as a puzzle image, or null when it cannot be played. */
export function toPuzzleImage(page: unknown): PuzzleImage | null {
  const { pageid, title, imageinfo } = (page ?? {}) as { pageid?: unknown; title?: unknown; imageinfo?: unknown };
  const info = Array.isArray(imageinfo) ? (imageinfo[0] as Record<string, unknown> | undefined) : undefined;
  if (typeof pageid !== "number" || typeof title !== "string" || !info) return null;
  const { width, height, mime } = info;
  const thumb = httpsUrl(info.thumburl, true);
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0) return null;
  if (typeof mime !== "string" || BITMAPS[mime] !== true || thumb === "") return null;

  const metadata = (info.extmetadata ?? {}) as Record<string, { value?: unknown } | undefined>;
  const field = (name: string): string => {
    const value = metadata[name]?.value;
    return typeof value === "string" ? plainText(value) : "";
  };
  const author = field("Artist");
  return {
    id: `c${pageid}`,
    title: title.replace(/^File:/, "").replace(/\.[a-z0-9]{2,5}$/i, "").replaceAll("_", " "),
    width,
    height,
    thumb,
    large: "",
    author: author.length > 90 ? `${author.slice(0, 89)}…` : author,
    license: field("LicenseShortName"),
    licenseUrl: httpsUrl(metadata.LicenseUrl?.value, false),
    page: httpsUrl(info.descriptionurl, true),
  };
}

/** Panoramas and tall strips would be cut into slivers. */
export function isPlayable(image: PuzzleImage): boolean {
  const ratio = image.width / image.height;
  return ratio >= 0.5 && ratio <= 2.2;
}

async function queryPages(params: Record<string, string>, signal?: AbortSignal): Promise<unknown[]> {
  const search = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", ...params });
  const response = await fetch(`${API}?${search}`, { signal, headers: { "Api-User-Agent": CLIENT } });
  if (!response.ok) throw new Error(`Wikimedia Commons a répondu ${response.status}`);
  const body = (await response.json()) as { query?: { pages?: unknown[] }; error?: { info?: string } };
  if (body.error) throw new Error(body.error.info ?? "Wikimedia Commons a refusé la demande");
  return body.query?.pages ?? [];
}

/** The images of these Commons pages, in the order asked; pages that no longer exist are left out. */
export async function imagesByIds(pageIds: readonly number[], signal?: AbortSignal): Promise<PuzzleImage[]> {
  const found = new Map<string, PuzzleImage>();
  // The API answers for 50 pages at most per request.
  for (let start = 0; start < pageIds.length; start += 50) {
    const pages = await queryPages({ ...IMAGE_FIELDS, pageids: pageIds.slice(start, start + 50).join("|") }, signal);
    for (const page of pages) {
      const image = toPuzzleImage(page);
      if (image) found.set(image.id, image);
    }
  }
  return pageIds.flatMap((pageId) => found.get(`c${pageId}`) ?? []);
}

/** Featured pictures matching `text`, most relevant first. */
export async function searchImages(text: string, signal?: AbortSignal): Promise<PuzzleImage[]> {
  const pages = (await queryPages(
    {
      ...IMAGE_FIELDS,
      generator: "search",
      gsrnamespace: "6",
      gsrlimit: "40",
      gsrsearch: `${FEATURED} filemime:image/jpeg ${UNWANTED} ${text}`,
    },
    signal,
  )) as { index?: number }[];
  return pages
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => toPuzzleImage(page) ?? [])
    .filter(isPlayable)
    .slice(0, 24);
}

/** Commons' picture of the day, or null when that day's media is not a playable image. */
export async function pictureOfTheDay(day: Date, signal?: AbortSignal): Promise<PuzzleImage | null> {
  const pages = await queryPages(
    { ...IMAGE_FIELDS, generator: "images", titles: `Template:Potd/${day.toISOString().slice(0, 10)}` },
    signal,
  );
  return pages.flatMap((page) => toPuzzleImage(page) ?? []).find(isPlayable) ?? null;
}

/**
 * Address of a rendition about `width` pixels wide. Commons serves a fixed set of widths and
 * says which address holds the one asked: the address is never built here.
 */
export async function largeRendition(image: PuzzleImage, width: number, signal?: AbortSignal): Promise<string> {
  const pages = (await queryPages(
    { prop: "imageinfo", iiprop: "url", iiurlwidth: String(width), pageids: image.id.slice(1) },
    signal,
  )) as { imageinfo?: { thumburl?: unknown }[] }[];
  const url = httpsUrl(pages[0]?.imageinfo?.[0]?.thumburl, true);
  if (url === "") throw new Error(`Wikimedia Commons n'a plus l'image ${image.title}`);
  return url;
}
