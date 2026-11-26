// Builds src/catalog.json: per theme, the page ids of Wikimedia Commons featured
// pictures that make good puzzles. Run with `npm run catalog` (Node 24 strips the types).
//
// This file is the single source of truth for which Commons categories feed each
// theme and for the content blacklist. The app only reads the generated JSON.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

const API = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "tile-puzzle-catalog/1.0 (https://github.com/R-luiz/tile-puzzle; contact@robinluiz.fr)";
const FEATURED_CATEGORY = "Category:Featured pictures on Wikimedia Commons";
const OUTPUT = join(import.meta.dirname, "..", "src", "catalog.json");

const BATCH = 50;
const MAX_PER_THEME = 600;
const MIN_PER_THEME = 150;
const MAX_OUTPUT_BYTES = 80 * 1024;
const MIN_ASPECT = 0.62;
const MAX_ASPECT = 2.0;
const MIN_LONG_SIDE = 1920;
const MIN_SHORT_SIDE = 1200;
const MAX_ATTEMPTS = 8;

type ThemeId = "paysages" | "animaux" | "plantes" | "architecture" | "villes" | "espace" | "peintures" | "nuit";

interface Source {
  readonly category: string;
  /** How many levels of subcategories to walk below `category` (0 = its own files only). */
  readonly depth: number;
}

interface Theme {
  readonly id: ThemeId;
  readonly label: string;
  readonly sources: readonly Source[];
  /** Subcategories whose title matches are not walked: they drift off the theme. */
  readonly skip?: RegExp;
  /**
   * Also run the blacklist over the parents of the file's categories. Artwork files often
   * sit only in a category named after the work, whose parents say what it depicts.
   */
  readonly parentCategories?: boolean;
}

const fp = (subject: string, depth = 0): Source => ({ category: `Category:Featured pictures of ${subject}`, depth });
const category = (name: string, depth = 0): Source => ({ category: `Category:${name}`, depth });

/** By-user galleries mix every subject; never walk them. */
const SKIP_ALWAYS = /\bby (?:user\b|User:|Ermell\b)/;

const THEMES: readonly Theme[] = [
  {
    id: "paysages",
    label: "Paysages",
    sources: [
      fp("landscapes"),
      fp("landscapes by country", 1),
      fp("mountains", 2),
      fp("lakes", 1),
      fp("coasts", 1),
      fp("waterfalls"),
      fp("watercourses"),
      fp("geysers"),
      fp("forests", 1),
      fp("caves"),
      fp("volcanoes", 1),
      fp("glaciers in Iceland"),
      fp("waterfalls in Iceland"),
    ],
  },
  {
    id: "animaux",
    label: "Animaux",
    sources: [fp("birds", 6), fp("mammals", 6), fp("reptiles", 6), fp("fish", 6), fp("amphibians", 6), fp("Lepidoptera", 6)],
    skip: /\bby country\b|bones and fossils|specimens|caterpillars|equestrian/,
  },
  {
    id: "plantes",
    label: "Fleurs et plantes",
    sources: [fp("plants", 2), fp("flowers", 2), fp("trees", 1), fp("fruit", 1), fp("fungi", 2)],
    skip: /\bforests\b/,
  },
  {
    id: "architecture",
    label: "Architecture",
    sources: [
      fp("architecture"),
      fp("buildings", 2),
      fp("castles", 1),
      fp("palaces"),
      fp("fortresses"),
      fp("bridges", 2),
      fp("religious buildings", 3),
      fp("churches", 2),
      fp("building interiors", 2),
      fp("architecture by country", 2),
      fp("windmills", 1),
      fp("towers", 1),
    ],
    skip: /\bmuseums?\b/i,
  },
  {
    id: "villes",
    label: "Villes",
    sources: [fp("cityscapes", 1)],
  },
  {
    id: "espace",
    label: "Espace",
    sources: [
      fp("astronomy", 4),
      fp("planets", 2),
      fp("Solar System", 3),
      fp("the Moon", 1),
      fp("space exploration", 2),
      fp("Earth from space", 2),
    ],
    skip: /\bsunrises\b|\bsunsets\b|space posters|\baurora\b|from NASA/,
  },
  {
    id: "peintures",
    label: "Peintures",
    sources: [fp("paintings", 3), fp("Christian paintings", 2), category("Featured pictures from the Google Art Project")],
    skip: /Heinrich Berann/,
    parentCategories: true,
  },
  {
    id: "nuit",
    label: "Nuit",
    sources: [category("Featured night photography", 2), fp("aurora")],
    skip: /\btwilights\b/,
  },
];

interface BlacklistGroup {
  readonly reason: string;
  readonly patterns: readonly RegExp[];
  /** Apply only to these themes. */
  readonly only?: readonly ThemeId[];
  /** Apply to every theme but these. */
  readonly except?: readonly ThemeId[];
  /** A title or category matching this is exempt from the group (it describes what a painting shows). */
  readonly unless?: RegExp;
}

// Matched case-insensitively, diacritics removed, against the file title (without
// "File:" and extension) and the names of its non-hidden categories.
const BLACKLIST: readonly BlacklistGroup[] = [
  {
    reason: "nudity",
    patterns: [
      /\bnud(?:e|es|ity)\b(?! baby jesus)/i, /\bnues?\b/i, /\bnus\b/i, /\bnaked\b/i, /\bnackt/i, /\bdesnud/i,
      /\btopless\b/i, /\bbreasts?\b/i, /\bbreastfeeding\b/i, /\bnipples?\b/i, /\bgenital/i,
      /\berotic/i, /\bsex\b/i, /\bsexual\b(?! dimorphism)/i, /\bcopulat/i,
      /\bunderwear\b/i, /\blingerie\b/i, /\bbikinis?\b/i,
    ],
  },
  {
    reason: "death",
    patterns: [
      /\bcorpses?\b/i, /\bcadavers?\b/i, /\bcarcass/i, /\bcarrion\b(?! crows?)/i, /\broadkill\b/i,
      /\bdead\b(?![\s-]+(?:trees?|wood|leaves|sea|vlei|end)\b)/i, /\(dead\)/i, /(?<!birth and )\bdeath\b(?! valley)/i, /\bdying\b/i,
      /\bskulls?\b/i, /\bskelet/i, /\bbones?\b/i, /\bmumm(?:y|ies|ified)\b/i, /\bossuar/i,
      /\bcrucifixion\b/i, /\blamentation\b/i, /\bpieta\b/i, /\bentombment\b/i, /\bdeposition\b/i, /\bmartyrdom\b/i,
      /\bslaughter/i, /\bbullfight/i, /\bcorrida\b/i,
      /\bmeat\b/i, /\bas food\b/i, /-based food\b/i, /\bfood preparation\b/i, /\bcarrying food\b/i, /\bfish ?markets?\b/i,
    ],
  },
  {
    reason: "gore",
    patterns: [
      /(?<!of )\bprey\b/i, /\bkills?\b/i, /\bhunting\b/i, /\bhunters?\b/i,
      /\beating (?:\w+ )?(?:amphibians?|frogs?|toads?|reptiles?|snakes?|lizards?|mammals?|birds?|rodents?|mice|rats?)\b/i,
      /(?<!on the )\bbloody?\b/i, /\bwound(?:s|ed)?\b/i, /\binjur(?:y|ies|ed)\b/i,
      /\bcrash(?:ed|es)?\b/i, /\baccidents?\b/i, /\bdisasters?\b/i,
      /\bspiders?\b(?! monkeys?)/i, /\barachnids?\b/i, /\bparasit(?:e|es|oids?|ism)\b/i,
      /\b(?:araneae|araneidae|araneus|argiope|thomisidae|thomisus|misumena|salticidae|lycosidae|theridiidae|tetragnatha|nephila|trichonephila|pholcus)\b/i,
    ],
  },
  {
    reason: "medical",
    patterns: [
      /\bsurg(?:ery|ical|eons?)\b/i, /\bmedical\b/i, /\bmedicine\b/i, /\bautops/i, /\bdissect/i,
      /\banatomical (?:specimens?|preparations?|models?)\b/i, /\bhuman anatomy\b/i, /\bradiographs?\b/i,
      /\bmaceration\b/i, /\bcaesarean\b/i,
    ],
  },
  {
    reason: "violence",
    patterns: [
      /\bwar (?:casualt|dead|victim)/i, /\bcasualt(?:y|ies)\b/i, /\bmassacres?\b/i, /\bbattles?\b(?! towers?)/i, /\bkrieg/i,
      /\bexecut(?:ion|ions|ed)\b/i, /\bgallows\b/i, /\bguillotin/i, /\blynch/i, /\bbehead/i, /\bdecapitat/i, /\bhanged\b/i, /\btortur/i,
      /\bweapons?\b/i, /\bfirearms?\b/i, /\bguns?\b/i, /\brifles?\b/i, /\bartillery\b/i, /\bmissiles?\b/i,
      /\bbomb(?:s|ing|ings|ardment)?\b/i, /\bexplosions?\b/i, /\bgunfire\b/i, /\bairstrikes?\b/i,
    ],
  },
  {
    reason: "non-photographic",
    except: ["peintures"],
    patterns: [
      /\bdiagrams?\b/i, /\bmaps?\b/i, /(?<!four )\bposters?\b/i, /\bcharts?\b/i, /\binfographics?\b/i,
      /\bcoats? of arms\b/i, /\bheraldry\b/i, /\bstamps?\b/i, /\bbanknotes?\b/i,
      /\bscans?\b/i, /\bscanned\b/i, /\bmanuscripts?\b/i, /\bdocuments?\b/i,
      /\billustrations?\b(?! used in)/i, /\bdrawings?\b(?! rooms?\b)/i, /\bengravings?\b/i, /\blithograph/i,
      /\bwoodcuts?\b/i, /\betchings?\b/i, /\baquatint/i, /\bcartoons?\b/i,
      /\bartist(?:'|’)?s? (?:impression|concept)/i, /\bcomputer[- ](?:generated|simulated)\b/i, /\bsimulations?\b/i,
      /\bvisuali[sz]ations?\b/i, /\bmicroscop/i, /\bmicrographs?\b/i,
      /\bgoogle art project\b/i, /\bpaintings (?:by|in|of|from)\b/i, /\b\d{4}s? paintings\b/i,
      /\b\d+(?:st|nd|rd|th)-century paintings\b/i, /\boil on (?:canvas|panel|wood)\b/i, /\b(?:landscape|portrait) paintings\b/i,
    ],
  },
  {
    reason: "museum specimen",
    only: ["animaux"],
    patterns: [
      /\bspecimens?\b/i, /\bMHNT\b/, /\bMNHN\b/, /\btaxiderm/i, /\bfossils?\b/i, /\bcollections? of\b/i,
      /\bexhibits?\b/i, /\bzoological museum\b/i, /\bmuseum of veterinary\b/i,
    ],
  },
  {
    reason: "people",
    only: ["animaux"],
    patterns: [/\bpeople\b/i, /\b(?:men|women|boys|girls|children|man|woman|boy|girl)\b/i, /\bshepherds?\b/i, /\bpolo\b/i, /\bfestivals?\b/i],
  },
  {
    reason: "sensitive subject (art)",
    only: ["peintures"],
    patterns: [
      /\bvenus\b(?! \(planet\))/i, /\baphrodite\b/i, /\bbathers?\b/i, /\bbathing\b/i, /\bodalisques?\b/i, /\bsusanna\b/i,
      /\bleda\b/i, /\bdanae\b/i, /\bbathsheba\b/i, /\bactaeon\b/i, /\badam and eve\b/i, /\bcreation of adam\b/i,
      /\bthree graces\b/i, /\bnymphs?\b/i, /\bsatyrs?\b/i, /\bbacchanal/i, /\bparis and helen\b/i,
      /\bgarden of earthly delights\b/i, /\blast judge?ment\b/i, /\bhell\b/i, /\bapocalypse\b/i,
      /\bs[ae]b[ae]stian\b/i, /\bjudith\b/i, /\bholofernes\b/i, /\bsalome\b/i,
      /\bflagellation\b/i, /\bcrowned with thorns\b/i, /\bdescent from the cross\b/i, /\bdescendimiento\b/i,
      /\bdeposizione\b/i, /\becce homo\b/i, /\bslavery\b/i, /\bslaves?\b/i, /\bmuhammad\b/i, /\bheeresgeschichtliches\b/i,
    ],
  },
  {
    reason: "not a painting",
    only: ["peintures"],
    unless: /\bin art\b|\bpaintings\b|\bpainted\b|\bfrescos?\b|\bpaintings? (?:of|by|in|with|from)\b|\bartworks?\b/i,
    patterns: [
      /\bphotographs?\b/i, /\bphotographed\b/i, /\bsculptures\b/i, /\bstatues\b/i, /\breliefs?\b/i, /\bcoins?\b/i,
      /\bmosaics?\b/i, /\btextiles?\b/i, /\btapestr/i, /\bceramics?\b/i, /\bardabil carpet\b/i, /\bstained[- ]glass\b/i,
      /\bmaps?\b/i, /\batlas\b/i, /\bdiplomas?\b/i, /\bdocuments\b/i, /\barchitectural (?:elevations?|drawings?)\b/i,
      /\betchings?\b/i, /\blithographs?\b/i, /\bengravings?\b/i, /\bposters?\b/i,
      /\binteriors?\b/i, /\bceilings?\b/i, /\bdomes?\b/i, /\bcupolas?\b/i, /\bvaults?\b/i, /\bstaircases?\b/i,
      /\baltars?\b/i, /\bchurches\b/i, /\bHDR\b/, /\bdoors?\b/i, /\bwalls\b/i,
      /\bpeople painting\b/i, /\bstreet (?:art|chalk|painting)/i, /\bmurals?\b/i, /\bgraffiti\b/i,
    ],
  },
];

/** Maintenance categories that say nothing about the picture. */
const IGNORED_CATEGORY = /^(?:Pages|Media|Files) with /;

type Params = Record<string, string>;

interface ApiPage {
  readonly pageid?: number;
  readonly title: string;
  readonly missing?: boolean;
  readonly imageinfo?: readonly { readonly width: number; readonly height: number; readonly mime: string }[];
  readonly categories?: readonly { readonly title: string }[];
}

interface ApiResponse {
  readonly continue?: Readonly<Record<string, string>>;
  readonly query?: {
    readonly categorymembers?: readonly { readonly pageid: number; readonly title: string; readonly type: string }[];
    readonly pages?: readonly ApiPage[];
    readonly normalized?: readonly { readonly from: string; readonly to: string }[];
  };
  readonly error?: { readonly code: string; readonly info: string };
}

interface FileInfo {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
  readonly categories: readonly string[];
}

interface Listing {
  readonly subcategories: readonly string[];
  readonly files: readonly number[];
}

let requests = 0;

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function retryDelay(response: Response | undefined, attempt: number): number {
  const header = response?.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(1, seconds) * 1000;
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(1000, date - Date.now());
  }
  return Math.min(60_000, 1000 * 2 ** attempt);
}

/** One API call at a time, with maxlag, honouring Retry-After on 429, 5xx and maxlag errors. */
async function api(params: Params): Promise<ApiResponse> {
  const body = new URLSearchParams({ action: "query", format: "json", formatversion: "2", maxlag: "5", ...params });
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    try {
      requests++;
      response = await fetch(API, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
      await sleep(retryDelay(undefined, attempt));
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel();
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Commons API: HTTP ${response.status} after ${attempt} attempts`);
      const delay = retryDelay(response, attempt);
      console.log(`  HTTP ${response.status}, retrying in ${Math.round(delay / 1000)} s`);
      await sleep(delay);
      continue;
    }
    if (!response.ok) throw new Error(`Commons API: HTTP ${response.status}`);
    const json: unknown = await response.json();
    const result = json as ApiResponse;
    if (result.error?.code === "maxlag") {
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Commons API: maxlag after ${attempt} attempts`);
      await sleep(retryDelay(response, attempt));
      continue;
    }
    if (result.error) throw new Error(`Commons API: ${result.error.code}: ${result.error.info}`);
    return result;
  }
}

/** Every page of a query, following `continue`. */
async function* paginate(params: Params): AsyncGenerator<ApiResponse> {
  let next: Params | undefined = {};
  while (next) {
    const response = await api({ ...params, ...next });
    yield response;
    next = response.continue ? { ...response.continue } : undefined;
  }
}

const listings = new Map<string, Listing>();

async function listCategory(title: string): Promise<Listing> {
  const cached = listings.get(title);
  if (cached) return cached;
  const subcategories: string[] = [];
  const files: number[] = [];
  for await (const response of paginate({ list: "categorymembers", cmtitle: title, cmtype: "subcat|file", cmprop: "ids|title|type", cmlimit: "max" })) {
    for (const member of response.query?.categorymembers ?? []) {
      if (member.type === "subcat") subcategories.push(member.title);
      else if (member.type === "file") files.push(member.pageid);
    }
  }
  const listing = { subcategories, files };
  listings.set(title, listing);
  return listing;
}

/** Files of a theme's source categories, walking each subtree breadth-first to its depth. */
async function collectTheme(theme: Theme): Promise<{ files: Set<number>; categories: number }> {
  const files = new Set<number>();
  const visited = new Set<string>();
  const queue: Source[] = [...theme.sources];
  for (let source = queue.shift(); source; source = queue.shift()) {
    if (visited.has(source.category)) continue;
    visited.add(source.category);
    const listing = await listCategory(source.category);
    for (const id of listing.files) files.add(id);
    if (source.depth === 0) continue;
    for (const sub of listing.subcategories) {
      if (SKIP_ALWAYS.test(sub) || theme.skip?.test(sub)) continue;
      queue.push({ category: sub, depth: source.depth - 1 });
    }
  }
  return { files, categories: visited.size };
}

async function fetchFeatured(): Promise<Set<number>> {
  const featured = new Set<number>();
  for await (const response of paginate({ list: "categorymembers", cmtitle: FEATURED_CATEGORY, cmtype: "file", cmprop: "ids", cmlimit: "max" })) {
    for (const member of response.query?.categorymembers ?? []) featured.add(member.pageid);
  }
  return featured;
}

/** Size, MIME type and non-hidden categories, 50 files per request. */
async function fetchFileInfo(ids: readonly number[]): Promise<Map<number, FileInfo>> {
  const infos = new Map<number, FileInfo>();
  for (let start = 0; start < ids.length; start += BATCH) {
    const batch = ids.slice(start, start + BATCH);
    const pages = new Map<number, { title: string; size?: { width: number; height: number; mime: string }; categories: string[] }>();
    const params = { prop: "imageinfo|categories", pageids: batch.join("|"), iiprop: "size|mime", clshow: "!hidden", cllimit: "max" };
    for await (const response of paginate(params)) {
      for (const page of response.query?.pages ?? []) {
        if (page.pageid === undefined || page.missing) continue;
        let entry = pages.get(page.pageid);
        if (!entry) {
          entry = { title: page.title, categories: [] };
          pages.set(page.pageid, entry);
        }
        const size = page.imageinfo?.[0];
        if (size) entry.size = { width: size.width, height: size.height, mime: size.mime };
        for (const c of page.categories ?? []) entry.categories.push(c.title);
      }
    }
    for (const [id, page] of pages) {
      if (page.size) infos.set(id, { title: page.title, ...page.size, categories: page.categories });
    }
    if ((start / BATCH) % 20 === 19) console.log(`  ${Math.min(start + BATCH, ids.length)} / ${ids.length} files`);
  }
  return infos;
}

/** Non-hidden parent categories of each category, 50 categories per request. */
async function fetchParents(titles: readonly string[]): Promise<Map<string, string[]>> {
  const parents = new Map<string, string[]>();
  for (let start = 0; start < titles.length; start += BATCH) {
    const batch = titles.slice(start, start + BATCH);
    for await (const response of paginate({ prop: "categories", titles: batch.join("|"), clshow: "!hidden", cllimit: "max" })) {
      const original = new Map((response.query?.normalized ?? []).map((n): [string, string] => [n.to, n.from]));
      for (const page of response.query?.pages ?? []) {
        const title = original.get(page.title) ?? page.title;
        const list = parents.get(title) ?? [];
        for (const c of page.categories ?? []) list.push(c.title);
        parents.set(title, list);
      }
    }
  }
  return parents;
}

/** First blacklist group that matches the file in this theme, if any. */
function blacklisted(theme: Theme, info: FileInfo, parents: ReadonlyMap<string, readonly string[]>): string | undefined {
  const categories = new Set(info.categories);
  if (theme.parentCategories) {
    for (const c of info.categories) for (const parent of parents.get(c) ?? []) categories.add(parent);
  }
  const texts = [info.title.replace(/^File:/, "").replace(/\.[^.]+$/, "")];
  for (const c of categories) {
    const name = c.replace(/^Category:/, "");
    if (!IGNORED_CATEGORY.test(name)) texts.push(name);
  }
  // Strip diacritics so plain ASCII patterns match "Pietà", "Danaë", "Exécution"…
  const plain = texts.map((text) => text.normalize("NFD").replace(/\p{M}/gu, ""));
  for (const group of BLACKLIST) {
    if (group.only && !group.only.includes(theme.id)) continue;
    if (group.except?.includes(theme.id)) continue;
    for (const text of plain) {
      if (group.unless?.test(text)) continue;
      if (group.patterns.some((pattern) => pattern.test(text))) return group.reason;
    }
  }
  return undefined;
}

function rejection(info: FileInfo): string | undefined {
  if (info.mime !== "image/jpeg") return "mime";
  const aspect = info.width / info.height;
  if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) return "aspect";
  if (Math.max(info.width, info.height) < MIN_LONG_SIDE || Math.min(info.width, info.height) < MIN_SHORT_SIDE) return "size";
  return undefined;
}

async function main(): Promise<void> {
  console.log("Featured pictures…");
  const featured = await fetchFeatured();
  console.log(`  ${featured.size} featured pictures`);

  const collected = new Map<ThemeId, { files: Set<number>; categories: number }>();
  for (const theme of THEMES) {
    console.log(`Walking categories of ${theme.id}…`);
    const result = await collectTheme(theme);
    collected.set(theme.id, result);
    console.log(`  ${result.categories} categories, ${result.files.size} files`);
  }

  const candidates = new Set<number>();
  for (const { files } of collected.values()) for (const id of files) if (featured.has(id)) candidates.add(id);
  const ids = [...candidates].sort((a, b) => a - b);
  console.log(`Image info for ${ids.length} files…`);
  const infos = await fetchFileInfo(ids);

  const artCategories = new Set<string>();
  for (const theme of THEMES) {
    if (!theme.parentCategories) continue;
    for (const id of collected.get(theme.id)?.files ?? []) for (const c of infos.get(id)?.categories ?? []) artCategories.add(c);
  }
  console.log(`Parent categories of ${artCategories.size} categories…`);
  const parents = await fetchParents([...artCategories].sort());

  const themes: { id: ThemeId; label: string; ids: number[] }[] = [];
  const report: string[] = [];
  for (const theme of THEMES) {
    const result = collected.get(theme.id);
    if (!result) throw new Error(`no files collected for ${theme.id}`);
    const rejected = new Map<string, number>();
    const kept: { id: number; pixels: number }[] = [];
    for (const id of [...result.files].sort((a, b) => a - b)) {
      const info = infos.get(id);
      let reason: string | undefined;
      if (!featured.has(id)) reason = "not featured";
      else if (!info) reason = "missing";
      else reason = rejection(info) ?? blacklisted(theme, info, parents);
      if (reason) rejected.set(reason, (rejected.get(reason) ?? 0) + 1);
      else if (info) kept.push({ id, pixels: info.width * info.height });
    }
    // Over the cap, keep the largest images.
    const chosen = kept
      .sort((a, b) => b.pixels - a.pixels || a.id - b.id)
      .slice(0, MAX_PER_THEME)
      .map((file) => file.id)
      .sort((a, b) => a - b);
    if (kept.length > chosen.length) rejected.set("cap", kept.length - chosen.length);
    themes.push({ id: theme.id, label: theme.label, ids: chosen });
    const reasons = [...rejected].map(([reason, count]) => `${reason} ${count}`).join(", ");
    report.push(`${theme.id.padEnd(12)} ${String(chosen.length).padStart(3)} ids  (${result.categories} categories, ${result.files.size} files; rejected: ${reasons || "none"})`);
    if (chosen.length < MIN_PER_THEME) report.push(`  warning: ${theme.id} has fewer than ${MIN_PER_THEME} ids`);
  }

  const generated = new Date().toISOString().slice(0, 10);
  const head = JSON.stringify({ generated, source: "Wikimedia Commons featured pictures" }).slice(0, -1);
  const json = `${head},"themes":[\n${themes.map((t) => JSON.stringify(t)).join(",\n")}\n]}\n`;
  writeFileSync(OUTPUT, json);

  console.log("");
  for (const line of report) console.log(line);
  const bytes = Buffer.byteLength(json);
  console.log(`Wrote ${OUTPUT} (${(bytes / 1024).toFixed(1)} KB, ${requests} API requests)`);
  if (bytes > MAX_OUTPUT_BYTES) console.log(`warning: catalog is over ${MAX_OUTPUT_BYTES / 1024} KB`);
}

await main();
