import * as fs from 'fs';
import { float2 } from '@isopodlabs/maths/vector';
import { putEllipse, curveExtent, curveExtentQuick, type bezier2Curve } from '@isopodlabs/planar';
import { load, Font } from '../dist';
import { OP, type BoolOp, curveBoolean, curveWinding, curveDistance, makeCurve, makeCurveVertex, ON_BEGIN, ON_CURVE, type CurveSource, type curveVertex } from '@isopodlabs/planar';

let	checks = 0, failures = 0;
function ok(cond: boolean, msg: string) {
	++checks;
	if (!cond) {
		++failures;
		console.log('  FAIL', msg);
	}
}

type Path = CurveSource | curveVertex[];

const	rect	= (x0: number, y0: number, x1: number, y1: number) : curveVertex[] => [
	makeCurveVertex(float2(x0, y0), ON_BEGIN),
	makeCurveVertex(float2(x1, y0), ON_CURVE),
	makeCurveVertex(float2(x1, y1), ON_CURVE),
	makeCurveVertex(float2(x0, y1), ON_CURVE),
];
const	circle	= (cx: number, cy: number, r: number) : CurveSource => putEllipse(float2(cx, cy), float2(r, r));
const	asCurve	= (p: Path) => Array.isArray(p) ? p : makeCurve(p);
const	extentOf	= (p: Path) => Array.isArray(p) ? curveExtentQuick(p) : curveExtent(p);
const	distanceTo	= (p: float2, curve: curveVertex[]) => curveDistance(p, curve as unknown as bezier2Curve);
const	isInside	= (p: float2, curve: curveVertex[]) => curveWinding(p, curve) !== 0;
const	opOf		= (op: BoolOp, x: boolean, y: boolean) =>
	op === OP.UNION ? x || y : op === OP.INTERSECT ? x && y : op === OP.DIFFERENCE ? x && !y : x !== y;
const	nameOf	= (op: BoolOp) => ['union', 'intersect', 'difference', 'xor'][op];

//-----------------------------------------------------------------------------
//	winding
//-----------------------------------------------------------------------------

function testWinding() {
	console.log('winding');
	const	ccw	= rect(0, 0, 10, 10);
	ok(curveWinding(float2(5, 5), ccw) === 1, `winding inside a ccw square is 1, got ${curveWinding(float2(5, 5), ccw)}`);
	ok(curveWinding(float2(-1, 5), ccw) === 0, 'winding outside a square is 0');
	ok(curveWinding(float2(5, 5), [...ccw].reverse()) === -1, 'winding inside a cw square is -1');
	// two nested contours wound the same way give a winding of 2, not 0: that is what tells non-zero from even-odd
	ok(curveWinding(float2(5, 5), [...ccw, ...rect(2, 2, 8, 8)]) === 2, 'nested contours add up');

	// the winding's sign agrees with curveDistance's inside test for a simple contour
	const	ellipse	= asCurve(circle(0, 0, 10));
	for (let i = 0; i < 300; i++) {
		const	p	= float2((Math.random() * 2 - 1) * 14, (Math.random() * 2 - 1) * 14);
		if (Math.abs(distanceTo(p, ellipse)) < 0.3)
			continue;
		ok(isInside(p, ellipse) === (distanceTo(p, ellipse) < 0), `winding and distance agree at ${p.x.toFixed(2)},${p.y.toFixed(2)}`);
	}
}

//-----------------------------------------------------------------------------
//	pointwise oracle
//-----------------------------------------------------------------------------

const	N	= 48;

// how many grid samples disagree with the operation's own definition, ignoring samples that land on a boundary
function mismatches(a: Path, b: Path, op: BoolOp, steps: number, ca = asCurve(a), cb = asCurve(b), res = curveBoolean(a, b, op)) {
	const	ext	= new float2.extent();
	ext.combine(extentOf(a));
	ext.combine(extentOf(b));
	const	step	= Math.max(ext.max.x - ext.min.x, ext.max.y - ext.min.y) / steps;
	const	d		= 0.2 * step;
	let		bad		= 0, tested = 0;
	for (let i = 0; i <= steps; i++) {
		for (let j = 0; j <= steps; j++) {
			const	p	= float2(ext.min.x + (ext.max.x - ext.min.x) * i / steps, ext.min.y + (ext.max.y - ext.min.y) * j / steps);
			if (Math.abs(distanceTo(p, ca)) < d || Math.abs(distanceTo(p, cb)) < d || Math.abs(distanceTo(p, res)) < d)
				continue;
			++tested;
			if (opOf(op, isInside(p, ca), isInside(p, cb)) !== isInside(p, res)) {
				if (bad < 3)
					console.log(`    ${p.x.toFixed(3)},${p.y.toFixed(3)}: want ${opOf(op, isInside(p, ca), isInside(p, cb))} got ${isInside(p, res)}`);
				++bad;
			}
		}
	}
	return {bad, tested};
}

function checkOp(a: Path, b: Path, op: BoolOp, label: string) {
	const	{bad, tested}	= mismatches(a, b, op, N);
	ok(bad === 0, `${label} ${nameOf(op)}: ${bad} of ${tested} samples wrong`);
}

function testSquares() {
	console.log('squares');
	const	a	= rect(0, 0, 10, 10);
	const	b	= rect(4, 4, 14, 14);

	for (const op of [OP.UNION, OP.INTERSECT, OP.DIFFERENCE, OP.XOR] as BoolOp[]) {
		checkOp(a, b, op, 'overlapping squares');
		checkOp(a, a, op, 'identical squares');
		checkOp(a, rect(20, 20, 30, 30), op, 'disjoint squares');
		checkOp(a, rect(2, 2, 8, 8), op, 'one square inside the other');
		checkOp(a, [...a].reverse(), op, 'a square against its reverse');
	}

	// difference against a hole is a ring: two contours, and the hole carries the opposite winding
	const	ring	= curveBoolean(a, rect(2, 2, 8, 8), OP.DIFFERENCE);
	const	starts	= ring.filter(v => v.flags === ON_BEGIN).length;
	ok(starts === 2, `a ring has two contours, got ${starts}`);
	ok(curveWinding(float2(1, 1), ring) === 1, 'the ring is filled');
	ok(curveWinding(float2(5, 5), ring) === 0, 'the hole is empty');

	// identities that must come out exactly
	ok(curveBoolean(a, a, OP.DIFFERENCE).length === 0, 'a - a is empty');
	ok(curveBoolean(a, a, OP.XOR).length === 0, 'a xor a is empty');
	ok(curveBoolean(a, rect(20, 20, 30, 30), OP.INTERSECT).length === 0, 'disjoint intersect is empty');
	// xor is the two differences together
	const	xor	= curveBoolean(a, b, OP.XOR);
	for (const p of [float2(2, 2), float2(7, 7), float2(12, 12), float2(12, 2), float2(2, 12)]) {
		const	want	= isInside(p, a) !== isInside(p, b);
		ok(isInside(p, xor) === want, `xor at ${p.x},${p.y}: want ${want} got ${isInside(p, xor)}`);
	}
}

function testCircles() {
	console.log('circles (arcs)');
	for (const op of [OP.UNION, OP.INTERSECT, OP.DIFFERENCE, OP.XOR] as BoolOp[]) {
		checkOp(circle(0, 0, 10), circle(8, 0, 10), op, 'overlapping circles');
		checkOp(circle(0, 0, 10), circle(0, 0, 10), op, 'identical circles');
		checkOp(circle(0, 0, 10), circle(50, 0, 10), op, 'apart circles');
	}

	const	union	= curveBoolean(circle(0, 0, 10), circle(8, 0, 10), OP.UNION);
	ok(curveWinding(float2(4, 0), union) !== 0, 'the lens is in the union');
	ok(curveWinding(float2(0, 9.5), union) !== 0, 'the top of the first circle is in the union');
	ok(curveWinding(float2(17.5, 0), union) !== 0, 'the far right is in the union');
	ok(curveWinding(float2(4, 20), union) === 0, 'the far top is outside the union');
	// a circle's boundary reaching the result as arcs, not as many little lines
	ok(union.some(v => v.flags === 8), 'the union keeps arc vertices');
}

//-----------------------------------------------------------------------------
//	glyphs
//-----------------------------------------------------------------------------

function testGlyphs() {
	console.log('font glyphs');
	for (const path of ['test/ALGER.TTF', '/System/Library/Fonts/Supplemental/STIXGeneral.otf']) {
		if (!fs.existsSync(path))
			continue;
		const	loaded	= load(fs.readFileSync(path));
		if (!(loaded instanceof Font))
			continue;
		const	shapes	= [...Array(loaded.numGlyphs()).keys()].filter(i => loaded.getGlyph(i)?.curve?.length).slice(0, 5).map(i => loaded.getGlyph(i)!.curve!);
		for (let i = 0; i + 1 < shapes.length; i++) {
			const	a	= shapes[i], b = shapes[i + 1];
			for (const op of [OP.UNION, OP.INTERSECT] as BoolOp[]) {
				const	{bad, tested}	= mismatches(a, b, op, 28);
				ok(bad === 0, `${path} glyphs ${i}/${i + 1} ${nameOf(op)}: ${bad} of ${tested} samples wrong`);
			}
			ok(curveBoolean(a, a, OP.DIFFERENCE).length === 0, `${path} glyph ${i} minus itself is empty`);
		}
		console.log(`  ${path}: ${shapes.length} glyphs checked`);
	}
}

console.log('boolean operations');
testWinding();
testSquares();
testCircles();
testGlyphs();
console.log(`${checks} checks, ${failures} failures`);
if (failures)
	process.exit(1);
