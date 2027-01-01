// MixGuard launch clip theme.
// Quality line: a muted phone viewer gets, in 25 seconds, that MixGuard catches a
// phishing approval and the RPC never sees their IP.
//
// Look: a security advisory, not neon crypto. Cool paper, deep-ink terminal.
// Every text pair below is WCAG AA (measured): ink/paper 16.6, muted/paper 6.7,
// termText/term 13.8, termMuted/term 6.3, danger/term 6.8, accent/term 10.6,
// accentInk/paper 4.8.

export const C = {
  paper: '#EEF2F6',
  ink: '#0B1220',
  muted: '#4A5568',
  line: '#C9D2DC',
  term: '#0B1220',
  termBar: '#141E30',
  termText: '#D6DEE8',
  termMuted: '#8A97A8',
  danger: '#FF6B6B', // on the terminal only, for CRITICAL
  dangerWash: 'rgba(255, 107, 107, 0.12)',
  accent: '#3DDC97', // the one idea: it went through the mixnet / it's gone
  accentInk: '#0B7A50', // accent for text on paper
} as const;

// Newsreader: an editorial serif, the tone of an exposé about a leak.
// JetBrains Mono: made for reading code output; the product is a CLI.
export const F = {
  serif: 'Newsreader, serif',
  mono: '"JetBrains Mono", monospace',
} as const;

export const FPS = 30;
export const DURATION = 780; // 26 s
