---
name: glyph-strokes
description: strokes.ts glyphStrokes — medial-axis strokes of a glyph (port of the bitmaps extension's assistant/glyphs/strokes.py) for the stroke model; how it differs from the Python and why
metadata:
  type: project
---
`glyphStrokes(curve, upm, options)` (src/strokes.ts, 2026-11-27): the centre lines + half widths of what a glyph's contours fill (non-zero), for the stroke model in the bitmaps extension. Port of strokes.py (H 0.004 em spacing, PRUNE 1.6, STRAIGHT 40°, cut at 120° turns, REACH 0.03, SPUR 4).
- Voronoi = circumcentres of maths' `delaunay`; coincident centres of neighbouring triangles merged (as qhull has one vertex).
- Not via curveBoolean(glyph, [], UNION): handwriting fonts (Gaegu) have outline folds — a 2-unit spike, a curve running 0.003 above a line it doubled back along — that broke the boolean. Instead the raw contours are flattened and sampled, and a sample is kept only if the winding is zero on one side and not the other (drops overlaps and zero-width spikes); inside test = non-zero winding of the same rings.
- vs Python on 4 held-out fonts (assistant/glyphs/strokecase.py + strokecheck.ts in the extension): drawn IoU mean 0.99, min 0.87; ~90% same stroke count. The differences are prune ORDER: two short branches from one junction (a flat terminal's two corners, a square end's) — whichever is pruned first, the other survives; Python's order is qhull's, so both outcomes are in the training data. Not a port bug.
- Expect: a square end's stroke runs into one corner; an L is one stroke (only turn-backs > 120° are cut); a hair-thin notch has a little axis loop.
Test: test/strokes.ts (shapes + every letter of a font inside its glyph). 10-27 ms a letter.
