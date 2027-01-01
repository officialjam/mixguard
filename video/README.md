# MixGuard launch clip

A 26-second launch video for X (1920×1080, 30 fps), built with the
[product-launch-video](https://github.com/EveryInc/product-launch-video) Remotion workflow.

Every terminal and report line is copied from the real `npm run demo` run and
`reports/ROUTING_REPORT.md` (Dec 30, 2026). The direct IP is the documentation address
203.0.113.7, as in the report.

```bash
cd video
npm install
npm run studio                                  # preview
npx remotion render LaunchVideo out/video.mp4 --codec=h264 --crf=18
```

Fonts: Newsreader (headlines) and JetBrains Mono (terminal), both OFL, from Fontsource.
