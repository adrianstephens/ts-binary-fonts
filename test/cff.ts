// Writing CFF outlines: a table written again unchanged reads the same; every glyph encoded again from its outline and stems draws
// the same at whole units; a new advance is the charstring's width too; overlapping stems get hint masks that never hold two that
// clash; hint zones are written and undone.   npx ts-node -P test/tsconfig.json test/cff.ts [font.otf...]
import * as fs from 'fs';
import { float2 } from '@isopodlabs/maths/vector';
import { load, Font, TTF_OTF, charstring, stemEdges } from '../dist';
import { curveVertex, ON_BEGIN, ON_CURVE, OFF_BEZ3 } from '@isopodlabs/planar';

const FONTS = [
	'/System/Library/Fonts/Supplemental/STIXGeneral.otf',
	'/Library/Fonts/SF-Compact-Display-Regular.otf',
].filter(f => fs.existsSync(f));

let bad = 0, checks = 0;
const check = (ok: boolean, msg: string) => {
	checks++;
	if (!ok && bad++ < 20)
		console.log(`   FAIL: ${msg}`);
};

const reload	= async (font: Font) => await load(TTF_OTF.write(font)) as Font;
const advance	= (font: Font, id: number) => font.hmtx!.metrics[Math.min(id, font.hmtx!.metrics.length - 1)].advance;
const text		= (curve: curveVertex[]) => curve.map(v => `${v.flags}:${v.x},${v.y}`).join(' ');

// an outline at whole units without its contours that draw nothing (a point alone), which an encoded glyph leaves out
function drawn(curve: curveVertex[]) {
	const contours: curveVertex[][] = [];
	for (const v of curve) {
		if (v.flags === ON_BEGIN)
			contours.push([]);
		contours.at(-1)!.push(curveVertex(Math.round(v.x), Math.round(v.y), v.flags));
	}
	return text(contours.filter(c => c.some(v => v.x !== c[0].x || v.y !== c[0].y)).flat());
}

async function roundTrips(file: string) {
	const font	= await load(new Uint8Array(fs.readFileSync(file))) as Font;
	const cff	= font['CFF ']!;
	const n		= cff.charstrings.length;
	const ids	= Array.from({length: n}, (_, id) => id);
	console.log(`${file.split('/').pop()}: ${n} glyphs`);

	font.modified.add('CFF ');
	const same = await reload(font);
	for (const id of ids) {
		const a = cff.getGlyph(id)!, b = same['CFF ']!.getGlyph(id)!;
		check(text(a.curve) === text(b.curve) && a.width === b.width && JSON.stringify(a.hints) === JSON.stringify(b.hints), `glyph ${id} changed when written unchanged`);
	}

	for (const id of ids)
		same.setGlyph(id, {curve: same.getGlyphCurves(id), hints: same.getGlyph(id)!.hints});
	const encoded = await reload(same);
	for (const id of ids) {
		const g = encoded['CFF ']!.getGlyph(id)!;
		check(drawn(g.curve) === drawn(cff.getGlyph(id)!.curve), `glyph ${id} drew differently when encoded again`);
		check(g.width === advance(encoded, id), `glyph ${id}'s width ${g.width} is not its advance ${advance(encoded, id)}`);
	}

	// (widths from the original charstrings, which may give them in subroutines)
	const metrics = font.hmtx!.metrics.length;
	for (const id of ids.slice(0, metrics))
		font.setAdvance(id, advance(font, id) + 7);
	const wider = await reload(font);
	for (const id of ids.slice(0, metrics)) {
		const g = wider['CFF ']!.getGlyph(id)!;
		check(g.width === advance(font, id), `glyph ${id}'s width ${g.width} did not follow its advance ${advance(font, id)}`);
		check(text(g.curve) === text(cff.getGlyph(id)!.curve), `glyph ${id} drew differently with a new width`);
	}

	const zones = font.hintZones(0)!, up = (z: float2[]) => z.map(p => float2(p.x + 5, p.y + 5));
	const {undo} = font.setHintZones(0, {...zones, blues: up(zones.blues), otherBlues: up(zones.otherBlues), stdHW: 77, stemSnapH: [77, 90]});
	const zoned = (await reload(font)).hintZones(0)!;
	check(JSON.stringify(zoned.blues) === JSON.stringify(up(zones.blues)) && zoned.stdHW === 77 && zoned.stemSnapH.join() === '77,90', `zones not written: ${JSON.stringify(zoned)}`);
	undo();
	check(JSON.stringify((await reload(font)).hintZones(0)) === JSON.stringify(zones), 'zones not undone');
}

// the hint masks of a charstring with no subroutines, as the stems each holds
function masks(cs: Uint8Array, stems: number) {
	const out: number[][] = [];
	for (let i = 0; i < cs.length;) {
		const b = cs[i];
		if (b === 28)
			i += 3;
		else if (b === 255)
			i += 5;
		else if (b >= 247)
			i += 2;
		else if (b >= 32)
			i += 1;
		else if (b === 19) {
			const bytes = cs.subarray(i + 1, i + 1 + ((stems + 7) >> 3));
			out.push(Array.from({length: stems}, (_, k) => k).filter(k => bytes[k >> 3] & (0x80 >> (k & 7))));
			i += 1 + bytes.length;
		} else {
			i += b === 12 ? 2 : 1;
		}
	}
	return out;
}

function hintMasks() {
	// an 'H' whose crossbar's stem overlaps neither, and a second bar whose stem overlaps the first's
	const box = (x0: number, y0: number, x1: number, y1: number) => [
		curveVertex(x0, y0, ON_BEGIN), curveVertex(x1, y0, ON_CURVE), curveVertex(x1, y1, ON_CURVE), curveVertex(x0, y1, ON_CURVE),
	];
	const curve = [...box(0, 0, 100, 700), ...box(400, 0, 500, 700), ...box(100, 300, 400, 380), ...box(100, 340, 400, 420)];
	const h		= [float2(300, 380), float2(340, 420), float2(0, -21), float2(700, 680)];
	const v		= [float2(0, 100), float2(400, 500)];
	const cs	= charstring(curve, 600, {h, v});
	const sorted = [...h].sort((a, b) => Math.min(a.x, a.y) - Math.min(b.x, b.y));
	const all	= masks(cs, h.length + v.length);
	check(all.length >= 2, `overlapping stems want hint masks: ${all.length}`);
	for (const m of all) {
		const hs = m.filter(k => k < h.length).map(k => sorted[k]);
		check(!hs.some((a, i) => hs.some((b, j) => i < j && Math.min(a.x, a.y) <= Math.max(b.x, b.y) && Math.min(b.x, b.y) <= Math.max(a.x, a.y))), `a mask holds stems that clash: ${JSON.stringify(hs)}`);
	}
	check(stemEdges(float2(0, -21)).join() === '-21' && stemEdges(float2(700, 680)).join() === '700', 'ghost stems hint one edge');
	const plain = charstring(box(0, 0, 100, 100), undefined, {h: [float2(0, 100)], v: []});
	check(masks(plain, 1).length === 0, 'stems that do not overlap want no masks');
	check(Array.from(charstring([curveVertex(0, 0, ON_BEGIN), curveVertex(10, 0, OFF_BEZ3), curveVertex(20, 10, OFF_BEZ3), curveVertex(20, 20, ON_CURVE)], undefined)).join() === '139,22,149,139,149,149,139,149,8,14', 'a cubic contour');
}

(async () => {
	hintMasks();
	for (const file of process.argv.length > 2 ? process.argv.slice(2) : FONTS)
		await roundTrips(file);
	console.log(bad ? `${bad} of ${checks} checks failed` : `all ${checks} checks ok`);
	process.exit(bad ? 1 : 0);
})();
