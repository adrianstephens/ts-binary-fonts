import * as fs from 'fs';
import { float2, float2x3 } from '@isopodlabs/maths/vector';
import { ArcParams, putEllipse, type bezier2Curve } from '@isopodlabs/planar';
import { load, Font } from '../dist';
import { SEG, type Segment, lineSegment, bezier2Segment, bezier3Segment, arcSegment, segmentPoint, segmentSplit, segmentSlice, segmentBounds, segmentLength, segmentMonotone, segmentIntersections, segmentsFrom, curveDistance, makeCurve, transformCurve } from '@isopodlabs/planar';

const	PI	= Math.PI;
let		checks = 0, failures = 0;

function ok(cond: boolean, msg: string) {
	++checks;
	if (!cond) {
		++failures;
		console.log('  FAIL', msg);
	}
}
const near = (a: number, b: number, tol: number, msg: string) => ok(Math.abs(a - b) <= tol, `${msg} (${a} vs ${b})`);

// a circular arc, which ArcParams.ellipse rebuilds from its ends and its turn direction
const circleArc = (c: float2, r: number, a0: number, a1: number) =>
	arcSegment(new ArcParams(float2(r, r), 0, a1 > a0, false), c.add(float2.cossin(a0).scale(r)), c.add(float2.cossin(a1).scale(r)));
const segText = (s: Segment) => `seg${s.kind}[${segmentPoint(s, 0).x.toFixed(1)},${segmentPoint(s, 0).y.toFixed(1)} -> ${segmentPoint(s, 1).x.toFixed(1)},${segmentPoint(s, 1).y.toFixed(1)}]`;

//-----------------------------------------------------------------------------
//	segment algebra
//-----------------------------------------------------------------------------

function testSegmentBasics() {
	console.log('segment basics');
	const	line	= lineSegment(float2(0, 0), float2(10, 5));
	near(segmentPoint(line, 0.5).x, 5, 1e-12, 'line midpoint x');
	near(segmentPoint(line, 0.5).y, 2.5, 1e-12, 'line midpoint y');
	near(segmentLength(line), Math.hypot(10, 5), 1e-12, 'line length');

	for (const seg of [line, bezier2Segment(float2(0, 0), float2(3, 8), float2(9, 2)), bezier3Segment(float2(0, 0), float2(2, 9), float2(7, -4), float2(10, 1)), circleArc(float2(0, 0), 5, 0, PI)]) {
		// a split at t and its two pieces agree with the whole
		for (const t of [0.25, 0.5, 0.79]) {
			const	[l, r]	= segmentSplit(seg, t);
			near(segmentPoint(l, 1).sub(segmentPoint(seg, t)).len(), 0, 1e-9, `${segText(seg)} split at ${t} joins`);
			near(segmentPoint(r, 0).sub(segmentPoint(seg, t)).len(), 0, 1e-9, `${segText(seg)} split at ${t} joins`);
			for (const u of [0, 0.3, 1])
				near(segmentPoint(l, u).sub(segmentPoint(seg, u * t)).len(), 0, 1e-9, `${segText(seg)} left piece at ${u}`);
			for (const u of [0, 0.6, 1])
				near(segmentPoint(r, u).sub(segmentPoint(seg, t + u * (1 - t))).len(), 0, 1e-9, `${segText(seg)} right piece at ${u}`);
		}
		// a slice is the same curve over a sub-interval
		for (const [t0, t1] of [[0, 0.4], [0.3, 1], [0.2, 0.8]]) {
			const	slice	= segmentSlice(seg, t0, t1);
			for (const u of [0, 0.37, 1])
				near(segmentPoint(slice, u).sub(segmentPoint(seg, t0 + u * (t1 - t0))).len(), 0, 1e-9, `${segText(seg)} slice [${t0},${t1}] at ${u}`);
			// the bounds contain the slice
			const	b	= segmentBounds(slice);
			for (const u of [0, 0.5, 1]) {
				const	p	= segmentPoint(slice, u);
				ok(p.x >= b.min.x - 1e-9 && p.x <= b.max.x + 1e-9 && p.y >= b.min.y - 1e-9 && p.y <= b.max.y + 1e-9, `${segText(seg)} bounds hold the slice`);
			}
		}
	}

	// arcs stay arcs through a split, and a rounded rectangle's arcs come back as arc segments
	const	ellipse	= segmentsFrom(putEllipse(float2(0, 0), float2(10, 5)));
	ok(ellipse.length === 2 && ellipse.every(s => s.kind === SEG.ARC), 'an ellipse is two arcs');
	const	round	= segmentsFrom({run: sink => { sink.Begin?.(float2(0, 0)); sink.Arc3?.(float2(1, 2), float2(2, 3), float2(4, 3)); sink.End?.(false); }});
	ok(round.length === 1 && round[0].kind === SEG.ARC, 'an Arc3 becomes an arc segment');

	// monotone pieces are each monotone in x and y
	for (const seg of [bezier2Segment(float2(0, 0), float2(-6, 9), float2(10, -3)), bezier3Segment(float2(0, 0), float2(-9, 7), float2(11, 6), float2(2, -8)), circleArc(float2(0, 0), 5, 0, PI)]) {
		const	pieces	= segmentMonotone(seg);
		ok(pieces.length >= 1, 'a segment has at least one monotone piece');
		ok(segmentPoint(pieces[0], 0).sub(segmentPoint(seg, 0)).len() < 1e-9 && segmentPoint(pieces[pieces.length - 1], 1).sub(segmentPoint(seg, 1)).len() < 1e-9,
			`${segText(seg)} monotone pieces span the segment`);
		for (let i = 1; i < pieces.length; i++)
			ok(segmentPoint(pieces[i - 1], 1).sub(segmentPoint(pieces[i], 0)).len() < 1e-9, `${segText(seg)} monotone pieces join`);
		for (const piece of pieces) {
			for (const axis of ['x', 'y'] as const) {
				const	values	= Array.from({length: 21}, (_, i) => segmentPoint(piece, i / 20)[axis]);
				const	ascending	= values.every((v, i) => i === 0 || v >= values[i - 1] - 1e-9);
				const	descending	= values.every((v, i) => i === 0 || v <= values[i - 1] + 1e-9);
				ok(ascending || descending, `${segText(seg)} monotone piece in ${axis} (${values.map(v => v.toFixed(3)).join(',')})`);
			}
		}
	}
}

//-----------------------------------------------------------------------------
//	analytic fixtures
//-----------------------------------------------------------------------------

function testFixtures() {
	console.log('analytic fixtures');

	// two lines crossing at their midpoints
	{
		const	hit	= segmentIntersections(lineSegment(float2(0, 0), float2(1, 1)), lineSegment(float2(0, 1), float2(1, 0)));
		ok(hit.length === 1, `line cross: one hit, got ${hit.length}`);
		near(hit[0].a[0], 0.5, 1e-12, 'line cross parameter');
		near(hit[0].b[0], 0.5, 1e-12, 'line cross parameter');
		near(hit[0].point.sub(float2(0.5, 0.5)).len(), 0, 1e-12, 'line cross point');
		ok(hit[0].kind === 'cross' && !hit[0].atEnd, 'line cross kind');
	}
	// collinear, overlapping over half their length
	{
		const	hit	= segmentIntersections(lineSegment(float2(0, 0), float2(2, 0)), lineSegment(float2(1, 0), float2(3, 0)));
		ok(hit.length === 1 && hit[0].kind === 'overlap', `line overlap: got ${hit.length} ${hit[0]?.kind}`);
		near(hit[0].a[0], 0.5, 1e-12, 'line overlap a start');
		near(hit[0].a[1], 1, 1e-12, 'line overlap a end');
		near(hit[0].b[0], 0, 1e-12, 'line overlap b start');
		near(hit[0].b[1], 0.5, 1e-12, 'line overlap b end');
	}
	// collinear but apart, and parallel but not collinear
	ok(segmentIntersections(lineSegment(float2(0, 0), float2(1, 0)), lineSegment(float2(2, 0), float2(3, 0))).length === 0, 'collinear apart: no hit');
	ok(segmentIntersections(lineSegment(float2(0, 0), float2(1, 0)), lineSegment(float2(0, 1), float2(1, 1))).length === 0, 'parallel apart: no hit');

	// a quadratic crossing a line twice: y = 1 - 6t + 6t^2 vanishes at 1/2 +/- sqrt(3)/6
	{
		const	quad	= bezier2Segment(float2(-1, 1), float2(0, -2), float2(1, 1));
		const	hit		= segmentIntersections(lineSegment(float2(-2, 0), float2(2, 0)), quad);
		ok(hit.length === 2, `quadratic line: two hits, got ${hit.length}`);
		const	want	= [0.5 - Math.sqrt(3) / 6, 0.5 + Math.sqrt(3) / 6];
		hit.forEach((h, i) => {
			near(h.b[0], want[i], 1e-9, `quadratic crossing ${i}`);
			near(h.point.y, 0, 1e-9, `quadratic crossing ${i} on the line`);
			ok(h.kind === 'cross', `quadratic crossing ${i} is a cross`);
		});
	}
	// a cubic crossing a line twice, and one that only touches it
	{
		const	cubic	= bezier3Segment(float2(-1, 1), float2(-0.5, -0.5), float2(0.5, -0.5), float2(1, 1));
		const	hit		= segmentIntersections(lineSegment(float2(-2, 0), float2(2, 0)), cubic, {tol: 1e-9});
		ok(hit.length === 2, `cubic line: two hits, got ${hit.length}`);
		ok(hit.every(h => Math.abs(segmentPoint(cubic, h.b[0]).y) < 1e-7), 'cubic crossings are on the line');

		// this cubic's y is (t-1/2)^2, so it touches y=0 at its midpoint without crossing
		const	touchCubic	= bezier3Segment(float2(-1, 0.25), float2(-1 / 3, -1 / 12), float2(1 / 3, -1 / 12), float2(1, 0.25));
		const	touch		= segmentIntersections(lineSegment(float2(-2, 0), float2(2, 0)), touchCubic, {tol: 1e-9});
		ok(touch.length === 1, `cubic tangency: one hit, got ${touch.length}`);
		ok(touch[0]?.kind === 'touch', `cubic tangency is a touch, got ${touch[0]?.kind}`);
		near(touch[0]?.point.sub(float2(0, 0)).len() ?? 1, 0, 1e-6, 'cubic tangency point');
	}

	// a line tangent to a semicircle, and one crossing it
	{
		const	semi	= circleArc(float2(0, 0), 1, 0, PI);
		const	tangent	= segmentIntersections(lineSegment(float2(-2, 1), float2(2, 1)), semi, {tol: 1e-9});
		ok(tangent.length === 1, `tangent to an arc: one hit, got ${tangent.length}`);
		ok(tangent[0].kind === 'touch', `tangent to an arc is a touch, got ${tangent[0]?.kind}`);
		near(tangent[0].point.sub(float2(0, 1)).len(), 0, 1e-6, 'tangent point');

		const	chord	= segmentIntersections(lineSegment(float2(-2, 0.5), float2(2, 0.5)), semi, {tol: 1e-9});
		ok(chord.length === 2, `chord of an arc: two hits, got ${chord.length}`);
		chord.forEach(h => near(h.point.y, 0.5, 1e-7, 'chord hit on the line'));

		const	across	= segmentIntersections(lineSegment(float2(-2, 0), float2(2, 0)), semi, {tol: 1e-9});
		ok(across.length === 2, `diameter of an arc: two hits, got ${across.length}`);
		ok(across.every(h => h.atEnd), 'diameter hits are at the arc ends');
	}

	// two arcs crossing once
	{
		const	a		= circleArc(float2(0, 0), 1, 0, PI);
		const	b		= circleArc(float2(1, 0), 1, 0, PI);
		const	hit		= segmentIntersections(a, b, {tol: 1e-9});
		ok(hit.length === 1, `arc cross: one hit, got ${hit.length}`);
		near(hit[0].point.sub(float2(0.5, Math.sqrt(3) / 2)).len(), 0, 1e-6, 'arc cross point');
	}
	// identical arcs and identical cubics overlap all the way
	{
		const	arc		= circleArc(float2(0, 0), 1, 0, PI);
		const	hit		= segmentIntersections(arc, arc, {tol: 1e-9});
		ok(hit.length === 1 && hit[0].kind === 'overlap', `arc overlap: got ${hit.length} ${hit[0]?.kind}`);
		near(hit[0].a[0], 0, 1e-9, 'arc overlap start');
		near(hit[0].a[1], 1, 1e-9, 'arc overlap end');

		const	cubic	= bezier3Segment(float2(0, 0), float2(2, 9), float2(7, -4), float2(10, 1));
		const	cv		= segmentIntersections(cubic, cubic, {tol: 1e-9});
		ok(cv.length === 1 && cv[0].kind === 'overlap', `cubic overlap: got ${cv.length} ${cv[0]?.kind}`);
	}
	// segments that are reversed copies of each other still overlap
	{
		const	arc		= circleArc(float2(0, 0), 1, 0, PI);
		const	rv		= circleArc(float2(0, 0), 1, PI, 0);
		ok(segmentIntersections(arc, rv, {tol: 1e-9}).length === 1, 'reversed arc overlaps');
	}
	// a segment and a slice of itself overlap over just that slice
	{
		const	arc		= circleArc(float2(0, 0), 1, 0, PI);
		const	part	= segmentSlice(arc, 0.25, 0.75);
		const	hit		= segmentIntersections(part, arc, {tol: 1e-9});
		ok(hit.length === 1 && hit[0].kind === 'overlap', `arc slice overlap: got ${hit.length} ${hit[0]?.kind}`);
		near(hit[0].a[0], 0, 1e-6, 'arc slice a start');
		near(hit[0].a[1], 1, 1e-6, 'arc slice a end');
		near(hit[0].b[0], 0.25, 1e-6, 'arc slice b start');
		near(hit[0].b[1], 0.75, 1e-6, 'arc slice b end');

		const	cubic	= bezier3Segment(float2(0, 0), float2(2, 9), float2(7, -4), float2(10, 1));
		const	chit	= segmentIntersections(segmentSlice(cubic, 0.4, 0.6), cubic, {tol: 1e-9});
		ok(chit.length === 1 && chit[0].kind === 'overlap', `cubic slice overlap: got ${chit.length} ${chit[0]?.kind}`);
		near(chit[0].b[0], 0.4, 1e-4, 'cubic slice b start');
		near(chit[0].b[1], 0.6, 1e-4, 'cubic slice b end');
	}
	// a crossing found alongside an overlap is parameterised on the whole segment, not on the piece outside the overlap
	{
		const	arc		= circleArc(float2(0, 0), 10, 0, PI);
		const	chord	= bezier3Segment(float2(-20, 0.5), float2(-7, 0.5), float2(7, 0.5), float2(20, 0.5));
		const	hit		= segmentIntersections(arc, chord, {tol: 0.5});
		ok(hit.some(h => h.kind === 'overlap'), `a loose tolerance finds an overlap on the arc (${hit.map(h => h.kind).join(',')})`);
		const	beside	= hit.filter(h => h.kind !== 'overlap');
		ok(beside.length >= 1, `a crossing survives beside an overlap (${hit.map(h => h.kind).join(',')})`);
		for (const h of beside)
			ok(segmentPoint(arc, h.a[0]).sub(h.point).len() <= 0.6, `crossing beside an overlap is parameterised on the arc (${segmentPoint(arc, h.a[0]).sub(h.point).len()})`);
	}
}

//-----------------------------------------------------------------------------
//	brute force cross-check
//-----------------------------------------------------------------------------

function samplePolyline(seg: Segment, n: number) {
	return Array.from({length: n + 1}, (_, i) => segmentPoint(seg, i / n));
}

function distToPolyline(p: float2, pts: float2[]) {
	let	d	= Infinity;
	for (let i = 1; i < pts.length; i++) {
		const	ab	= pts[i].sub(pts[i - 1]), l = ab.lensq();
		const	u	= l ? Math.min(1, Math.max(0, p.sub(pts[i - 1]).dot(ab) / l)) : 0;
		d = Math.min(d, p.sub(pts[i - 1].add(ab.scale(u))).lensq());
	}
	return Math.sqrt(d);
}

// where a comes within thresh of b, as runs of a's parameter
function oracleRuns(a: Segment, b: Segment, thresh: number, n: number) {
	const	ptsB	= samplePolyline(b, n);
	const	runs: {t0: number, t1: number}[] = [];
	let		run: {t0: number, t1: number} | undefined;
	for (let i = 0; i <= n; i++) {
		const	t	= i / n;
		if (distToPolyline(segmentPoint(a, t), ptsB) <= thresh) {
			run = run ? {t0: run.t0, t1: t} : {t0: t, t1: t};
		} else if (run) {
			runs.push(run);
			run = undefined;
		}
	}
	if (run)
		runs.push(run);
	return runs;
}

let	seed = 987654321;
const rand	= () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const rr	= (a: number, b: number) => a + rand() * (b - a);
const rpt	= () => float2(rr(-50, 50), rr(-50, 50));

function randomSegment(kind: number): Segment | undefined {
	if (kind === 0)
		return lineSegment(rpt(), rpt());
	if (kind === 1)
		return bezier2Segment(rpt(), rpt(), rpt());
	if (kind === 2)
		return bezier3Segment(rpt(), rpt(), rpt(), rpt());
	const	c	= rpt(), r = rr(5, 40), a0 = rr(0, 2 * PI), s = rr(0.4, 2 * PI - 0.4);
	const	at	= (ang: number) => c.add(float2.cossin(ang).scale(r));
	const	params	= ArcParams.make1off(at(a0), at(a0 + s / 2), at(a0 + s));
	return isFinite(params.radii.x) && isFinite(params.radii.y) ? arcSegment(params, at(a0), at(a0 + s)) : undefined;
}

function testRandom() {
	console.log('random cross-check');
	const	TOL		= 1e-7;
	const	THRESH	= 1e-3;
	const	N		= 400;
	let		pairs = 0, hits = 0;
	for (let trial = 0; trial < 400; trial++) {
		const	a	= randomSegment(trial % 4), b = randomSegment((trial * 3 + 1) % 4);
		if (!a || !b)
			continue;
		++pairs;
		const	got	= segmentIntersections(a, b, {tol: TOL});
		hits += got.length;

		// every hit is near both segments, and its parameters are in range
		for (const h of got) {
			ok(h.a[0] >= -1e-9 && h.a[0] <= 1 + 1e-9 && h.b[0] >= -1e-9 && h.b[0] <= 1 + 1e-9, `${segText(a)} x ${segText(b)} hit parameters in range`);
			ok(segmentPoint(a, h.a[0]).sub(h.point).len() <= 4 * THRESH && segmentPoint(b, h.b[0]).sub(h.point).len() <= 4 * THRESH,
				`${segText(a)} x ${segText(b)} hit ${h.kind} is near both (${segmentPoint(a, h.a[0]).sub(h.point).len()}, ${segmentPoint(b, h.b[0]).sub(h.point).len()})`);
		}

		// every stretch of a that comes near b has a hit within it
		const	runs	= oracleRuns(a, b, THRESH, N);
		for (const run of runs) {
			if (run.t1 - run.t0 <= 1 / N)
				continue;				// a single sample: a near miss or a tangency, not a stretch
			const	covered	= got.some(h => h.a[0] >= run.t0 - 3 / N && h.a[0] <= run.t1 + 3 / N);
			ok(covered, `${segText(a)} x ${segText(b)} run [${run.t0.toFixed(3)},${run.t1.toFixed(3)}] has a hit (got ${got.map(h => h.a[0].toFixed(3)).join(',')})`);
		}

		// an overlap really does run along b, all the way across the stretch it claims
		const	ptsB	= samplePolyline(b, N);
		for (const h of got.filter(h => h.kind === 'overlap')) {
			for (let k = 0; k <= 8; k++) {
				const	t	= h.a[0] + (h.a[1] - h.a[0]) * k / 8;
				ok(distToPolyline(segmentPoint(a, t), ptsB) <= 4 * THRESH, `${segText(a)} x ${segText(b)} overlap stays near b at ${t.toFixed(3)}`);
			}
		}
	}
	console.log(`  ${pairs} random pairs, ${hits} hits`);
}

//-----------------------------------------------------------------------------
//	real glyphs
//-----------------------------------------------------------------------------

// a glyph's own outline, intersected with itself: the hits must land on the outline, cross-checked against the package's
// own distance-to-curve, and every pair must be symmetric in its two arguments
function testGlyphs() {
	console.log('font glyphs');
	for (const path of ['test/ALGER.TTF', '/System/Library/Fonts/Supplemental/STIXGeneral.otf']) {
		if (!fs.existsSync(path))
			continue;
		const	font	= load(fs.readFileSync(path));
		if (!(font instanceof Font))
			continue;
		let		pairs = 0, hits = 0, glyphs = 0;
		for (const id of [...Array(font.numGlyphs()).keys()].filter(i => font.getGlyph(i)?.curve?.length).slice(0, 8)) {
			const	curve	= font.getGlyph(id)?.curve;
			if (!curve)
				continue;
			const	segs	= segmentsFrom(curve);
			const	scale	= Math.max(1, float2.extent.from(curve.map(v => float2(v.x, v.y))).size().len());
			++glyphs;
			for (let i = 0; i < segs.length; i++) {
				for (let j = i + 1; j < segs.length; j++) {
					if (!segmentBounds(segs[i]).overlaps(segmentBounds(segs[j])))
						continue;
					++pairs;
					const	got	= segmentIntersections(segs[i], segs[j]);
					hits += got.length;
					for (const h of got) {
						const	dist	= Math.abs(curveDistance(h.point, curve as bezier2Curve));
						ok(dist <= 1e-4 * scale,
							`${path} glyph ${id} hit ${h.kind} at ${h.point.x.toFixed(2)},${h.point.y.toFixed(2)} is on the outline (${dist})`);
						const	back	= segmentIntersections(segs[j], segs[i]);
						ok(back.some(b => b.point.sub(h.point).len() <= 1e-6 * scale && b.kind === h.kind), `${path} glyph ${id} hit is symmetric`);
					}
				}
			}
		}
		console.log(`  ${path}: ${glyphs} glyphs, ${pairs} pairs, ${hits} hits`);
	}
}

// an arc's distance to a point is the true nearest distance, checked against dense sampling of a rotated ellipse
function testArcDistance() {
	console.log('arc distance');
	const	m		= float2.rotate(0.7).matmul(float2.scale(float2(30, 10)));
	const	arcs	= segmentsFrom(transformCurve(makeCurve(putEllipse(float2(0, 0), float2(30, 10))), float2x3(m.x, m.y, float2(5, -3))));
	ok(arcs.length === 2 && arcs.every(s => s.kind === SEG.ARC), 'a transformed ellipse is two arcs');
	for (const seg of arcs) {
		if (seg.kind !== SEG.ARC)
			continue;
		for (let i = 0; i < 200; i++) {
			const	p	= float2(rr(-60, 60), rr(-60, 60));
			let		want	= Infinity;
			for (let k = 0; k <= 2000; k++)
				want = Math.min(want, segmentPoint(seg, k / 2000).sub(p).len());
			ok(Math.sqrt(seg.shape.distanceSq(p)) <= want + 1e-6, `arc distance to ${p.x.toFixed(1)},${p.y.toFixed(1)} (${Math.sqrt(seg.shape.distanceSq(p))} vs ${want})`);
		}
	}
}

console.log('curve intersection');
testSegmentBasics();
testFixtures();
testArcDistance();
testRandom();
testGlyphs();
console.log(`${checks} checks, ${failures} failures`);
if (failures)
	process.exit(1);
