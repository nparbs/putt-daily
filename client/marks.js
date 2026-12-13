// Hole results readable without colour: every class has its own shape as well as a colour.
// Pure module (no DOM), so the tests import it directly.
export const CLASSES = ['ace', 'under', 'par', 'bogey', 'worse'];

export function holeClass(strokes, par) {
  if (strokes === 1) return 'ace';
  const x = strokes - par;
  return x < 0 ? 'under' : x === 0 ? 'par' : x === 1 ? 'bogey' : 'worse';
}

// Share-text glyphs: star, blue diamond, green circle, yellow square, red triangle.
export const SHARE_GLYPH = { ace: '⭐', under: '\u{1F537}', par: '\u{1F7E2}', bogey: '\u{1F7E8}', worse: '\u{1F53A}' };
export const SHARE_KEY = 'Key: ⭐ ace \u{1F537} under \u{1F7E2} par \u{1F7E8} bogey \u{1F53A} worse';

export function shareSquares(strokes, pars) {
  return strokes.map((s, i) => SHARE_GLYPH[holeClass(s, pars[i])]).join('');
}

export const MARK_COLOR = { ace: '#f2c75c', under: '#86d0ff', par: '#a7f070', bogey: '#ffd84a', worse: '#ff6a4d' };

// Draws the class shape centred at (cx, cy), about 2r wide.
export function drawMark(ctx, cls, cx, cy, r = 3.2) {
  ctx.save();
  ctx.fillStyle = MARK_COLOR[cls]; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 0.6;
  ctx.beginPath();
  if (cls === 'ace') {                                   // five-point star
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r * 1.15;
      ctx[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
  } else if (cls === 'under') {                          // diamond
    ctx.moveTo(cx, cy - r * 1.1); ctx.lineTo(cx + r * 1.1, cy); ctx.lineTo(cx, cy + r * 1.1); ctx.lineTo(cx - r * 1.1, cy); ctx.closePath();
  } else if (cls === 'par') {                            // circle
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  } else if (cls === 'bogey') {                          // square
    ctx.rect(cx - r * 0.9, cy - r * 0.9, r * 1.8, r * 1.8);
  } else {                                               // triangle
    ctx.moveTo(cx, cy - r * 1.05); ctx.lineTo(cx + r * 1.1, cy + r * 0.85); ctx.lineTo(cx - r * 1.1, cy + r * 0.85); ctx.closePath();
  }
  ctx.fill(); ctx.stroke();
  ctx.restore();
}
