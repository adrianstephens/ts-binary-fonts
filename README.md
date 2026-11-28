# Binary Fonts
[![npm version](https://img.shields.io/npm/v/@isopodlabs/binary.svg)](https://www.npmjs.com/package/@isopodlabs/binary_fonts)
[![GitHub stars](https://img.shields.io/github/stars/adrianstephens/binary_font.svg?style=social)](https://github.com/adrianstephens/binary_font)
[![License](https://img.shields.io/npm/l/@isopodlabs/binary_fonts.svg)](LICENSE.txt)

This package provides readers for various font formats, using the @isopodlabs/binary, and the @isopodlabs/xml libraries.

It supports reading type 1, TTF, SVG, bitmap and color glyphs.

Non bitmap glyphs can be converted to SVGs.


## ☕ Support My Work  
If you use this package, consider [buying me a cup of tea](https://coff.ee/adrianstephens) to support future updates!  

## Usage
Here's an example of how to use the binary_font package to read a font file and output an svg for the glyph representing 'A':
```typescript
import { readFileSync, writeFileSync } from 'fs';
import { load, Font } from '@isopodlabs/binary_font';

// Load a font file
const fontData = readFileSync('path/to/font.ttf');

// Parse the font
const font = load(fontData);
if (font && font instanceof Font) {

    // Access font properties
    console.log(font.numGlyphs());

    const mapping = font.getGlyphMapping();
	if (mapping) {
        const id = mapping['A'.charCodeAt(0)];
        const svg = font.getGlyphSVG(id);
		if (svg)
			writeFileSync('./glyph.svg', svg.toString());
    }
}

```

### Browser
For browser code, import the browser entry and provide the font bytes yourself:

```typescript
import { load, Font } from '@isopodlabs/binary_fonts/browser';

const data = new Uint8Array(await fetch('/fonts/example.woff2').then(r => r.arrayBuffer()));
const font = await load(data);

if (font instanceof Font) {
    const mapping = font.getGlyphMapping();
    const id = mapping?.['A'.charCodeAt(0)];
    if (id !== undefined)
        console.log(font.getGlyphSVG(id)?.toString());
}
```

The browser entry configures WOFF and WOFF2 decompression using `DecompressionStream` when available. The default package entry still includes `loadFile`, which is Node-only.

## Writing
A font can be edited and written: `font.setGlyph(id, glyph)` replaces a TrueType outline (cubics are converted to quadratics) or a CFF one (quadratics are raised to cubics; coordinates are rounded to whole units), `font.convertToTrueType()` makes a CFF font a TrueType one, and `font.save()`, `await font.saveWOFF()` and `await font.saveWOFF2()` give the file. Tables that were not changed are written byte for byte. A `Glyph` holds an outline (`curve`, each contour beginning on an on-curve point) or a composite (`refs`, each a matrix plus `useMyMetrics`, `roundToGrid`, `scaledOffset` or `match` where it has them), and `overlap`; `setGlyph` takes one back, so a glyph from `getGlyph` can be changed and put back. A font read from a WOFF2 with the glyf transform has its glyph data made from the decoded glyphs, so it can be written like any other; hinting instructions on glyphs are not kept when a glyph is written.

Glyphs and characters can be added: `font.addGlyph(curve, advance, name?)` appends a TrueType glyph and returns its id (its name goes into a version 1 or 2 `post`; fonts with `gvar`, `HVAR`, `vmtx` or `VORG` are refused, as those would need an entry for it; `hdmx` and `LTSH` are dropped), and `font.mapCharacter(code, id)` gives a character a glyph, or none with 0 (returning undo and redo). `getGlyphMapping` includes them. A changed character map is written as Unicode only: format 4 (as 0/3 and 3/1) and, for characters beyond the BMP, format 12 (0/4, 3/10), with the font's variation sequences (0/5) kept; `OS/2`'s first and last character follow it. A font whose characters are not Unicode (a symbol or Mac encoding only) cannot have characters mapped.

A CFF glyph keeps its stem hints: `getGlyph` gives them as `hints` (`{h, v}`, each stem its two edges as a `float2`; a ghost stem is `(e, e - 20)` for a top edge or `(e + 21, e)` for a bottom one), and `setGlyph` writes the `hints` it is given, with hint masks worked out where stems of one direction overlap. `setAdvance` changes a CFF glyph's charstring width too. `font.hintZones(id)` and `font.setHintZones(id, zones)` read and replace the alignment zones and standard stems of the private dictionary a glyph is drawn with (`blues`, `otherBlues`, `stdHW`, `stdVW`, `stemSnapH`, `stemSnapV`), returning undo and redo as `setGlyph` does. A CFF table is written again with its charstrings, private dictionaries and font box as they now are, and everything else as it was read (subroutines kept, offsets in five bytes). Not supported: CFF2 (variable) fonts, and `seac` accented glyphs, which read as empty.

Compression is done by the codecs `@isopodlabs/binary` has configured. The default entry point (node) configures zlib for WOFF and Brotli for WOFF2. The browser entry point configures neither: WOFF uses `CompressionStream` where there is one, and for WOFF2 you supply a Brotli compressor with `configureCompression('brotli', async data => ...)` from `@isopodlabs/binary`.

## Supported File Types
The binary_font package supports reading and parsing the following font formats:

- TrueType Fonts (TTF)
- TrueType Collections (TTC)
- OpenType Fonts (OTF)
- Web Open Font Format (WOFF)
- Web Open Font Format 2 (WOFF2)

The following data blocks are supported:

- OS/2  OS/2 and Windows Metrics Table
- head  Font Header Table
- hhea  Horizontal Header Table
- hmtx  Horizontal Metrics Table
- vhea  Vertical Header Table
- vmtx  Vertical Metrics Table
- maxp  Maximum Profile
- name  Naming Table
- cmap  Character to Glyph Index Mapping Table
- gasp  Grid-fitting and Scan-conversion Procedure Table
- sbix  Standard Bitmap Graphics Table
- EBLC  Embedded Bitmap Location Table
- EBDT  Embedded Bitmap Data Table
- CBLC  Color Bitmap Location Table
- CBDT  Color Bitmap Data Table
- GSUB  Glyph Substitution Table
- GPOS  Glyph Positioning Table
- CPAL  Color Palette Table
- COLR  Color Table
- SVG   Scalable Vector Graphics
- CFF   Compact Font Format
- DSIG  Digital Signature Table

## API

### Interfaces
```typescript
// a 2D vector
interface float2 {
    x: number;
    y: number;
};

// a vertex of a curve. An array of these defines one or multiple curves
class curveVertex extends float2 {
	static readonly ON_BEGIN	= 0;    // this vertex starts a new curve
	static readonly ON_CURVE	= 1;    // this vertex is on the curve
	static readonly OFF_BEZ2	= 2;    // this vertex is the control point of a quadratic bezier
	static readonly OFF_BEZ3	= 3;    // this vertex is a control point of a cubic bezier
	static readonly OFF_ARC		= 8;
	static readonly ON_ARC		= 9;
	flags: number;
}

// reference to another glyph with a transformation
interface glyphRef {
	glyph: number;
	mat: {x: float2, y: float2, z: float2};
}

// a single glyph in a font
interface Glyph {
    min: float2;
    max: float2;
    curve?: curveVertex[];      // a curve or curves
    refs?: glyphRef[];          // references to other glyphs
    instructions?: Uint8Array;  // additional instructions used to define a glyph
    hints?: {h: float2[], v: float2[]};  // a CFF glyph's stems
}

// a single glyph in a bitmap font
interface GlyphImage {
    originOffset: float2;       // position of the left edge of the bitmap graphic in relation to the glyph design space origin
    graphicType: string;        // one of 'jpg ', 'png ', or 'tiff' describing the image format in the data
    data: Uint8Array;
}
```

### Font
The Font class provides methods to access font properties and glyph data.
#### Methods
- `numGlyphs(): number`

    Returns the number of glyphs in the font.
- `getGlyph(id: number): Glyph | undefined`

    Returns the glyph data for the specified glyph ID.
- `getGlyphMapping(): number[] | undefined`

    Returns the glyph mapping array.
- `getGlyphImage(id: number, ppem: number): GlyphImage | undefined`

    Returns the glyph image for the specified glyph ID at the specified pixels per em (ppem).
- `getGlyphCOLR(id: number): Layer[] | undefined`

    Returns the COLR layers for the specified glyph ID.
- `getGlyphSVG(id: number, preferCOLR?: boolean): xml.Element | undefined`

    Returns the SVG representation of the specified glyph ID.
#### Properties
Each block found in the font exists as a property on the Font class. The properties are typed according to the specs used to read them.

### FontGroup
The FontGroup holds an array of Fonts read from, say, a TTC file
#### Methods
- `getSub(sub: string): Font | undefined`

    Returns the font with the matching name.

#### Properties
- `fonts: Font[]`

    The array of fonts.

### Curves
- `quadraticCurve(curve: curveVertex[], tol: number): curveVertex[]`

    Lowers a curve's cubic segments (as found in CFF glyphs) to quadratics within `tol` font units, TrueType style: consecutive `OFF_BEZ2` controls imply the on-curve point midway between them, so only the cubics' own endpoints are kept on-curve. A curve without cubics is returned unchanged. For a glyph: `{...glyph, curve: glyph.curve && quadraticCurve(glyph.curve, 1)}`.

- `charstring(curve: curveVertex[], width: number | undefined, hints?: Hints): Uint8Array`

    A Type 2 charstring of an outline (lines and cubics, quadratics raised; closed contours), its stems and the hint masks they need; `width` is the operand for the glyph's width (relative to `nominalWidthX`).
- `outlineExtent(curve: curveVertex[]): float2.extent`

    The box an outline covers: its on-curve points and its curves' extremes, but not its controls.

### Functions
- `load(data: Uint8Array): Font | FontGroup | Promise<Font> | undefined`

    Loads the font data from the given data array.
    The WOFF and WOFF2 formats return a `Promise`; other formats are synchronous.

## License

This project is licensed under the MIT License.