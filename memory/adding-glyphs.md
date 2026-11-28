---
name: adding-glyphs
description: Font.addGlyph / mapCharacter and the cmap + post writers added 2026-11-24 for the glyph model's "fill in missing characters"; how verified, what is refused
metadata:
  type: project
---

Added 2026-11-24 so the bitmaps extension's glyph model can write the characters it makes into a real font file.

- `addGlyph(curve, advance, name)`: pushes an empty glyf entry + long hmtx metric (all short metrics become long first), then setGlyph/setAdvance;
  `added` holds the post names and `numGlyphs()` = read count + added. Refused: CFF (convertToTrueType first), gvar/HVAR/vmtx/VORG fonts.
- `mapCharacter(code, id)`: overrides in `characters`, merged by getGlyphMapping; refused when the chosen cmap subtable is not Unicode.
- layout(): maxp.numGlyphs always, hhea.numOfLongMetrics with hmtx, cmap rewritten (format 4 shared by 0/3+3/1; format 12 for 0/4+3/10 only
  when beyond BMP; old 0/5 bytes copied), OS/2 first/last char, post v1→v2 / v2 appended / v3 kept, hdmx+LTSH dropped.

Verified: test/addglyph.ts (ALGER, Georgia, Trebuchet: 35 checks), fontTools reads every table, OTS (assistant/ots.js) accepts;
test/cff.ts still passes. Not done: variable fonts (gvar/HVAR entries), CFF glyph adding, GDEF classes for new glyphs.
