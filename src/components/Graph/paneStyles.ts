import type { CSSProperties } from 'react';
import { C } from './constants';

export const pillStyle: CSSProperties = {
  height: 26, padding: '0 10px', border: 0, borderRadius: 13, background: C.surface, color: C.textSecondary,
  fontSize: 11, fontWeight: 600, cursor: 'pointer',
};

export const noteStyle: CSSProperties = { fontSize: 11, color: C.textSecondary, marginTop: 2, overflowWrap: 'anywhere', lineHeight: 1.4 };

/** A formula is cut after two lines; hovering the row shows all of it. */
export const formulaStyle: CSSProperties = {
  fontFamily: 'var(--tg-font-mono)', overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2,
};

export const paneStyle: CSSProperties = { fontSize: 13, padding: '18px 16px 16px', display: 'flex', flexDirection: 'column', gap: 16 };
