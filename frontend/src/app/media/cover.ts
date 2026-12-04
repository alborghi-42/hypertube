/**
 * Cover images that are not the film: publicdomaintorrents.info shows a
 * hard-drive advert ("grabs/hdsale.png") as the first image of every film
 * page, and the scraper picks it up as the thumbnail.
 */
const NOT_A_COVER = /^https?:\/\/(?:www\.)?publicdomaintorrents\.info\/grabs\/hdsale\.png$/i;

/** The URL when it shows the film, '' when it is missing or a known advert. */
export function usableCover(url: string | null | undefined): string {
  const trimmed = (url ?? '').trim();
  return trimmed && !NOT_A_COVER.test(trimmed) ? trimmed : '';
}
