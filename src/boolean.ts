import { float2, float2x3, lerp, mid, normalise } from '@isopodlabs/maths/vector';
import { bezier2, bezier3, bezierClosest, bezierDistanceSq, crossesRay, line2 } from '@isopodlabs/maths/geometry';
import { ArcParams, ArcShape, CurveSource, CurveSink, curveVertex, parseCurve, curveMaker, bezierWinding } from './curves.js';

//-----------------------------------------------------------------------------
//	segments
//-----------------------------------------------------------------------------

export const SEG = {
	LINE:	0,
	BEZ2:	1,
	BEZ3:	2,
	ARC:	3,
} as const;

export interface LineSegment		{kind: typeof SEG.LINE,	shape: line2}
export interface Bezier2Segment		{kind: typeof SEG.BEZ2,	shape: bezier2<float2>}
export interface Bezier3Segment		{kind: typeof SEG.BEZ3,	shape: bezier3<float2>}
export interface ArcSegment			{kind: typeof SEG.ARC,	shape: ArcShape}
export type Segment = LineSegment | Bezier2Segment | Bezier3Segment | ArcSegment;

export const lineSegment	= (p0: float2, p1: float2) : LineSegment => ({kind: SEG.LINE, shape: new line2(p0, p1)});
export const bezier2Segment	= (p0: float2, c: float2, p1: float2) : Bezier2Segment => ({kind: SEG.BEZ2, shape: new bezier2(p0, c, p1)});
export const bezier3Segment	= (p0: float2, c1: float2, c2: float2, p1: float2) : Bezier3Segment => ({kind: SEG.BEZ3, shape: new bezier3(p0, c1, c2, p1)});
export function arcSegment(params: ArcParams, p0: float2, p1: float2): ArcSegment {
	return {kind: SEG.ARC, shape: params.ArcShape(p0, p1)};
}
/** An arc of a circle, from angle theta0 round by sweep (anticlockwise if positive), made exactly: an arc made from its
 *  ends or control points has its circle solved for, which near a half circle is out by 1e-8 of the radius */
export function circleArcSegment(centre: float2, radius: number, theta0: number, sweep: number): ArcSegment {
	return {kind: SEG.ARC, shape: new ArcShape(
		float2x3(float2(radius, 0), float2(0, radius), centre),
		float2x3(float2(1 / radius, 0), float2(0, 1 / radius), centre.scale(-1 / radius)),
		theta0, sweep,
	)};
}

/** What curveBoolean takes: a path's vertices or any CurveSource, or its segments as they are */
export type Operand = CurveSource | curveVertex[] | Segment[];
const isSegments = (source: Operand): source is Segment[] => Array.isArray(source) && source.length > 0 && 'kind' in source[0];

/** A curve or path source as intersection segments, arcs kept as arcs rather than lowered to cubics. */
export function segmentsFrom(source: Operand): Segment[] {
	if (isSegments(source))
		return source;
	const	out: Segment[] = [];
	(Array.isArray(source) ? parseCurve(source) : source).run({
		Line:		(a, b)			=> out.push(lineSegment(a, b)),
		Bezier2:	(a, b, c)		=> out.push(bezier2Segment(a, b, c)),
		Bezier3:	(a, b, c, d)	=> out.push(bezier3Segment(a, b, c, d)),
		Arc:		(a, b, c, d)	=> out.push(arcSegment(ArcParams.make2off(a, b, c, d), a, d)),
		Arc3:		(a, b, c)		=> out.push(arcSegment(ArcParams.make1off(a, b, c), a, c)),
	});
	return out;
}

export function segmentPoint(seg: Segment, t: number): float2 {
	return seg.shape.evaluate(t);
}

export function segmentTangent(seg: Segment, t: number): float2 {
	return seg.shape.tangent(t);
}

export function segmentSplit(seg: Segment, t: number): [Segment, Segment] {
	switch (seg.kind) {
		case SEG.LINE: {
			const	c	= lerp(seg.shape.p0, seg.shape.p1, t);
			return [lineSegment(seg.shape.p0, c), lineSegment(c, seg.shape.p1)];
		}
		case SEG.BEZ2: {
			const	[p0, a, c, b, p1] = seg.shape.splitAt(t).control;
			return [bezier2Segment(p0, a, c), bezier2Segment(c, b, p1)];
		}
		case SEG.BEZ3: {
			const	[p0, a, b, c, d, e, p1] = seg.shape.splitAt(t).control;
			return [bezier3Segment(p0, a, b, c), bezier3Segment(c, d, e, p1)];
		}
		case SEG.ARC: {
			const	[a, b] = seg.shape.split(t);
			return [{kind: SEG.ARC, shape: a}, {kind: SEG.ARC, shape: b}];
		}
	}
}

/** The part of a segment between two of its parameters, as a segment parameterised over [0,1] again. */
export function segmentSlice(seg: Segment, t0: number, t1: number): Segment {
	const	base	= t0 > 0 ? segmentSplit(seg, t0)[1] : seg;
	return t1 >= 1 ? base : segmentSplit(base, (t1 - t0) / (1 - t0))[0];
}

/** The same segment run the other way. */
export function segmentReverse(seg: Segment): Segment {
	switch (seg.kind) {
		case SEG.LINE:	return lineSegment(seg.shape.p1, seg.shape.p0);
		case SEG.BEZ2:	return bezier2Segment(seg.shape.c2, seg.shape.c1, seg.shape.c0);
		case SEG.BEZ3:	return bezier3Segment(seg.shape.c3, seg.shape.c2, seg.shape.c1, seg.shape.c0);
		case SEG.ARC:	return {kind: SEG.ARC, shape: new ArcShape(seg.shape.frame, seg.shape.iframe, seg.shape.theta0 + seg.shape.sweep, -seg.shape.sweep)};
	}
}

export function segmentBounds(seg: Segment): float2.extent {
	switch (seg.kind) {
		case SEG.LINE:	return float2.extent.from([seg.shape.p0, seg.shape.p1]);
		case SEG.BEZ2:	return float2.extent.from([seg.shape.c0, seg.shape.c1, seg.shape.c2]);
		case SEG.BEZ3:	return float2.extent.from([seg.shape.c0, seg.shape.c1, seg.shape.c2, seg.shape.c3]);
		case SEG.ARC:	return arcBounds(seg);
	}
}

// the control polygon, which bounds a bezier's length above; good enough to turn a geometric tolerance into a slack
export function segmentLength(seg: Segment): number {
	switch (seg.kind) {
		case SEG.LINE:	return seg.shape.p0.sub(seg.shape.p1).len();
		case SEG.BEZ2:	return seg.shape.c0.sub(seg.shape.c1).len() + seg.shape.c1.sub(seg.shape.c2).len();
		case SEG.BEZ3:	return seg.shape.c0.sub(seg.shape.c1).len() + seg.shape.c1.sub(seg.shape.c2).len() + seg.shape.c2.sub(seg.shape.c3).len();
		case SEG.ARC:	return Math.abs(seg.shape.sweep) * Math.max(seg.shape.frame.x.len(), seg.shape.frame.y.len());
	}
}

function arcBounds(seg: ArcSegment): float2.extent {
	const	ext	= new float2.extent();
	const	add	= (theta: number) => {
		const	t	= seg.shape.param(theta);
		if (t !== undefined)
			ext.add(segmentPoint(seg, t));
	};
	ext.add(segmentPoint(seg, 0));
	ext.add(segmentPoint(seg, 1));
	// x and y turn where their derivative vanishes, at the angle of the frame column that drives them
	add(Math.atan2(seg.shape.frame.y.x, seg.shape.frame.x.x));
	add(Math.atan2(seg.shape.frame.y.x, seg.shape.frame.x.x) + Math.PI);
	add(Math.atan2(seg.shape.frame.y.y, seg.shape.frame.x.y));
	add(Math.atan2(seg.shape.frame.y.y, seg.shape.frame.x.y) + Math.PI);
	return ext;
}

//-----------------------------------------------------------------------------
//	monotone pieces
//-----------------------------------------------------------------------------

const EPS_T	= 1e-9;

// the parameters at which a segment's x or y derivative vanishes, so between them it is monotone in both
function monotoneBreaks(seg: Segment): number[] {
	const	out: number[] = [];
	if (seg.kind === SEG.ARC) {
		for (const theta of [Math.atan2(seg.shape.frame.y.x, seg.shape.frame.x.x), Math.atan2(seg.shape.frame.y.y, seg.shape.frame.x.y)])
			for (const a of [theta, theta + Math.PI]) {
				const	t	= seg.shape.param(a);
				if (t !== undefined && t > EPS_T && t < 1 - EPS_T)
					out.push(t);
			}
		return out;
	}
	if (seg.kind === SEG.LINE)
		return out;
	const	deriv	= seg.shape.spline().deriv();
	for (const c of ['x', 'y'] as const)
		for (const t of deriv.map(v => v[c]).realRoots())
			if (t > EPS_T && t < 1 - EPS_T)
				out.push(t);
	return out;
}

/** The pieces of a segment over which x and y are each monotone, which a sweep over y can order. */
export function segmentMonotone(seg: Segment): Segment[] {
	const	breaks	= monotoneBreaks(seg).sort((a, b) => a - b).filter((t, i, all) => i === 0 || t - all[i - 1] > EPS_T);
	if (!breaks.length)
		return [seg];
	const	out: Segment[] = [];
	let		rest = seg, done = 0;
	for (const t of breaks) {
		const	[a, b]	= segmentSplit(rest, (t - done) / (1 - done));
		out.push(a);
		rest = b;
		done = t;
	}
	out.push(rest);
	return out;
}

//-----------------------------------------------------------------------------
//	intersections
//-----------------------------------------------------------------------------

export type HitKind = 'cross' | 'touch' | 'overlap';

export interface Intersection {
	a:			[number, number];	// the parameter interval of the hit on the first segment, a point where both are equal
	b:			[number, number];	// as for `a`, on the second
	point:		float2;
	kind:		HitKind;			// a transversal crossing, a tangency, or a stretch the two share
	atEnd:		boolean;			// the hit is at an endpoint of one or other segment
}

export interface IntersectOptions {
	tol?:		number;		// how far apart points may be and still count as one hit; default 1e-9 of the coordinates' scale
	maxDepth?:	number;		// subdivision depth for the curve-curve search
	overlap?:	boolean;	// whether to look for a stretch the two segments share; default true
}

// a hit before it is classified and verified
interface RawHit {a: [number, number], b: [number, number], point: float2, overlap?: boolean}

const slack		= (seg: Segment, tol: number) => tol / Math.max(segmentLength(seg), tol);
const clamp01	= (v: number) => Math.min(1, Math.max(0, v));
const swapHit	= (h: RawHit): RawHit => ({a: h.b, b: h.a, point: h.point, overlap: h.overlap});
const size		= (seg: Segment) => segmentBounds(seg).size().len();
const residual	= (a: Segment, b: Segment, h: RawHit) => segmentPoint(a, h.a[0]).sub(segmentPoint(b, h.b[0])).len();

function extentScale(a: Segment, b: Segment) {
	const	ext	= segmentBounds(a);
	ext.combine(segmentBounds(b));
	return Math.max(1, ext.size().len(), ext.max.abs().len());
}

function overlaps(x: float2.extent, y: float2.extent, tol: number) {
	return x.min.x <= y.max.x + tol && x.max.x >= y.min.x - tol && x.min.y <= y.max.y + tol && x.max.y >= y.min.y - tol;
}

/**
 * Where two segments meet: every parameter pair within `tol` of each other, each classified as a crossing, a tangency or
 * an overlap, with its residual checked. Segments of every kind (line, quadratic, cubic, arc) may be mixed freely and
 * the coordinates are taken as they are, with no assumption that they lie on a grid.
 */
export function segmentIntersections(a: Segment, b: Segment, options: IntersectOptions = {}): Intersection[] {
	const	scale	= extentScale(a, b);
	const	tol		= options.tol ?? 1e-9 * scale;
	if (a.kind === SEG.LINE && b.kind === SEG.LINE)
		return tidy(lineLine(a, b, tol), a, b, tol);
	const	arcs	= a.kind === SEG.ARC && b.kind === SEG.ARC ? arcArc(a, b, tol) ?? circleCircle(a, b, tol) : undefined;
	if (arcs)
		return tidy([...arcs, ...endsOn(a, b, tol), ...endsOn(b, a, tol).map(swapHit)], a, b, tol);

	// a shared stretch is found before subdivision, which would otherwise explore it as a continuum of crossings. Its
	// test loosens the caller's tolerance to the coordinates' own scale, since two segments that share their geometry
	// still read as a rounding error apart wherever that geometry is solved for numerically
	const	ov	= options.overlap === false ? undefined : findOverlap(a, b, Math.max(tol, 1e-6 * scale));
	const	raw: RawHit[] = ov ? [ov] : [];
	for (const [t0, t1] of ov ? outside(ov.a) : [[0, 1] as [number, number]])
		raw.push(...pairIntersections(segmentSlice(a, t0, t1), b, tol, options.maxDepth ?? 64).map(h => liftA(h, t0, t1)));
	return tidy([...raw, ...endsOn(a, b, tol), ...endsOn(b, a, tol).map(swapHit)], a, b, tol);
}

// where an end of b lies on a: at a tangency (a line touching an arc at its end) the solvers decide by rounding whether
// there is a hit, and a missed one leaves a with no vertex where b's boundary leaves it
function endsOn(a: Segment, b: Segment, tol: number): RawHit[] {
	return ([0, 1] as const).flatMap(t => {
		const	p	= segmentPoint(b, t);
		return onSegment(a, p, tol) ? [{a: [closestParamOn(a, p), closestParamOn(a, p)] as [number, number], b: [t, t] as [number, number], point: p}] : [];
	});
}

// a hit found on a sub-segment is parameterised by that sub-segment, so its parameters are lifted onto the one it came from
const liftA	= (h: RawHit, t0: number, t1: number): RawHit => ({...h, a: [t0 + h.a[0] * (t1 - t0), t0 + h.a[1] * (t1 - t0)]});

function pairIntersections(a: Segment, b: Segment, tol: number, maxDepth: number): RawHit[] {
	if (a.kind === SEG.LINE && b.kind === SEG.LINE)
		return lineLine(a, b, tol);
	if (a.kind === SEG.LINE)
		return lineCurve(a.shape, b, tol);
	if (b.kind === SEG.LINE)
		return lineCurve(b.shape, a, tol).map(swapHit);
	return crossings(a, b, tol, maxDepth);
}

function outside([lo, hi]: [number, number]): [number, number][] {
	const	out: [number, number][] = [];
	if (lo > EPS_T)
		out.push([0, lo]);
	if (hi < 1 - EPS_T)
		out.push([hi, 1]);
	return out;
}

//-----------------------------------------------------------------------------
//	lines
//-----------------------------------------------------------------------------

function lineLine(p: LineSegment, q: LineSegment, tol: number): RawHit[] {
	const	d1	= p.shape.dir(), d2 = q.shape.dir();
	const	l1	= d1.len(), l2 = d2.len();
	if (l1 <= tol || l2 <= tol)
		return [];
	const	off	= q.shape.p0.sub(p.shape.p0);
	const	den	= d1.cross(d2);
	if (Math.abs(den) > 1e-12 * l1 * l2) {
		const	t	= off.cross(d2) / den, u = off.cross(d1) / den;
		const	st	= slack(p, tol), su = slack(q, tol);
		return t >= -st && t <= 1 + st && u >= -su && u <= 1 + su
			? [{a: [t, t], b: [u, u], point: p.shape.evaluate(t)}]
			: [];
	}
	// parallel, so they meet only where they are the same line
	if (Math.abs(off.cross(d1)) > tol * l1 || Math.abs(q.shape.p1.sub(p.shape.p0).cross(d1)) > tol * l1)
		return [];
	const	at	= (pt: float2) => pt.sub(p.shape.p0).dot(d1) / (l1 * l1);
	const	bt	= (pt: float2) => pt.sub(q.shape.p0).dot(d2) / (l2 * l2);
	const	t0	= at(q.shape.p0), t1 = at(q.shape.p1);
	const	lo	= Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
	if (hi < lo - slack(p, tol))
		return [];
	const	u	= [bt(p.shape.evaluate(lo)), bt(p.shape.evaluate(hi))].sort((x, y) => x - y);
	return [{a: [lo, hi], b: [u[0], u[1]], point: p.shape.evaluate(lo), overlap: (hi - lo) * l1 > tol}];
}

function lineCurve(line: line2, other: Segment, tol: number): RawHit[] {
	switch (other.kind) {
		case SEG.BEZ2:
		case SEG.BEZ3:	return lineBezier(line, other, tol);
		case SEG.ARC:	return lineArc(line, other, tol);
		default:		return [];
	}
}

// the bezier meets the line where the cross product of the two vanishes: a polynomial in the bezier's parameter
function lineBezier(line: line2, bez: Bezier2Segment | Bezier3Segment, tol: number): RawHit[] {
	const	d	= line.dir();
	if (d.lensq() === 0)
		return [];
	const	f	= bez.shape.spline().sub(line.p0).map(v => v.cross(d));
	const	st	= slack(bez, tol), sl = tol / Math.max(line.len(), tol);
	const	out: RawHit[] = [];
	for (const t of f.realRoots()) {
		if (t < -st || t > 1 + st)
			continue;
		const	tc		= clamp01(t);
		const	point	= segmentPoint(bez, tc);
		const	u		= point.sub(line.p0).dot(d) / d.lensq();
		if (u >= -sl && u <= 1 + sl)
			out.push({a: [clamp01(u), clamp01(u)], b: [tc, tc], point});
	}
	return out;
}

function lineArc(line: line2, arc: ArcSegment, tol: number): RawHit[] {
	const	d		= line.dir();
	const	ei		= arc.shape.iframe;
	const	o		= ei.mulPos(line.p0);
	const	dd		= ei.mulDir(d);
	const	A		= dd.lensq(), B = o.dot(dd), C = o.lensq() - 1;
	const	discr	= B * B - A * C;
	if (!(A > 0) || discr < 0)
		return [];
	const	sq		= Math.sqrt(discr);
	const	sl		= tol / Math.max(line.len(), tol);
	const	out: RawHit[] = [];
	for (const u of [(-B - sq) / A, (-B + sq) / A]) {
		if (u < -sl || u > 1 + sl)
			continue;
		const	uc		= clamp01(u);
		const	t		= arc.shape.param(ei.mulPos(line.evaluate(uc)).atan2());
		if (t !== undefined)
			out.push({a: [uc, uc], b: [t, t], point: line.evaluate(uc)});
	}
	return out;
}

// arcs of one ellipse meet where their angle ranges do, which can be two stretches; sampling misses a short shared stretch
// and subdivision then finds it as a continuum of hits. Undefined if the ellipses differ
function arcArc(a: ArcSegment, b: ArcSegment, tol: number): RawHit[] | undefined {
	const	m		= a.shape.iframe.mulAffine(b.shape.frame);
	const	radius	= Math.max(a.shape.frame.x.len(), a.shape.frame.y.len()), near = tol / radius;
	if (Math.abs(m.x.len() - 1) > near || Math.abs(m.y.len() - 1) > near || Math.abs(m.x.dot(m.y)) > near || m.z.len() > near)
		return undefined;
	// both as anticlockwise ranges of b's angles in a's unit circle: a starting at sa, b at sa + d
	const	tau		= 2 * Math.PI;
	const	turn	= Math.sign(m.x.cross(m.y)), sweepB = turn * b.shape.sweep;
	const	sa		= a.shape.sweep > 0 ? a.shape.theta0 : a.shape.theta0 + a.shape.sweep, la = Math.abs(a.shape.sweep);
	const	sb		= Math.atan2(m.x.y, m.x.x) + turn * b.shape.theta0 + Math.min(sweepB, 0), lb = Math.abs(sweepB);
	const	d		= ((sb - sa) % tau + tau) % tau;
	const	ta		= (x: number) => a.shape.sweep > 0 ? x / la : 1 - x / la;
	const	tb		= (y: number) => sweepB > 0 ? y / lb : 1 - y / lb;
	const	out: RawHit[] = [];
	for (const off of [d, d - tau]) {
		const	lo	= Math.max(0, off), hi = Math.min(la, off + lb);
		if (hi < lo - near)
			continue;
		const	ah	= [ta(lo), ta(hi)].sort((p, q) => p - q) as [number, number];
		const	bh	= [tb(lo - off), tb(hi - off)].sort((p, q) => p - q) as [number, number];
		out.push({a: ah, b: bh, point: segmentPoint(a, ah[0]), overlap: (hi - lo) * radius > tol});
	}
	return out;
}

// the parameter of a point on an arc, or of the end it is within tol of when rounding puts it just past
function arcParam(seg: ArcSegment, p: float2, tol: number) {
	const	t	= seg.shape.param(seg.shape.iframe.mulPos(p).atan2());
	return t ?? ([0, 1].find(e => segmentPoint(seg, e).sub(p).len() <= tol));
}

// arcs of two different circles meet where the circles do, at most twice. Undefined unless both are circles
function circleCircle(a: ArcSegment, b: ArcSegment, tol: number): RawHit[] | undefined {
	const	circle	= (f: ArcSegment['shape']['frame']) => Math.abs(f.x.len() - f.y.len()) <= 1e-9 * f.x.len() && Math.abs(f.x.dot(f.y)) <= 1e-9 * f.x.lensq();
	if (!circle(a.shape.frame) || !circle(b.shape.frame))
		return undefined;
	const	ca	= a.shape.frame.z, cb = b.shape.frame.z, ra = a.shape.frame.x.len(), rb = b.shape.frame.x.len();
	const	d	= cb.sub(ca), len = d.len();
	if (len > ra + rb + tol || len < Math.abs(ra - rb) - tol || len === 0)
		return [];
	const	u	= d.scale(1 / len), x = (len * len + ra * ra - rb * rb) / (2 * len), h = Math.sqrt(Math.max(0, ra * ra - x * x));
	const	at	= ca.add(u.scale(x));
	return (h <= tol ? [at] : [at.add(u.perp().scale(h)), at.sub(u.perp().scale(h))]).flatMap(p => {
		const	ta	= arcParam(a, p, tol), tb = arcParam(b, p, tol);
		return ta === undefined || tb === undefined ? [] : [{a: [ta, ta] as [number, number], b: [tb, tb] as [number, number], point: p}];
	});
}

//-----------------------------------------------------------------------------
//	curves
//-----------------------------------------------------------------------------

interface Piece {seg: Segment, t0: number, t1: number}

// a bracket of the intersection, by subdividing whichever piece is larger until both are within tol; the bracket then
// seeds a Gauss-Newton solve on the original segments, which also copes with the rank-deficient tangency case
function crossings(a: Segment, b: Segment, tol: number, maxDepth: number): RawHit[] {
	const	out: RawHit[] = [];
	let		budget	= 1 << 16;

	function recurse(pa: Piece, pb: Piece, depth: number) {
		if (budget <= 0 || !overlaps(segmentBounds(pa.seg), segmentBounds(pb.seg), tol))
			return;
		--budget;
		if (depth >= maxDepth || (size(pa.seg) <= tol && size(pb.seg) <= tol)) {
			const	hit	= refine(a, b, pa, pb, tol);
			if (hit)
				out.push(hit);
			return;
		}
		if (size(pa.seg) >= size(pb.seg)) {
			const	[l, r] = segmentSplit(pa.seg, 0.5), m = (pa.t0 + pa.t1) / 2;
			recurse({seg: l, t0: pa.t0, t1: m}, pb, depth + 1);
			recurse({seg: r, t0: m, t1: pa.t1}, pb, depth + 1);
		} else {
			const	[l, r] = segmentSplit(pb.seg, 0.5), m = (pb.t0 + pb.t1) / 2;
			recurse(pa, {seg: l, t0: pb.t0, t1: m}, depth + 1);
			recurse(pa, {seg: r, t0: m, t1: pb.t1}, depth + 1);
		}
	}

	recurse({seg: a, t0: 0, t1: 1}, {seg: b, t0: 0, t1: 1}, 0);
	return out;
}

function refine(a: Segment, b: Segment, pa: Piece, pb: Piece, tol: number): RawHit | undefined {
	let		ta		= (pa.t0 + pa.t1) / 2, tb = (pb.t0 + pb.t1) / 2;
	let		best	= {ta, tb, d: segmentPoint(a, ta).sub(segmentPoint(b, tb)).lensq()};
	for (let i = 0; i < 24 && best.d > tol * tol; i++) {
		const	r	= segmentPoint(a, ta).sub(segmentPoint(b, tb));
		const	da	= segmentTangent(a, ta), db = segmentTangent(b, tb);
		const	a11	= da.lensq(), a12 = -da.dot(db), a22 = db.lensq();
		const	b1	= -da.dot(r), b2 = db.dot(r);
		const	det	= a11 * a22 - a12 * a12;
		const	[sta, stb] = Math.abs(det) > 1e-12 * Math.max(a11 * a22, 1e-30)
			? [(b1 * a22 - b2 * a12) / det, (a11 * b2 - a12 * b1) / det]
			: [b1 / (a11 || 1), b2 / (a22 || 1)];
		ta	= Math.min(pa.t1, Math.max(pa.t0, ta + sta));
		tb	= Math.min(pb.t1, Math.max(pb.t0, tb + stb));
		const	d	= segmentPoint(a, ta).sub(segmentPoint(b, tb)).lensq();
		if (d < best.d)
			best = {ta, tb, d};
	}
	return best.d <= tol * tol
		? {a: [best.ta, best.ta], b: [best.tb, best.tb], point: mid(segmentPoint(a, best.ta), segmentPoint(b, best.tb))}
		: undefined;
}

//-----------------------------------------------------------------------------
//	overlap
//-----------------------------------------------------------------------------

function onSegment(seg: Segment, p: float2, tol: number) {
	switch (seg.kind) {
		case SEG.LINE:	return seg.shape.distanceSq(p) <= tol * tol;
		case SEG.BEZ2:
		case SEG.BEZ3:	return bezierDistanceSq(p, seg.shape) <= tol * tol;
		case SEG.ARC:	return seg.shape.distanceSq(p) <= tol * tol;
	}
}

function closestParamOn(seg: Segment, p: float2): number {
	switch (seg.kind) {
		case SEG.LINE: {
			const	d	= seg.shape.dir();
			return clamp01(p.sub(seg.shape.p0).dot(d) / (d.lensq() || 1));
		}
		case SEG.BEZ2:
		case SEG.BEZ3:	return bezierClosest(p, seg.shape).t;
		case SEG.ARC:	return seg.shape.param(seg.shape.iframe.mulPos(p).atan2()) ?? 0;
	}
}

// whether the two segments run together over a stretch, found by walking one and seeing where it lies on the other: a
// single sample on is a tangency, not an overlap, and the ends of a run are bisected down to the tolerance
function findOverlap(a: Segment, b: Segment, tol: number): RawHit | undefined {
	const	SAMPLES	= 32;
	const	bounds	= segmentBounds(b);
	const	on		= Array.from({length: SAMPLES + 1}, (_, i) => {
		const	p	= segmentPoint(a, i / SAMPLES);
		return p.x >= bounds.min.x - tol && p.x <= bounds.max.x + tol && p.y >= bounds.min.y - tol && p.y <= bounds.max.y + tol
			&& onSegment(b, p, tol);
	});
	let		start = -1, bestStart = -1, bestLen = 0;
	for (let i = 0; i <= SAMPLES; i++) {
		if (on[i]) {
			if (start < 0)
				start = i;
		} else {
			if (start >= 0 && i - start > bestLen) {
				bestStart	= start;
				bestLen		= i - start;
			}
			start = -1;
		}
	}
	if (start >= 0 && SAMPLES + 1 - start > bestLen) {
		bestStart	= start;
		bestLen		= SAMPLES + 1 - start;
	}
	if (bestLen < 2)
		return;

	const	edge	= (tOff: number, tOn: number) => {
		for (let k = 0; k < 48; k++) {
			const	m	= (tOff + tOn) / 2;
			if (onSegment(b, segmentPoint(a, m), tol))
				tOn = m;
			else
				tOff = m;
		}
		return tOn;
	};
	const	lo	= bestStart === 0 ? 0 : edge((bestStart - 1) / SAMPLES, bestStart / SAMPLES);
	const	hi	= bestStart + bestLen - 1 === SAMPLES ? 1 : edge((bestStart + bestLen) / SAMPLES, (bestStart + bestLen - 1) / SAMPLES);
	// where it lies on b along the run: a tangency's nearest point turns back on itself, running together does not
	const	us	= Array.from({length: 9}, (_, k) => closestParamOn(b, segmentPoint(a, lo + (hi - lo) * k / 8)));
	const	oneWay	= (down: boolean) => us.every((u, k) => k === 0 || (down ? u <= us[k - 1] + 1e-4 : u >= us[k - 1] - 1e-4));
	if (!oneWay(false) && !oneWay(true))
		return;
	const	p0	= segmentPoint(a, lo), p1 = segmentPoint(a, hi);
	return {a: [lo, hi], b: [Math.min(...us), Math.max(...us)], point: mid(p0, p1), overlap: p0.sub(p1).len() > tol};
}

//-----------------------------------------------------------------------------
//	tidy
//-----------------------------------------------------------------------------

function classify(h: RawHit, a: Segment, b: Segment, epsA: number, epsB: number): Intersection {
	const	ta		= segmentTangent(a, h.a[0]), tb = segmentTangent(b, h.b[0]);
	const	parallel	= Math.abs(ta.cross(tb)) <= 1e-9 * ta.len() * tb.len();
	let		crossing	= !parallel;
	if (parallel) {
		// parallel tangents are a touch, unless the curve swaps sides across the hit. A unit normal and a step long
		// enough for the second-order term to show keep the sign from being decided by rounding error alone
		const	n	= normalise(tb.perp());
		const	q0	= segmentPoint(a, Math.max(0, h.a[0] - 1e-2));
		const	q1	= segmentPoint(a, Math.min(1, h.a[0] + 1e-2));
		const	s0	= q0.sub(h.point).dot(n), s1 = q1.sub(h.point).dot(n);
		crossing = s0 * s1 < 0 && Math.min(Math.abs(s0), Math.abs(s1)) > 1e-9 * q1.sub(q0).len();
	}
	return {
		a: h.a,
		b: h.b,
		point: mid(segmentPoint(a, h.a[0]), segmentPoint(b, h.b[0])),
		kind: crossing ? 'cross' : 'touch',
		atEnd: h.a[0] <= epsA || h.a[1] >= 1 - epsA || h.b[0] <= epsB || h.b[1] >= 1 - epsB,
	};
}

function tidy(raw: RawHit[], a: Segment, b: Segment, tol: number): Intersection[] {
	const	epsA	= 8 * slack(a, tol), epsB = 8 * slack(b, tol);
	const	overlaps	= raw.filter(h => h.overlap);
	const	kept: RawHit[] = [];
	for (const h of raw.filter(h => !h.overlap).sort((p, q) => p.a[0] - q.a[0] || p.b[0] - q.b[0])) {
		if (overlaps.some(o => h.a[0] > o.a[0] - epsA && h.a[0] < o.a[1] + epsA && h.b[0] > o.b[0] - epsB && h.b[0] < o.b[1] + epsB))
			continue;
		const	prev	= kept[kept.length - 1];
		if (prev && h.a[0] - prev.a[0] <= epsA && Math.abs(h.b[0] - prev.b[0]) <= epsB) {
			if (residual(a, b, h) < residual(a, b, prev))
				kept[kept.length - 1] = h;
			continue;
		}
		kept.push(h);
	}
	return [
		...kept.map(h => classify(h, a, b, epsA, epsB)),
		...overlaps.map(h => ({a: h.a, b: h.b, point: h.point, kind: 'overlap' as const, atEnd: h.a[0] <= epsA || h.a[1] >= 1 - epsA || h.b[0] <= epsB || h.b[1] >= 1 - epsB})),
	].sort((p, q) => p.a[0] - q.a[0] || p.b[0] - q.b[0]);
}

//-----------------------------------------------------------------------------
//	boolean operations
//-----------------------------------------------------------------------------

export const OP = {
	UNION:		0,
	INTERSECT:	1,
	DIFFERENCE:	2,
	XOR:		3,
} as const;
export type BoolOp = typeof OP[keyof typeof OP];

export interface BooleanOptions {
	tol?:	number;		// how far apart points may be and still be one; default 1e-9 of the coordinates' scale
	eps?:	number;		// how far off an edge the inside test is taken: less than the narrowest gap or spike; default 1e-6 of the scale
}

// a directed piece of one operand's boundary, from `from` to `to`, with the unit tangent it leaves along
interface Edge {seg: Segment, path: 0 | 1, from: float2, to: float2, dir: float2}

const EPS	= 1e-9;

const inside	= (w0: number, w1: number, op: BoolOp) => {
	const	a	= w0 !== 0, b = w1 !== 0;
	switch (op) {
		case OP.UNION:		return a || b;
		case OP.INTERSECT:	return a && b;
		case OP.DIFFERENCE:	return a && !b;
		case OP.XOR:		return a !== b;
	}
};

// where each segment must be cut: every crossing with any other, of its own path or the other's. Each pair is met once,
// in order along x, so a segment is passed over by every other that ends before it begins
function splitParams(segs: Segment[], tol: number): number[][] {
	const	out		= segs.map(() => [] as number[]);
	const	bounds	= segs.map(segmentBounds);
	const	order	= segs.map((_, i) => i).sort((i, j) => bounds[i].min.x - bounds[j].min.x);
	order.forEach((i, k) => {
		for (const j of order.slice(k + 1)) {
			if (bounds[j].min.x > bounds[i].max.x + tol)
				break;
			if (overlaps(bounds[i], bounds[j], tol)) {
				for (const h of segmentIntersections(segs[i], segs[j], {tol})) {
					out[i].push(h.a[0], h.a[1]);
					out[j].push(h.b[0], h.b[1]);
				}
			}
		}
	});
	return out;
}

// the pieces between those cuts, each directed the way its own path runs
// (cuts nearer than tol are one: near a tangency two solvers place the same cut that far apart, leaving a sliver between)
function pieces(segs: Segment[], breaks: number[][], path: 0 | 1, tol: number): Edge[] {
	const	out: Edge[] = [];
	const	add	= (piece: Segment) => {
		if (segmentLength(piece) > EPS)
			out.push({seg: piece, path, from: segmentPoint(piece, 0), to: segmentPoint(piece, 1), dir: normalise(segmentTangent(piece, 0.5))});
	};
	segs.forEach((seg, i) => {
		const	st		= Math.max(EPS, slack(seg, tol));
		const	cuts	= breaks[i].filter(t => t > st && t < 1 - st).sort((a, b) => a - b)
			.filter((t, k, all) => k === 0 || t - all[k - 1] > st);
		let		rest	= seg, done = 0;
		for (const t of cuts) {
			const	[first, next]	= segmentSplit(rest, (t - done) / (1 - done));
			add(first);
			rest	= next;
			done	= t;
		}
		add(rest);
	});
	return out;
}

const reverseEdge	= (e: Edge): Edge => {
	const	seg	= segmentReverse(e.seg);
	return {seg, path: e.path, from: e.to, to: e.from, dir: normalise(segmentTangent(seg, 0.5))};
};

// as curveWinding, on segments already made: an arc is not made again from its control points for every point asked about,
// and a segment whose bounds the ray from p towards +x misses is passed over
function segmentsWinding(p: float2, segs: Segment[], bounds: float2.extent[]): number {
	const	q	= p.add(float2(0, 1e-12 * (1 + Math.abs(p.x) + Math.abs(p.y))));
	let		w	= 0;
	segs.forEach((s, i) => {
		const	b	= bounds[i];
		if (q.y < b.min.y || q.y > b.max.y || q.x > b.max.x)
			return;
		switch (s.kind) {
			case SEG.LINE:	w += crossesRay(q, s.shape.p0, s.shape.p1) ? (s.shape.p1.y > s.shape.p0.y ? 1 : -1) : 0; break;
			case SEG.BEZ2:
			case SEG.BEZ3:	w += bezierWinding(q, s.shape); break;
			case SEG.ARC:	w += s.shape.winding(q); break;
		}
	});
	return w;
}

// an edge survives where the operation's answer differs across it, and is then directed so that the answer is inside on
// its left: the winding is read a little way off either side, where the non-zero rule is unambiguous
function selectEdges(edges: Edge[], a: Segment[], b: Segment[], op: BoolOp, tol: number, scale: number, maxEps?: number): Edge[] {
	const	out: Edge[] = [];
	const	boundsA	= a.map(segmentBounds), boundsB = b.map(segmentBounds);
	for (const e of edges) {
		const	eps		= Math.max(8 * tol, Math.min(maxEps ?? 1e-6 * scale, 0.25 * segmentLength(e.seg)));
		const	n		= e.dir.perp();
		const	m		= segmentPoint(e.seg, 0.5);
		const	pl		= m.add(n.scale(eps)), pr = m.sub(n.scale(eps));
		const	left	= inside(segmentsWinding(pl, a, boundsA), segmentsWinding(pl, b, boundsB), op);
		const	right	= inside(segmentsWinding(pr, a, boundsA), segmentsWinding(pr, b, boundsB), op);
		if (left !== right)
			out.push(left ? e : reverseEdge(e));
	}
	return out;
}

// an arc that bulges no more than tol from its chord is that line: its control points lie along a chord they are near
// parallel to, from which the arc cannot be made again
const emit = (sink: CurveSink, seg: Segment, tol: number) => {
	switch (seg.kind) {
		case SEG.LINE:	sink.Line(seg.shape.p0, seg.shape.p1); break;
		case SEG.BEZ2:	sink.Bezier2(seg.shape.c0, seg.shape.c1, seg.shape.c2); break;
		case SEG.BEZ3:	sink.Bezier3(seg.shape.c0, seg.shape.c1, seg.shape.c2, seg.shape.c3); break;
		case SEG.ARC: {
			const	p0		= segmentPoint(seg, 0), p1 = segmentPoint(seg, 1);
			const	radius	= Math.max(seg.shape.frame.x.len(), seg.shape.frame.y.len());
			if (radius * (1 - Math.cos(seg.shape.sweep / 2)) <= tol)
				sink.Line(p0, p1);
			else
				sink.Arc(p0, ...seg.shape.controlPoints() as [float2, float2], p1);
			break;
		}
	}
};

// the edge at a vertex that keeps the region on the left: the next one anticlockwise from the edge we arrived on,
// which at a crossing is what carries the boundary round the corner rather than through it
function nextEdge(edges: Edge[], candidates: number[], used: boolean[], incoming: float2) {
	const	back	= incoming.neg();
	let		best	= -1, bestAngle = Infinity;
	for (const k of candidates) {
		if (used[k])
			continue;
		const	e	= edges[k].dir;
		let		angle	= Math.atan2(back.cross(e), back.dot(e));
		if (angle <= 1e-9)
			angle += 2 * Math.PI;
		if (angle < bestAngle) {
			bestAngle	= angle;
			best		= k;
		}
	}
	return best < 0 ? undefined : best;
}

function join(edges: Edge[], tol: number): curveVertex[] {
	// endpoints from either side of an intersection land within tol of each other, and become one vertex
	const	vertices: float2[] = [];
	const	idOf	= (p: float2) => {
		const	i	= vertices.findIndex(v => v.sub(p).lensq() <= tol * tol);
		if (i >= 0)
			return i;
		vertices.push(p);
		return vertices.length - 1;
	};
	// a stretch two operands' boundaries share survives from each, the same way round; it is one edge of the result
	const	starts	= new Map<number, number[]>();
	const	used	= new Array<boolean>(edges.length).fill(false);
	edges.forEach((e, i) => {
		const	k	= idOf(e.from), to = idOf(e.to), m = segmentPoint(e.seg, 0.5);
		const	from	= starts.get(k) ?? [];
		used[i]	= from.some(j => idOf(edges[j].to) === to && segmentPoint(edges[j].seg, 0.5).sub(m).lensq() <= tol * tol);
		if (!used[i])
			starts.set(k, [...from, i]);
	});
	const	out: curveVertex[] = [];
	for (let i = 0; i < edges.length; i++) {
		if (used[i])
			continue;
		const	contour: Edge[] = [];
		const	first	= idOf(edges[i].from);
		let		e		= i;
		for (;;) {
			used[e] = true;
			contour.push(edges[e]);
			if (idOf(edges[e].to) === first)
				break;
			const	next	= nextEdge(edges, starts.get(idOf(edges[e].to)) ?? [], used, edges[e].dir);
			if (next === undefined)
				break;
			e = next;
		}
		if (contour.length < 2)
			continue;
		const	sink	= curveMaker(out);
		sink.Begin(contour[0].from);
		for (const c of contour)
			emit(sink, c.seg, tol);
		sink.End(false);
	}
	return out;
}

/**
 * The region where `op` holds of the two filled paths, as contours. Both operands are filled by the non-zero winding
 * rule; the result's contours are directed so that the region is on their left. `a` and `b` may be curve vertices, any
 * CurveSource, or segments (circleArcSegment makes arcs exactly), which are kept as they are rather than flattened.
 */
export function curveBoolean(a: Operand, b: Operand, op: BoolOp, options: BooleanOptions = {}): curveVertex[] {
	const	segsA	= segmentsFrom(a);
	const	segsB	= segmentsFrom(b);
	const	ext		= new float2.extent();
	for (const s of [...segsA, ...segsB])
		ext.combine(segmentBounds(s));
	const	scale	= Math.max(1, ext.size().len(), ext.max.abs().len());
	const	tol		= options.tol ?? 1e-9 * scale;
	const	cuts	= splitParams([...segsA, ...segsB], tol);
	const	edges	= [
		...pieces(segsA, cuts.slice(0, segsA.length), 0, tol),
		...pieces(segsB, cuts.slice(segsA.length), 1, tol),
	];
	return join(selectEdges(edges, segsA, segsB, op, tol, scale, options.eps), tol);
}
