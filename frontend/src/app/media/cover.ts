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

/** The source's name as people know it: the provider id is a hostname, not a name. */
export function providerName(provider: string): string {
  switch (provider) {
    case 'archive.org':
      return 'Internet Archive';
    case 'publicdomaintorrents':
      return 'Public Domain Torrents';
    default:
      return provider;
  }
}

/**
 * Silent-era prints were dyed by scene: blue for night, amber for lamplight, rose for
 * fire, green for the outdoors. A film's title card takes one of those tints, picked
 * from its title so the same film always gets the same one.
 */
export const TINTS = ['night', 'amber', 'rose', 'green'] as const;
export type Tint = (typeof TINTS)[number];

export function tintOf(title: string): Tint {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  return TINTS[Math.abs(hash) % TINTS.length];
}
