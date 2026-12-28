import Home from '../page';

// Emit entry pages for the two launch URLs. Cloudflare Pages serves the
// same app shell at private bookmarks via its single-page fallback.
export async function generateStaticParams() {
  return [{ route: ['base', 'now'] }, { route: ['notebook'] }];
}

export default function Bookmark() {
  return <Home />;
}
