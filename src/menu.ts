/** The home screen: galleries of images to play, by theme, by search, or imported. */

import catalog from "./catalog.json" with { type: "json" };
import { imagesByIds, pictureOfTheDay, searchImages, type PuzzleImage } from "./commons.ts";
import { byId } from "./dom.ts";
import { importedImage, importedImages, importImage, loadGame, removeImported, saveGame } from "./store.ts";

/** Images shown at once. */
const BATCH = 24;
const HOME = "home";
const MINE = "mine";
const SEARCH = "search";

const everyId = [...new Set(catalog.themes.flatMap((theme) => theme.ids))];

/** `count` entries of `ids` drawn at random, without repeats. */
function sample(ids: readonly number[], count: number): number[] {
  const pool = ids.slice();
  const picked: number[] = [];
  while (picked.length < count && pool.length > 0) {
    const index = Math.floor(Math.random() * pool.length);
    picked.push(pool[index]);
    pool[index] = pool[pool.length - 1];
    pool.pop();
  }
  return picked;
}

/**
 * Sets up the home screen. `pick` is called with the image the player chooses. Returns the
 * function that updates the "game in progress" panel, to call each time the screen is shown.
 */
export function initMenu(pick: (image: PuzzleImage) => void): () => void {
  const tabs = byId("themes");
  const gallery = byId("gallery");
  const status = byId("gallery-status");
  const more = byId<HTMLButtonElement>("more");
  const searchBox = byId<HTMLInputElement>("search-text");
  let tab = "";
  let searched = "";
  let loading: AbortController | null = null;

  function say(message: string, retry = false): void {
    status.replaceChildren(message);
    if (!retry) return;
    const again = document.createElement("button");
    again.type = "button";
    again.className = "btn quiet";
    again.textContent = "Réessayer";
    again.addEventListener("click", () => void open(tab));
    status.append(" ", again);
  }

  function card(image: PuzzleImage, badge: string): HTMLElement {
    const item = document.createElement("div");
    item.className = "card";
    const choose = document.createElement("button");
    choose.type = "button";
    choose.className = "card-open";
    const picture = document.createElement("img");
    picture.alt = "";
    picture.loading = "lazy";
    picture.decoding = "async";
    picture.src = image.thumb;
    // A file deleted from Commons since the catalogue was built leaves no empty frame.
    picture.addEventListener("error", () => item.remove());
    const title = document.createElement("span");
    title.className = "card-title";
    title.textContent = image.title;
    choose.append(picture, title);
    choose.addEventListener("click", () => pick(image));
    item.append(choose);
    if (badge !== "") {
      const label = document.createElement("span");
      label.className = "badge";
      label.textContent = badge;
      item.append(label);
    }
    if (image.page === "") {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "card-remove";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Retirer ${image.title}`);
      remove.addEventListener("click", () => void removeImported(image.id).then(() => open(MINE)));
      item.append(remove);
    }
    return item;
  }

  async function open(next: string): Promise<void> {
    tab = next;
    loading?.abort();
    loading = new AbortController();
    const { signal } = loading;
    for (const button of tabs.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.value === tab));
    more.hidden = tab === MINE || tab === SEARCH;
    gallery.replaceChildren();
    say("Chargement des images…");
    try {
      let images: PuzzleImage[];
      let ofTheDay = "";
      if (tab === MINE) {
        images = await importedImages();
      } else if (tab === SEARCH) {
        images = await searchImages(searched, signal);
      } else if (tab === HOME) {
        // The picture of the day is a bonus: the gallery does without it when it cannot be read.
        const [day, picks] = await Promise.all([
          pictureOfTheDay(new Date(), signal).catch(() => null),
          imagesByIds(sample(everyId, BATCH), signal),
        ]);
        ofTheDay = day?.id ?? "";
        images = day ? [day, ...picks.filter((image) => image.id !== day.id)].slice(0, BATCH) : picks;
      } else {
        images = await imagesByIds(sample(catalog.themes.find((theme) => theme.id === tab)?.ids ?? [], BATCH), signal);
      }
      if (signal.aborted) return;
      gallery.replaceChildren(...images.map((image) => card(image, image.id === ofTheDay ? "Image du jour" : "")));
      if (images.length > 0) say("");
      else if (tab === MINE) say("Aucune image importée. « Importer une image » ajoute une photo de cet appareil ; elle n'est envoyée nulle part.");
      else if (tab === SEARCH) say(`Aucune image remarquable ne correspond à « ${searched} ». Essayez un autre mot, en anglais par exemple.`);
      else say("Aucune image à afficher.", true);
    } catch {
      if (!signal.aborted) say("Wikimedia Commons ne répond pas. Vérifiez la connexion.", true);
    }
  }

  const chip = (value: string, label: string): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.value = value;
    button.textContent = label;
    button.addEventListener("click", () => void open(value));
    return button;
  };
  tabs.replaceChildren(
    chip(HOME, "À la une"),
    ...catalog.themes.map((theme) => chip(theme.id, theme.label)),
    chip(MINE, "Mes images"),
  );

  more.addEventListener("click", () => void open(tab));
  byId<HTMLFormElement>("search").addEventListener("submit", (event) => {
    event.preventDefault();
    searched = searchBox.value.trim();
    void open(searched === "" ? HOME : SEARCH);
  });
  byId<HTMLInputElement>("import").addEventListener("change", async (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const { image, kept } = await importImage(file);
      if (kept) await open(MINE);
      else pick(image);
    } catch {
      say("Ce fichier n'est pas une image que le navigateur sait lire.");
    }
  });

  const resume = byId("resume");
  byId("resume-play").addEventListener("click", () => {
    location.hash = "#jeu";
  });

  async function showResume(): Promise<void> {
    const game = loadGame();
    resume.hidden = true;
    if (!game) return;
    // The address of an imported picture does not outlive the page: ask the device for it again.
    const image = game.image.page === "" ? await importedImage(game.image.id) : game.image;
    if (!image) return saveGame(null);
    byId<HTMLImageElement>("resume-image").src = image.thumb;
    byId("resume-text").textContent = `${image.title} · ${game.cols} × ${game.rows} · ${game.moves} coup${game.moves > 1 ? "s" : ""}`;
    resume.hidden = false;
  }

  void open(HOME);
  return () => void showResume();
}
