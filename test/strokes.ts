// glyphStrokes on shapes whose strokes are known: a bar is one stroke along its middle at half its height (into a corner at each end:
// pruning takes one of the two branches there, and then the other no longer leaves a junction), a ring one closed stroke round its
// middle, two bars overlapping as a plus (one contour each, filled non-zero) two strokes straight through the crossing, an L one stroke
// round its corner (strokes are cut only where they turn back), a bar with a zero-width spike still one stroke, and one with a hair-thin
// notch has its strokes inside it. And the glyphs of a font: a stroke for every letter, each inside the glyph.
//   npx ts-node -P test/tsconfig.json test/strokes.ts [font.ttf]
import * as fs from 'fs';
import { float2 } from '@isopodlabs/maths/vector';
import { glyphStrokes, load, Font, type StrokePoint } from '../dist';
import { makeCurveVertex, curveWinding, ON_BEGIN, ON_CURVE, OFF_BEZ2, type curveVertex } from '@isopodlabs/planar';

let	checks = 0, failures = 0;
function ok(cond: boolean, msg: string) {
	++checks;
	if (!cond) {
		++failures;
		console.log('  FAIL', msg);
	}
}

const UPM		= 1000;
const poly		= (...p: number[][]): curveVertex[] => p.map(([x, y], i) => makeCurveVertex(float2(x, y), i ? ON_CURVE : ON_BEGIN));
const length	= (s: StrokePoint[]) => s.slice(1).reduce((t, p, i) => t + p.centre.sub(s[i].centre).len(), 0);
const at		= (p: StrokePoint) => `(${p.centre.x.toFixed(0)},${p.centre.y.toFixed(0)})`;
const show		= (ss: StrokePoint[][]) => ss.map(s => `${s.length} pts ${at(s[0])}-${at(s[s.length - 1])}`).join('; ');

console.log('shapes');
{
	const	ss = glyphStrokes(poly([100, 100], [100, 200], [700, 200], [700, 100]), UPM);
	ok(ss.length === 1, `bar: ${show(ss)}`);
	const	mid = ss[0].filter(p => p.centre.x > 200 && p.centre.x < 600);
	ok(mid.every(p => Math.abs(p.centre.y - 150) < 0.5 && Math.abs(p.radius - 50) < 0.5), 'bar: along its middle, half its height wide');
	ok(length(ss[0]) > 600 && length(ss[0]) < 700, `bar: as long as it is, less its ends, and into a corner at each (${length(ss[0]).toFixed(0)})`);
}
{
	const	circle = (r: number, dir: number) => Array.from({length: 128}, (_, i) => [500 + r * Math.cos(dir * i / 64 * Math.PI), 500 + r * Math.sin(dir * i / 64 * Math.PI)]);
	const	ss = glyphStrokes([...poly(...circle(300, 1)), ...poly(...circle(200, -1))], UPM);
	ok(ss.length === 1, `ring: ${show(ss)}`);
	ok(ss[0].every(p => Math.abs(p.centre.sub(float2(500, 500)).len() - 250) < 1 && Math.abs(p.radius - 50) < 1), 'ring: round its middle, 50 wide');
	ok(ss[0][0].centre.sub(ss[0][ss[0].length - 1].centre).len() < 8, 'ring: closed');
}
{
	const	ss = glyphStrokes([...poly([100, 450], [100, 550], [900, 550], [900, 450]), ...poly([450, 100], [450, 900], [550, 900], [550, 100])], UPM);
	ok(ss.length === 2, `plus: ${show(ss)}`);
	ok(ss.every(s => length(s) > 600), 'plus: each stroke runs straight through the crossing');
}
{
	const	ss = glyphStrokes(poly([100, 100], [100, 800], [200, 800], [200, 200], [600, 200], [600, 100]), UPM);
	ok(ss.length === 1 && length(ss[0]) > 1000, `L: ${show(ss)}`);
}
{
	// a spike out and back from the bottom edge: nothing is drawn there, so it is no stroke
	const	spike = glyphStrokes(poly([100, 100], [100, 200], [700, 200], [700, 100], [450, 100], [450, 60], [450, 100]), UPM);
	ok(spike.length === 1, `bar with spike: ${show(spike)}`);
	// a notch 0.04 wide in the top edge (its axis leaves the bar's on either side of it, and the two meet again in its mouth)
	const	notch = glyphStrokes(poly([100, 100], [100, 200], [400, 200], [400.02, 180], [400.04, 200], [700, 200], [700, 100]), UPM);
	ok(notch.length > 0 && notch.flat().every(p => p.centre.x > 100 && p.centre.x < 700 && p.centre.y > 100 && p.centre.y < 200), `bar with notch: ${show(notch)}`);
}
{
	// quadratics: a lens of two arcs
	const	lens = [makeCurveVertex(float2(100, 500), ON_BEGIN), makeCurveVertex(float2(500, 700), OFF_BEZ2), makeCurveVertex(float2(900, 500), ON_CURVE), makeCurveVertex(float2(500, 300), OFF_BEZ2)];
	const	ss = glyphStrokes(lens, UPM);
	ok(ss.length === 1 && ss[0].every(p => Math.abs(p.centre.y - 500) < 1), `lens: ${show(ss)}`);
}

(async () => {
	const	file = process.argv[2] ?? 'test/ALGER.TTF';
	if (fs.existsSync(file)) {
		console.log(file.split('/').pop());
		const	font = await load(new Uint8Array(fs.readFileSync(file))) as Font, map = font.getGlyphMapping()!, upm = font.head!.units_per_em;
		const	empty: string[] = [], outside: string[] = [];
		let		time = 0;
		for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz') {
			const	id = map[c.codePointAt(0)!];
			if (!id)
				continue;
			const	curve = font.getGlyphCurves(id);
			const	t = performance.now();
			const	ss = glyphStrokes(curve, upm);
			time += performance.now() - t;
			if (!ss.length)
				empty.push(c);
			if (ss.flat().some(p => curveWinding(p.centre, curve) === 0))
				outside.push(c);
		}
		ok(!empty.length, `letters with no strokes: ${empty.join('')}`);
		ok(!outside.length, `letters with strokes outside the glyph: ${outside.join('')}`);
		console.log(`  ${(time / 52).toFixed(1)} ms a letter`);
	}
	console.log(`${checks - failures}/${checks} checks passed`);
	process.exit(failures ? 1 : 0);
})();
