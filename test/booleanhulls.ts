// curveBoolean on many overlapping arcs and tangent lines: the union of discs along strokes (each stretch between two discs is their hull,
// two tangent lines and two arcs), as a stroke model's glyphs are drawn. Checked against the discs themselves on a grid, and the cases that
// broke it: arcs of one circle sharing a short stretch, arcs of two circles, lines ending where they touch an arc, slivers of arcs.
// The hulls are segments made exactly (circleArcSegment): arcs made from their control points share their circles only to 1e-8.
//   npx ts-node -P test/tsconfig.json test/booleanhulls.ts
import { float2 } from '@isopodlabs/maths/vector';
import { ArcParams, OP, curveBoolean, curveWinding, segmentsFrom, segmentIntersections, circleArcSegment, lineSegment, type CurveSink, type Segment } from '../dist';

let	checks = 0, failures = 0;
function ok(cond: boolean, msg: string) {
	++checks;
	if (!cond) {
		++failures;
		console.log('  FAIL', msg);
	}
}

type Disc = {p: float2, r: number};

const arc = (sink: Partial<CurveSink>, from: float2, to: float2, r: number, big: boolean) =>
	sink.Arc?.(from, ...new ArcParams(float2(r, r), 0, true, big).control_points(from, to) as [float2, float2], to);

// the hull of two discs, anticlockwise: two tangent lines and the arcs round each disc between them; one inside the other is that disc
function hull(a: Disc, b: Disc): Segment[] {
	const	d = b.p.sub(a.p), len = d.len();
	if (len <= Math.abs(a.r - b.r)) {
		const	c = a.r > b.r ? a : b;
		return [circleArcSegment(c.p, c.r, 0, Math.PI), circleArcSegment(c.p, c.r, Math.PI, Math.PI)];
	}
	const	u = d.scale(1 / len), s = (a.r - b.r) / len, k = Math.sqrt(1 - s * s);
	const	nl = u.scale(s).add(u.perp().scale(k)), nr = u.scale(s).sub(u.perp().scale(k));
	const	front = 2 * Math.acos(s), right = Math.atan2(nr.y, nr.x), left = Math.atan2(nl.y, nl.x);
	return [
		lineSegment(a.p.add(nr.scale(a.r)), b.p.add(nr.scale(b.r))),
		circleArcSegment(b.p, b.r, right, front),
		lineSegment(b.p.add(nl.scale(b.r)), a.p.add(nl.scale(a.r))),
		circleArcSegment(a.p, a.r, left, 2 * Math.PI - front),
	];
}

// in the hull of two discs: in either, or in the quadrilateral of their tangent points
function inHull(q: float2, a: Disc, b: Disc) {
	if (q.sub(a.p).len() <= a.r || q.sub(b.p).len() <= b.r)
		return true;
	const	d = b.p.sub(a.p), len = d.len();
	if (len <= Math.abs(a.r - b.r))
		return false;
	const	u = d.scale(1 / len), s = (a.r - b.r) / len, k = Math.sqrt(1 - s * s);
	const	nl = u.scale(s).add(u.perp().scale(k)), nr = u.scale(s).sub(u.perp().scale(k));
	const	quad = [a.p.add(nr.scale(a.r)), b.p.add(nr.scale(b.r)), b.p.add(nl.scale(b.r)), a.p.add(nl.scale(a.r))];
	return quad.every((p, i) => quad[(i + 1) % 4].sub(p).cross(q.sub(p)) >= 0);
}

// strokes that curl back over themselves, their widths swelling and thinning (so some hulls are a disc inside another)
function strokes(seed: number): Disc[][] {
	const	rnd = (i: number) => Math.sin(i * 12.9898 + seed * 78.233) * 0.5 + 0.5;
	return Array.from({length: 3}, (_, s) => Array.from({length: 32}, (_, i) => {
		const	t = i / 31, angle = 5 * t + s * 2 + rnd(s) * 3, radius = 150 + 250 * t * rnd(s + 7);
		return {p: float2(500 + radius * Math.cos(angle) + 30 * rnd(i + s * 40), 500 + radius * Math.sin(angle)), r: 20 + 60 * rnd(i * 3 + s) * (1 + Math.sin(t * 9))};
	}));
}

console.log('unions of stroke hulls');
for (let seed = 1; seed <= 6; seed++) {
	const	pieces	= strokes(seed).flatMap(s => s.slice(1).map((d, i) => [s[i], d] as [Disc, Disc]));
	const	source	= pieces.flatMap(([a, b]) => hull(a, b));
	const	out		= curveBoolean(source, [], OP.UNION);
	let		bad = 0, n = 0;
	for (let y = -100; y < 1100; y += 7) {
		for (let x = -100; x < 1100; x += 7, n++) {
			const	q = float2(x + 0.3, y + 0.7);
			if ((curveWinding(q, out) !== 0) !== pieces.some(([a, b]) => inHull(q, a, b)))
				++bad;
		}
	}
	ok(bad <= n * 2e-4, `seed ${seed}: ${pieces.length} hulls, ${bad} of ${n} grid points disagree`);
	ok(segmentsFrom(out).every(s => [0, 0.5, 1].every(t => [s.shape.evaluate(t)].every(p => Math.abs(p.x) < 2000 && Math.abs(p.y) < 2000))), `seed ${seed}: every arc of the result reads back on the drawing`);
}

console.log('arcs');
{
	// two arcs of one circle sharing 10 degrees: one overlap, not a run of touches
	const	c = float2(0, 0), r = 50, at = (deg: number) => c.add(float2.cossin(deg * Math.PI / 180).scale(r));
	const	[a, b] = [[0, 100], [90, 200]].map(([d0, d1]) => segmentsFrom({run: s => { s.Begin?.(at(d0)); arc(s, at(d0), at(d1), r, false); s.End?.(true); }})[0]);
	const	hits = segmentIntersections(a, b);
	ok(hits.length === 1 && hits[0].kind === 'overlap', `same circle, short shared stretch: ${hits.map(h => h.kind)}`);
	ok(hits.length === 1 && Math.abs(hits[0].a[0] - 0.9) < 1e-9 && Math.abs(hits[0].b[1] - 10 / 110) < 1e-9, 'the shared stretch is 90..100 degrees');

	// arcs of two circles cross where the circles do (not a half circle: its end tangents are parallel, and give back its circle only to 1e-8)
	const	round = (deg: number) => float2(60, 0).add(float2.cossin(deg * Math.PI / 180).scale(40));
	const	other = segmentsFrom({run: s => { s.Begin?.(round(100)); arc(s, round(100), round(250), 40, false); s.End?.(true); }})[0];
	const	cross = segmentIntersections(a, other);
	const	x = (60 * 60 + 50 * 50 - 40 * 40) / 120, want = float2(x, Math.sqrt(50 * 50 - x * x));
	ok(cross.length === 1 && cross[0].point.sub(want).len() < 1e-9, `two circles: ${cross.map(h => `${h.point.x},${h.point.y}`)}`);
}
console.log(`${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
