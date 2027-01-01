import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';

const FACES: Array<[family: string, file: string, weight: string]> = [
  ['Newsreader', 'fonts/newsreader-latin-500-normal.woff2', '500'],
  ['Newsreader', 'fonts/newsreader-latin-600-normal.woff2', '600'],
  ['JetBrains Mono', 'fonts/jetbrains-mono-latin-400-normal.woff2', '400'],
  ['JetBrains Mono', 'fonts/jetbrains-mono-latin-700-normal.woff2', '700'],
];

// Font loading pattern from the product-launch-video skill: block the render until
// every face is in, so nothing clips or reflows between frames.
export function useFonts(): void {
  const [handle] = useState(() => delayRender('fonts'));
  useEffect(() => {
    Promise.all(
      FACES.map(([family, file, weight]) =>
        new FontFace(family, `url(${staticFile(file)})`, { weight }).load().then((f) => document.fonts.add(f)),
      ),
    )
      .then(() => continueRender(handle))
      .catch((err) => {
        console.error(err);
        continueRender(handle);
      });
  }, [handle]);
}
