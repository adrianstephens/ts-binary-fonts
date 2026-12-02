// curveDistance's sign by both fill rules, against curveWinding, on shapes whose contours overlap (as variable fonts' do) or nest: two
// squares the same way round, a lens of quadratics over one of them, and a square hole the other way round inside a square, and the glyphs
// of a font. Off the path, non-zero is inside where the winding is not zero and even-odd where it is odd; the distance is the same either way.
//   npx ts-node -P test/tsconfig.json test/distance.ts [font.ttf]
import * as fs from 'fs';
import { float2 } from '@isopodlabs/maths/vector';
import { load, Font } from '../dist';
import { curveDistance, curveWinding, bezier2Curve, makeCurveVertex, ON_BEGIN, ON_CURVE, OFF_BEZ2, type curveVertex } from '@isopodlabs/planar';

let	checks = 0, failures = 0;
function ok(cond: boolean, msg: string) {
	++checks;
	if (!cond) {
		++failures;
		console.log('  FAIL', msg);
	}
}

const poly	= (...p: number[][]): curveVertex[] => p.map(([x, y], i) => makeCurveVertex(float2(x, y), i ? ON_CURVE : ON_BEGIN));
const lens	= [makeCurveVertex(float2(100, 500), ON_BEGIN), makeCurveVertex(float2(500, 900), OFF_BEZ2), makeCurveVertex(float2(900, 500), ON_CURVE), makeCurveVertex(float2(500, 100), OFF_BEZ2)];

// over a grid, points not within `near` of the path: how many disagree with the winding, by each rule, and whether the distances agree
function compare(name: string, curve: curveVertex[], box: number[], near: number) {
	let		bad = 0, apart = 0, tried = 0, both = 0;
	for (let y = box[1]; y <= box[3]; y += (box[3] - box[1]) / 37) {
		for (let x = box[0]; x <= box[2]; x += (box[2] - box[0]) / 41) {
			const	p = float2(x, y), w = curveWinding(p, curve), odd = curveDistance(p, curve), nz = curveDistance(p, curve, 'nonzero');
			if (Math.abs(odd) < near)
				continue;
			tried++;
			bad		+= +((nz < 0) !== (w !== 0)) + +((odd < 0) !== ((w & 1) !== 0));
			apart	+= +(Math.abs(Math.abs(odd) - Math.abs(nz)) > 1e-9);
			both	+= +((nz < 0) !== (odd < 0));
		}
	}
	ok(bad === 0 && apart === 0, `${name}: ${bad} of ${tried} points on the wrong side, ${apart} distances apart`);
	return both;
}

console.log('shapes');
{
	const	squares = [...poly([100, 100], [600, 100], [600, 600], [100, 600]), ...poly([400, 400], [900, 400], [900, 900], [400, 900])];
	const	differ = compare('two squares the same way round', squares, [0, 0, 1000, 1000], 2);
	ok(differ > 0, `two squares: where they overlap, inside by non-zero and outside by even-odd (${differ} points)`);
	const	p = float2(500, 500);
	ok(curveDistance(p, squares, 'nonzero') === -100 && curveDistance(p, squares) === 100, `the middle of the overlap: ${curveDistance(p, squares, 'nonzero')}, ${curveDistance(p, squares)}`);
	// (the lens goes clockwise, so the square does too)
	ok(compare('a lens over a square', [...lens, ...poly([300, 300], [300, 700], [700, 700], [700, 300])], [0, 0, 1000, 1000], 2) > 0, 'a lens over a square: they differ where they overlap');
	const	holed = [...poly([100, 100], [900, 100], [900, 900], [100, 900]), ...poly([300, 300], [300, 700], [700, 700], [700, 300])];
	ok(compare('a square with a hole', holed, [0, 0, 1000, 1000], 2) === 0, 'a square with a hole: the rules agree (the hole goes the other way)');
}

console.log('a font');
(async () => {
	const	file = process.argv[2] ?? '/System/Library/Fonts/Supplemental/Georgia.ttf';
	const	font = await load(new Uint8Array(fs.readFileSync(file))) as Font, map = font.getGlyphMapping()!, upm = font.head!.units_per_em;
	let		bad = 0;
	for (const c of 'AaBbgQ&@8%') {
		const	curve = bezier2Curve(font.getGlyphCurves(map[c.codePointAt(0)!]), 1e-3 * upm);
		const	before = failures;
		compare(`${file.split('/').pop()} ${c}`, curve, [-100, -300, upm, upm], 0.01 * upm);
		bad += failures - before;
	}
	console.log(`${checks - failures}/${checks} checks passed`);
	process.exit(failures ? 1 : 0);
})();
