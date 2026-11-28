---
name: boolean-arcs
description: curveBoolean with many overlapping arcs (unions of stroke hulls) — what broke and how it was fixed (2026-11-27); exact arcs via circleArcSegment
metadata:
  type: project
---
curveBoolean was made to union hundreds of disc hulls (two tangent lines + two arcs each), the outline of the stroke model's glyphs. What broke, fixed in boolean.ts:
- arcs of one circle sharing a short stretch: findOverlap's 32 samples missed it, subdivision then returned ~200 touches. `arcArc` intersects their angle ranges exactly (can be two stretches).
- a line tangent to an arc at its end: lineArc's quadratic decides by rounding. `endsOn` adds any endpoint lying on the other segment, for every kind.
- `pieces` merged cuts by a fixed 1e-9 parameter, leaving slivers between near-tangent cuts; now by `tol` (slack).
- a sub-tol arc emitted as control points reads back as garbage (chord parallel to tangents): `emit` writes it as a line.
- a stretch both operands' boundaries share survived twice: `join` drops an edge with the same from/to vertex and midpoint.
- speed: `segmentsWinding` on built segments (no arc rebuilt per query, bounds skip), `ArcShape.winding` solves the crossing angle (was 40-step bisection), `circleCircle` closed form, `splitParams` visits each pair once in x order with cached bounds. 124 hulls: 7 s+ -> 0.2 s.
- arcs given as control points (segmentsFrom -> make2off) recover their circle only to ~1e-8 relative near 180°, so two caps of one circle were not recognised as one. Loosening the same-ellipse test to 1e-6 broke other unions (vertices 1e-4 apart). Fix: build arcs exactly with `circleArcSegment(centre, r, theta0, sweep)` and pass `Segment[]` (curveBoolean takes `Operand`).
- ArcParams' `clockwise` flag is SVG's (y down): true = anticlockwise in font (y up) space.
- curveExtentQuick includes arc control points (2r out along the tangents), so it is not the arc's box.
Test: test/booleanhulls.ts (6 random curling stroke sets vs an exact in-hull grid test, same-circle overlap, circle-circle).
