// Keep photo references in a data attribute so the browser never fetches an image URL.
export function extractImageUrls(html: string): string[] {
  return [...new Set(Array.from(html.matchAll(/<img[^>]+data-noter-photo=["'](noter-photo:[a-f0-9-]{36})["']/gi), item => item[1]))];
}
