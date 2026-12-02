// Adding glyphs and characters: the written font reads back with the new glyphs (outline, advance, name in post) and characters
// (in the BMP and beyond it), every character it had still drawn by its glyph, and the glyph count in maxp and hmtx.
//   npx ts-node -P test/tsconfig.json test/addglyph.ts [font.ttf...]
import * as fs from 'fs';
import { load, Font, TTF_OTF } from '../dist';
import { curveVertex, ON_BEGIN, ON_CURVE, OFF_BEZ2 } from '@isopodlabs/planar';

const FONTS = process.argv.length > 2 ? process.argv.slice(2) : [
	'test/ALGER.TTF',
	'/System/Library/Fonts/Supplemental/Georgia.ttf',
	'/System/Library/Fonts/Supplemental/Trebuchet MS.ttf',
].filter(f => fs.existsSync(f));

let bad = 0, checks = 0;
const check = (ok: boolean, msg: string) => {
	checks++;
	if (!ok && bad++ < 20)
		console.log(`   FAIL: ${msg}`);
};

const text = (curve: curveVertex[]) => curve.map(v => `${v.flags}:${v.x},${v.y}`).join(' ');

// a square with a quadratic bulge, and a triangle inside it going the other way
const drawing = [
	curveVertex(100, 0, ON_BEGIN), curveVertex(100, 600, ON_CURVE), curveVertex(350, 750, OFF_BEZ2), curveVertex(600, 600, ON_CURVE), curveVertex(600, 0, ON_CURVE),
	curveVertex(200, 100, ON_BEGIN), curveVertex(500, 100, ON_CURVE), curveVertex(350, 400, ON_CURVE),
];

function postNames(post: Uint8Array) {
	const view = new DataView(post.buffer, post.byteOffset, post.byteLength);
	if (view.getUint32(0) !== 0x00020000)
		return undefined;
	const n = view.getUint16(32), index = Array.from({length: n}, (_, i) => view.getUint16(34 + i * 2)), own: string[] = [];
	for (let o = 34 + n * 2; o < post.length; o += post[o] + 1)
		own.push(String.fromCharCode(...post.subarray(o + 1, o + 1 + post[o])));
	return index.map(i => i < 258 ? `#${i}` : own[i - 258]);
}

async function adds(file: string) {
	const font		= await load(new Uint8Array(fs.readFileSync(file))) as Font;
	const before	= font.getGlyphMapping()!.slice();
	const n			= font.numGlyphs();
	const fresh		= [0x416, 0x42f, 0x1f600].filter(c => !before[c]);
	console.log(`${file.split('/').pop()}: ${n} glyphs, ${Object.keys(before).length} characters, post ${(new DataView(font.rawTables.get('post')!.buffer, font.rawTables.get('post')!.byteOffset).getUint32(0) / 0x10000).toString(16)}`);

	const a = font.addGlyph(drawing, 700, 'uni0416');
	const b = font.addGlyph(drawing.slice(0, 5), 650, 'u1F600');
	check(a === n && b === n + 1 && font.numGlyphs() === n + 2, `ids ${a}, ${b} after ${n}`);
	// one more, taken away again (undone): the font is as it was, and the next added gets its id
	const c = font.addGlyph(drawing, 500, 'taken');
	font.removeAddedGlyph(c);
	check(c === n + 2 && font.numGlyphs() === n + 2, `a glyph added and taken away: ${font.numGlyphs()} glyphs`);
	fresh.forEach((c, i) => font.mapCharacter(c, i % 2 ? b : a));
	// a character moved to another glyph, and one taken away
	const moved = 0x41, gone = 0x42;
	font.mapCharacter(moved, b);
	font.mapCharacter(gone, 0);

	const again = await load(TTF_OTF.write(font)) as Font;
	const map	= again.getGlyphMapping()!;
	check(again.numGlyphs() === n + 2 && again.maxp!.numGlyphs === n + 2, `glyph count ${again.numGlyphs()}`);
	check(again.hmtx!.metrics.length + again.hmtx!.bearing.length === n + 2, 'hmtx covers every glyph');
	check(text(again.getGlyphCurves(a)) === text(font.getGlyphCurves(a)) && text(again.getGlyphCurves(a)).split(' ').length === drawing.length, `glyph ${a} outline`);
	check(again.hmtx!.metrics[a].advance === 700 && again.hmtx!.metrics[b].advance === 650, 'advances');
	check(again.hmtx!.metrics[a].bearing === 100, `left side bearing ${again.hmtx!.metrics[a].bearing}`);
	fresh.forEach((c, i) => check(map[c] === (i % 2 ? b : a), `U+${c.toString(16)} -> ${map[c]}`));
	check(map[moved] === b && !map[gone], 'moved and removed characters');
	const kept = Object.keys(before).map(Number).filter(c => before[c] && c !== moved && c !== gone && c !== 0xffff);
	check(kept.every(c => map[c] === before[c]), `characters kept: ${kept.filter(c => map[c] !== before[c]).length} of ${kept.length} changed`);
	const names = postNames(again.rawTables.get('post')!);
	if (names)
		check(names.length === n + 2 && names[a] === 'uni0416' && names[b] === 'u1F600', `post names ${names.slice(-2)}`);
	check(!again.rawTables.has('hdmx') && !again.rawTables.has('LTSH'), 'per-glyph caches dropped');
}

(async () => {
	for (const file of FONTS)
		await adds(file);
	console.log(`${checks - bad}/${checks} checks passed`);
	process.exit(bad ? 1 : 0);
})();
