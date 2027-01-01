import React from 'react';
import { AbsoluteFill, Easing, interpolate, Sequence, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Terminal, type TermLine } from './Terminal';
import { C, F } from './theme';
import { useFonts } from './useFonts';

// Every terminal and report line below is copied from the real `npm run demo`
// run and reports/ROUTING_REPORT.md (Dec 30, 2026), abridged only where marked …

// ---------- timeline (frames at 30 fps) ----------
const ACT = {
  hook: { from: 0, to: 88 },
  main: { from: 72, to: 516 },
  proof: { from: 500, to: 666 },
  end: { from: 650, to: 780 },
};
const XFADE = 16;

// Transitions are handled here at the root, never inside a scene, so nothing double-fades.
// A dip, not a dissolve: the outgoing act fades out in the first half of the overlap and the
// incoming act fades in during the second half, so two layers of text never sit on each other.
const Act: React.FC<{ from: number; to: number; children: React.ReactNode }> = ({ from, to, children }) => {
  const frame = useCurrentFrame();
  const fadeIn = from === 0 ? 1 : interpolate(frame, [from + XFADE / 2, from + XFADE], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const fadeOut = to >= 780 ? 1 : interpolate(frame, [to - XFADE, to - XFADE / 2], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <Sequence from={from} durationInFrames={to - from}>
      <AbsoluteFill style={{ opacity: Math.min(fadeIn, fadeOut) }}>{children}</AbsoluteFill>
    </Sequence>
  );
};

const appear = (frame: number, at: number, dur = 10) => ({
  opacity: interpolate(frame, [at, at + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
  transform: `translateY(${interpolate(frame, [at, at + dur], [14, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) })}px)`,
});

// ---------- 1. hook ----------
const Hook: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.paper, padding: '0 160px', justifyContent: 'center' }}>
      <div style={{ ...appear(frame, 0, 12), fontFamily: F.serif, fontWeight: 600, fontSize: 104, lineHeight: 1.08, color: C.ink, maxWidth: 1400 }}>
        Checking a wallet hands the RPC your IP.
      </div>
      <div style={{ ...appear(frame, 22), marginTop: 64, display: 'flex', gap: 48, fontFamily: F.mono, fontSize: 40, color: C.ink }}>
        <span style={{ color: C.muted }}>Direct</span>
        <span>203.0.113.7</span>
      </div>
    </AbsoluteFill>
  );
};

// ---------- 2–4. reveal, catch, revoke (one continuous terminal) ----------
const LINES: TermLine[] = [
  { at: 6, text: 'npm run demo', tone: 'prompt', typeFrames: 16 },
  { at: 34, text: 'Tunnel ready in 7624 ms. Leak guard armed (7 tunnel hosts allowed).', tone: 'muted' },
  { at: 66, text: 'STEP 1/4  Create two approvals, both broadcast through the mixnet', tone: 'step' },
  { at: 84, text: '     success, block 151576165', tone: 'muted' },
  { at: 100, text: '     success, block 151576184', tone: 'muted' },
  { at: 132, text: 'STEP 2/4  Checkup with approval discovery', tone: 'step' },
  { at: 150, text: 'Wallet 0xfebf78d6…67fcbB7A7 (BSC testnet)' },
  { at: 168, text: '[CRITICAL] WBNB → Unknown spender 0x01a2…d7f8: UNLIMITED', tone: 'danger', strikeAt: 352 },
  { at: 182, text: '    spender is a plain wallet, not a contract', tone: 'muted' },
  { at: 198, text: '[MEDIUM] WBNB → PancakeSwap v2 Router (testnet): UNLIMITED' },
  { at: 318, text: 'STEP 3/4  Revoke every CRITICAL approval', tone: 'step' },
  { at: 340, text: '  revoked WBNB → 0x01a2…d7f8: success, block 151576249' },
  { at: 376, text: 'STEP 4/4  Checkup again', tone: 'step' },
  { at: 390, text: '  approvals   : 1 live, out of 8 token/spender pairs checked' },
  { at: 408, text: 'The phishing approval is gone.', tone: 'accent' },
];

const BEATS: Array<{ from: number; to: number; text: string; sub?: string }> = [
  { from: 0, to: 132, text: 'MixGuard sends every request through the Nym mixnet.' },
  { from: 132, to: 318, text: 'It finds the phishing approval…', sub: 'unlimited, to a plain wallet' },
  { from: 318, to: 444, text: '…and revokes it.', sub: 'signed on your machine, sent through the mixnet' },
];

const Main: React.FC = () => {
  const frame = useCurrentFrame();
  const slide = spring({ frame, fps: 30, config: { damping: 200 }, durationInFrames: 20 });
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      <div style={{ position: 'absolute', left: 96, top: 0, bottom: 0, width: 470, display: 'flex', alignItems: 'center' }}>
        {BEATS.map((b) => {
          const o = interpolate(frame, [b.from, b.from + 10, b.to - 10, b.to], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
          if (o === 0) return null;
          return (
            <div key={b.text} style={{ position: 'absolute', opacity: o }}>
              <div style={{ fontFamily: F.serif, fontWeight: 600, fontSize: 62, lineHeight: 1.1, color: C.ink }}>{b.text}</div>
              {b.sub ? <div style={{ marginTop: 28, fontFamily: F.mono, fontSize: 28, lineHeight: 1.4, color: C.muted }}>{b.sub}</div> : null}
            </div>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: 610, top: 110, transform: `translateX(${(1 - slide) * 80}px)`, opacity: slide }}>
        <Terminal title="~/Developer/bnb-privacy-hack" lines={LINES} style={{ width: 1250, height: 860 }} />
      </div>
    </AbsoluteFill>
  );
};

// ---------- 5. proof ----------
const Proof: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const redact = interpolate(frame, [36, 50], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
  const crash = spring({ frame: frame - 58, fps, config: { damping: 11, stiffness: 160 } });
  const flash = interpolate(frame, [58, 64, 80], [0, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const row = { display: 'grid', gridTemplateColumns: '220px 1fr', alignItems: 'center', fontFamily: F.mono, fontSize: 56, height: 96 } as const;
  return (
    <AbsoluteFill style={{ background: C.paper, padding: '0 160px', justifyContent: 'center' }}>
      <div style={{ ...appear(frame, 0, 12), fontFamily: F.serif, fontWeight: 600, fontSize: 88, lineHeight: 1.1, color: C.ink }}>
        The RPC only ever saw a Nym exit.
      </div>
      <div style={{ marginTop: 64, borderTop: `2px solid ${C.line}`, paddingTop: 24 }}>
        <div style={{ ...row, ...appear(frame, 14) }}>
          <span style={{ color: C.muted, fontSize: 40 }}>Direct</span>
          <span style={{ position: 'relative', color: C.ink, justifySelf: 'start' }}>
            203.0.113.7
            <span style={{ position: 'absolute', left: -8, top: 10, bottom: 10, width: `calc(${redact * 100}% + 16px)`, background: C.ink }} />
          </span>
        </div>
        <div
          style={{
            ...row,
            opacity: frame >= 58 ? 1 : 0,
            transform: `scale(${0.85 + 0.15 * crash})`,
            transformOrigin: 'left center',
            background: `rgba(61, 220, 151, ${0.25 * flash})`,
            borderRadius: 8,
          }}
        >
          <span style={{ color: C.muted, fontSize: 40 }}>Mixnet</span>
          <span style={{ color: C.ink, fontWeight: 700 }}>185.100.84.192</span>
        </div>
      </div>
      <div style={{ ...appear(frame, 86), marginTop: 48, fontFamily: F.mono, fontSize: 34, color: C.accentInk, fontWeight: 700 }}>
        Result: PASS, the IPs differ.
      </div>
      <div style={{ ...appear(frame, 102), marginTop: 18, fontFamily: F.mono, fontSize: 30, color: C.muted }}>
        Network: 28 requests, all through the Nym mixnet
      </div>
    </AbsoluteFill>
  );
};

// ---------- 6. endcard ----------
const End: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.ink, padding: '0 160px', justifyContent: 'center' }}>
      <div style={{ ...appear(frame, 6, 12), fontFamily: F.serif, fontWeight: 600, fontSize: 150, lineHeight: 1.05, color: '#F5F7FA' }}>MixGuard</div>
      <div style={{ ...appear(frame, 18), marginTop: 36, fontFamily: F.serif, fontWeight: 500, fontSize: 56, lineHeight: 1.2, color: C.termText, maxWidth: 1300 }}>
        A wallet security checkup for BNB Chain, routed through the Nym mixnet.
      </div>
      <div style={{ ...appear(frame, 34), marginTop: 72, fontFamily: F.mono, fontSize: 32, color: '#F5F7FA' }}>Code and Routing Report: link in post</div>
      <div style={{ ...appear(frame, 40), marginTop: 18, fontFamily: F.mono, fontSize: 28, color: C.termMuted }}>BNB Privacy Hackathon, Nym track</div>
    </AbsoluteFill>
  );
};

export const LaunchVideo: React.FC = () => {
  useFonts();
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      <Act {...ACT.hook}>
        <Hook />
      </Act>
      <Act {...ACT.main}>
        <Main />
      </Act>
      <Act {...ACT.proof}>
        <Proof />
      </Act>
      <Act {...ACT.end}>
        <End />
      </Act>
    </AbsoluteFill>
  );
};
