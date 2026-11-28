---
name: cff-writing
description: CFF glyphs are written (charstring encoder, table writer, hint masks, width splice); reader bugs fixed 2026-11-21; how it was verified and what is missing
metadata:
  type: project
---

Added 2026-11-21 at the user's request (direct editing of fonts with cubic curves, plus stem hints shown/edited as guides in the extension).

- `charstring(curve, width, hints)` in cff.ts: rmoveto/h/vmoveto, grouped rlineto/rrcurveto (<=48 operands), closing line left implicit,
  one-point contours dropped, coordinates rounded to whole units (as glyf), quadratics raised. Stems sorted by low edge, <=23 per
  operator (each operator's stems start from 0 — FreeType does the same). Hint masks only when stems of one direction overlap:
  greedy runs over parts, a part needs the stems an edge of meets its end point; each mask is then filled with every non-clashing stem.
- `CFF.toBytes(bbox?)` rebuilds the whole table: Dictionary keeps raw `operands` (in order) for writing; offset operands written as
  5-byte longints so sizes are known first; charset/Encoding/FDSelect copied raw (lengths from their formats); names/strings latin1.
- `CFF.withWidth`: width = bottom of stack at the first clearing op; spliced at top level when the first op clears or is a subr call with
  operands under its index; else the first-called subroutine is inlined (repeatedly); only a width pushed some other way flattens
  the glyph (VM `flat` recording). Flattening all subr-width glyphs grew SourceSansPro 28%; inlining 4.5%.
- Font: `setGlyph` CFF branch (box read back by decoding the new charstring; lsb = xMin), `setAdvance` updates the charstring width,
  `hintZones`/`setHintZones`, `layout()` restructured so head/hhea/hmtx run for CFF too (also hhea.advanceMax recomputed when hmtx changed).
- Reader bugs fixed then: charstring shortint was unsigned; width = st[0] + nominalWidthX always (was only when negative, and nominal was
  `undefined[0]`); flex (pt(s,5) instead of 10), flex1/hflex/hflex1 end points; stems replaced instead of appended; cntrmask ignored
  implicit vstems; endchar in a subroutine did not stop the caller; st0 stale after callsubr; not/and/or not boolean; PropDelta now absolute;
  FontBBox was every glyph's box (now tight bounds via `outlineExtent`); private dicts now get `private_defaults`.

Verified: assistant/cffref.py (fontTools in assistant/venv) dumps outlines/widths/stems; assistant/cffcompare.ts compares read,
unchanged-rewrite and re-encoded fonts (SF Compact 31k glyphs, STIX, SourceSansPro, SourceHanSans CID subset, cmunrm, harfbuzz cff1_*);
cffrecheck.py has fontTools read our re-encoded output; ots.js runs Chrome's sanitiser. test/cff.ts is the package test (TS).
Test fonts: /Volumes/DevSSD/dev/github/chromium/src/third_party/harfbuzz-ng/src/test/api/fonts/*.otf.

Missing: CFF2 (no reader at all), seac (endchar with 4 args reads as empty), cntrmask/flex not regenerated for edited glyphs,
no re-subroutinizing, no hvcurveto-style compaction.
