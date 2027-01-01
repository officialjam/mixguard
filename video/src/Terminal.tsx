import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import { C, F } from './theme';

export type Tone = 'plain' | 'muted' | 'step' | 'danger' | 'accent' | 'prompt';

export interface TermLine {
  /** Frame (relative to the terminal's Sequence) when the line appears. */
  at: number;
  text: string;
  tone?: Tone;
  /** Type the line character by character over this many frames. */
  typeFrames?: number;
  /** Frame at which a strike-through is drawn across the line. */
  strikeAt?: number;
}

const COLOR: Record<Tone, string> = {
  plain: C.termText,
  muted: C.termMuted,
  step: C.termText,
  danger: C.danger,
  accent: C.accent,
  prompt: C.termText,
};

const FONT_SIZE = 28; // 18.7 px at 720p: readable in a phone feed
const LINE_HEIGHT = 1.45;

const Line: React.FC<{ line: TermLine }> = ({ line }) => {
  const frame = useCurrentFrame();
  if (frame < line.at) return null;
  const local = frame - line.at;
  const opacity = interpolate(local, [0, 6], [0, 1], { extrapolateRight: 'clamp' });
  const rise = interpolate(local, [0, 8], [8, 0], { extrapolateRight: 'clamp' });

  let text = line.text;
  let caret = false;
  if (line.typeFrames) {
    const chars = Math.floor(interpolate(local, [0, line.typeFrames], [0, line.text.length], { extrapolateRight: 'clamp' }));
    text = line.text.slice(0, chars);
    caret = chars < line.text.length;
  }

  const tone = line.tone ?? 'plain';
  const isDanger = tone === 'danger';
  const strike = line.strikeAt !== undefined ? interpolate(frame, [line.strikeAt, line.strikeAt + 12], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 0;
  const dangerFade = line.strikeAt !== undefined ? interpolate(frame, [line.strikeAt + 12, line.strikeAt + 24], [1, 0.45], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1;

  return (
    <div
      style={{
        position: 'relative',
        opacity: opacity * dangerFade,
        transform: `translateY(${rise}px)`,
        color: COLOR[tone],
        fontWeight: tone === 'step' || isDanger || tone === 'accent' ? 700 : 400,
        background: isDanger && strike === 0 ? C.dangerWash : 'transparent',
        margin: isDanger ? '2px -12px' : 0,
        padding: isDanger ? '2px 12px' : 0,
        borderRadius: 6,
        whiteSpace: 'pre-wrap',
        marginTop: tone === 'step' ? 14 : undefined,
      }}
    >
      {tone === 'prompt' ? <span style={{ color: C.termMuted }}>$ </span> : null}
      <span style={{ position: 'relative' }}>
        {text}
        {strike > 0 ? (
          <span
            style={{
              position: 'absolute',
              left: 0,
              top: '52%',
              height: 3,
              width: `${strike * 100}%`,
              background: C.termText,
            }}
          />
        ) : null}
      </span>
      {caret ? <span style={{ color: C.termMuted }}>▌</span> : null}
    </div>
  );
};

export const Terminal: React.FC<{ lines: TermLine[]; title: string; style?: React.CSSProperties }> = ({ lines, title, style }) => (
  <div
    style={{
      background: C.term,
      borderRadius: 14,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      ...style,
    }}
  >
    <div
      style={{
        height: 52,
        background: C.termBar,
        display: 'flex',
        alignItems: 'center',
        padding: '0 22px',
        gap: 10,
        flexShrink: 0,
      }}
    >
      {[0, 1, 2].map((i) => (
        <div key={i} style={{ width: 14, height: 14, borderRadius: 7, background: '#2A3548' }} />
      ))}
      <div style={{ marginLeft: 18, fontFamily: F.mono, fontSize: 24, color: C.termMuted }}>{title}</div>
    </div>
    <div
      style={{
        padding: '26px 40px',
        fontFamily: F.mono,
        fontSize: FONT_SIZE,
        lineHeight: LINE_HEIGHT,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {lines.map((l, i) => (
        <Line key={i} line={l} />
      ))}
    </div>
  </div>
);
