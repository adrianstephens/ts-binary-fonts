import { float2, reflect, float2x2, float2x3, max_circle_point, mid, lerp, normalise }  from '@isopodlabs/maths/vector';
import { Matrix } from '@isopodlabs/maths/linear';
import { circle, bezier3, line2, bezier2, bezierSpline2, bezierSpline3, bezierDistanceSq, bezierCrossings, ellipseStationary, crossesRay,
	bezier2Flatten, bezier3Flatten
 } from '@isopodlabs/maths/geometry';

export interface color {
	r: number,
	g: number,
	b: number,
	a: number,
}

//-----------------------------------------------------------------------------
//	curves
//-----------------------------------------------------------------------------

// The flags of a curve's points. As a const enum, a page that only needs the numbers has them put in its code when it is compiled,
// and so does not load this package (`import { CurveFlag }`); the constants are the same values, for everything else.
export const enum CurveFlag {
	ON_BEGIN	= 0,
	ON_CURVE	= 1,
	ON_END		= 4,	// an on-curve point that ends a contour left open, which is otherwise closed back to its begin point
	OFF_BEZ2	= 2,
	OFF_BEZ3	= 3,
	OFF_ARC		= 8,
	ON_ARC		= 9,
}
export const ON_BEGIN	= CurveFlag.ON_BEGIN;
export const ON_CURVE	= CurveFlag.ON_CURVE;
export const ON_END		= CurveFlag.ON_END;
export const OFF_BEZ2	= CurveFlag.OFF_BEZ2;
export const OFF_BEZ3	= CurveFlag.OFF_BEZ3;
export const OFF_ARC	= CurveFlag.OFF_ARC;
export const ON_ARC		= CurveFlag.ON_ARC;

export interface curveVertex<T extends number = number> {
	x: number, y: number, flags: T;
}

export type bezier2Curve = curveVertex<typeof ON_BEGIN | typeof ON_CURVE | typeof ON_END | typeof OFF_BEZ2>[];
export type bezier3Curve = curveVertex<typeof ON_BEGIN | typeof ON_CURVE | typeof ON_END | typeof OFF_BEZ2 | typeof OFF_BEZ3>[];

export function curveVertex<T extends number>(x: number, y: number, flags: T) : curveVertex<T> {
	return {x, y, flags};
}
export function makeCurveVertex<T extends number>(pt: float2, flags: T) {
	return {x: pt.x, y:pt.y, flags};
}

function pos(v: curveVertex<any>) { return float2(v.x, v.y); }

export function mapCurve<T extends number>(curve: curveVertex<T>[] | undefined, apply: (v: float2) => float2) {
	return curve ? curve.map(i => makeCurveVertex(apply(pos(i)), i.flags)) : [];
}
export function transformCurve<T extends number>(curve: curveVertex<T>[] | undefined, transform: float2x3) {
	return mapCurve(curve, p => transform.mulPos(p));
}

/** Each contour of the curve turned round, in place: a closed one begins where it did, and an open one (ending ON_END) begins at what
 *  was its end. (The flags go with the points but for an open contour's ends, which are swapped.) */
export function reverseCurve(curve: curveVertex[]) {
	for (let i = 0, e = curve.length; i != e;) {
		const begin = i;
		let	z = ++i;
		while (z != e && curve[z].flags != ON_BEGIN)
			++z;

		const open = curve[z - 1].flags === ON_END;
		if (open)
			i = begin;
		for (let j = z; i < --j; i++)
			[curve[i], curve[j]] = [curve[j], curve[i]];
		if (open && z - begin > 1) {
			curve[begin].flags	= ON_BEGIN;
			curve[z - 1].flags	= ON_END;
		}
		i = z;
	}
}

export function direction(curve: curveVertex[]) {
	if (curve.length < 3)
		return false;

	let	miny	= Infinity;
	let	mini	= -1;
	let	min0	= -1;
	let	min1	= -1;
	let	loop	= -1;

	for (let i = 0; i < curve.length; ++i) {
		if (curve[i].flags == ON_BEGIN) {
			if (min0 == loop)
				min1 = i;
			loop	= i;
		}
		if (curve[i].y < miny) {
			miny	= curve[i].y;
			mini	= i;
			min0	= loop;
		}
	}

	if (min0 == loop)
		min1 = curve.length;

	if (mini == min0) {
		for (let i = min1; curve[i - 1].y == miny;)
			mini = --i;
	}
	const next	= pos(curve[mini + 1 == curve.length || mini + 1 == min1 ? min0 : mini + 1]);
	const prev	= pos(curve[(mini == 0 || mini == min0 ? min1 : mini) - 1]);

	return next.sub(pos(curve[mini])).cross(pos(curve[mini]).sub(prev)) < 0;
}


//	translate between points-on-curve format and radii/angle format
export class ArcParams {
	constructor(public radii: float2, public angle: number, public clockwise: boolean, public big: boolean) {}

	static make2off(p0: float2, p1: float2, p2: float2, p3: float2) {	// 2 off-curve
		const	m0	= float2x2(p3.sub(p0), p1.sub(p0));		//chord, incoming direction
		const	d1t	= m0.inverse().mul(p2.sub(p3));			//outgoing direction
		const	s	= -d1t.x / (2 * d1t.y);					//shear to make d1, d2 reflections of each other
		const	r	= Math.sqrt(1 + s * s) / 2;				//radius
		const	mi	= m0.matmul(float2x2(float2(1, 0), float2(-s, 1)));
		const	sc	= max_circle_point(mi as float2x2);
	
		const	axis1	= mi.mul(sc);
		const	axis2	= mi.mul(sc.perp());
		return new ArcParams(float2(axis1.len() * r, axis2.len() * r), Math.atan2(axis1.y, axis1.x), m0.det() < 0, s < 0);
	}
	static make1off(p0: float2, p1: float2, p2: float2) {				// 1 off-curve
		const	y	= p2.sub(p0);	//chord
		const	d	= p1.sub(p0);	//incoming direction
		const	x	= y.cross(d);
	
		const	radius	= y.dot(y) / (Math.abs(x) / d.len() * 2);
		return new ArcParams(float2(radius, radius), 0, x < 0, y.dot(d) < 0);
	}

	matrix()	{
		return float2.rotate(this.angle).matmul(float2.scale(this.radii));
	}
	fix_radii(p0: float2, p1: float2) {
		const	d1	= this.matrix().inverse().mul(p1.sub(p0).scale(0.5));
		const	d2	= d1.len();
		if (d2 > 1) {
			this.radii.x *= d2;
			this.radii.y *= d2;
		}
	}
	ellipse(p0: float2, p1: float2) {
		let		m	= this.matrix();
		const	d1	= m.inverse().mul(p1.sub(p0).scale(0.5));
		const	d2	= d1.lensq();
		const	middle	= mid(p0, p1);
	
		if (d2 > 1) {
			m = float2.scale(Math.sqrt(d2)).matmul(m);
			return float2x3(m.x, m.y, middle);
		}
		const	y0	= Math.sqrt(1 - d2);
		const	y	= this.big === this.clockwise ? -y0 : y0;
		return float2x3(m.x, m.y, middle.add(m.mul(d1.scale(y / Math.sqrt(d2)).perp())));
	}
	control_points(p0: float2, p1: float2) {
		return this.ArcShape(p0, p1).controlPoints();
	}
	
	ArcShape(p0: float2, p1: float2) {
		const	e		= this.ellipse(p0, p1);
		const	ei		= e.inverse();
		const	c0		= ei.mulPos(p0), c1 = ei.mulPos(p1);
		const	theta0	= Math.atan2(c0.y, c0.x);
		const	sweep	= Math.atan2(c1.y, c1.x) - theta0;
		return new ArcShape(e, ei, theta0, this.clockwise ? (sweep <=0 ? sweep + 2 * Math.PI : sweep) : (sweep >= 0 ? sweep - 2 * Math.PI : sweep));
	}
};

export class ArcShape {
	constructor(public frame: float2x3, public iframe: float2x3, public theta0: number, public sweep: number) {}
	// the parameter of the point of the arc at angle theta, where the angle is on the arc, or undefined
	param(theta: number): number | undefined {
		if (this.sweep === 0)
			return;
		const	tau	= Math.PI * 2;
		const	d	= (theta - this.theta0) % tau;
		const	a	= this.sweep > 0 ? (d < 0 ? d + tau : d) : (d > 0 ? d - tau : d);
		return this.sweep > 0 ? (a <= this.sweep ? a / this.sweep : undefined) : (a >= this.sweep ? a / this.sweep : undefined);
	}
	// p is in the space where the ellipse is the unit circle
	within(p: float2): boolean {
		return this.param(Math.atan2(p.y, p.x)) !== undefined;
	}
	evaluate(t: number)	{ return this.frame.mulPos(float2.cossin(this.theta0 + t * this.sweep)); }
	tangent(t: number)	{ return this.frame.mulDir(float2.cossin(this.theta0 + t * this.sweep).perp().scale(this.sweep));}
	evaluateWithDir(t: number) {
		const	cossin	= float2.cossin(this.theta0 + t * this.sweep);
		return {pos: this.frame.mulPos(cossin), dir: this.frame.mulDir(cossin.perp().scale(this.sweep))};
	}
	lengthTo(_t: number) { return 0; }//TBD
	split(t: number) {
		return [
			new ArcShape(this.frame, this.iframe, this.theta0, t * this.sweep),
			new ArcShape(this.frame, this.iframe, this.theta0 + t * this.sweep, (1 - t) * this.sweep),
		];
	}
	// the two off-curve points of the arc in vertices form, read straight off the ellipse this shape already holds
	controlPoints() {
		const	c0		= float2.cossin(this.theta0), c1 = float2.cossin(this.theta0 + this.sweep);
		const	[a, b]	= this.sweep > 0
			? [c0.add(c0.perp().scale(2)), c1.sub(c1.perp().scale(2))]
			: [c0.sub(c0.perp().scale(2)), c1.add(c1.perp().scale(2))];
		return [this.frame.mulPos(a), this.frame.mulPos(b)];
	}

	// appends the points after the start of a polyline within `tolerance` of the arc; out is expected to end at the start
	flatten(out: float2[], tolerance: number) {
		const	a		= this.frame.x.lensq() + this.frame.y.lensq(), det = this.frame.x.cross(this.frame.y);
		const	radius	= Math.sqrt((a + Math.sqrt(Math.max(0, a * a - 4 * det * det))) / 2);	// largest scale of the ellipse's map
		const	step	= tolerance < radius ? 2 * Math.acos(1 - tolerance / radius) : Math.PI;	// the chord of a step sags by at most tolerance
		const	n		= Math.max(1, Math.ceil(Math.abs(this.sweep) / step));
		for (let i = 1; i <= n; i++)
			out.push(this.evaluate(i / n));
		return out;
	}

	closest(p: float2): float2 {
		const	p0	= this.evaluate(0);
		const	p1	= this.evaluate(1);
		let		best = p0, bestD = p0.sub(p).lensq();
		const	d1	= p1.sub(p).lensq();
		if (d1 < bestD) {
			best	= p1;
			bestD	= d1;
		}

		const	radii	= float2(this.frame.x.len(), this.frame.y.len());
		for (const u of ellipseStationary(radii, this.iframe.mulPos(p))) {
			if (this.within(u)) {
				const	q = this.frame.mulPos(u), d = q.sub(p).lensq();
				if (d < bestD) {
					best	= q;
					bestD	= d;
				}
			}
		}
		return best;
	}
	distanceSq(p: float2) {
		return this.closest(p).sub(p).lensq();
	}
	// the signed number of times the arc crosses a ray from p towards +x. It is split at its own y-turning points and
	// each piece judged by the same half-open rule as crossesRay, so a crossing at a vertex two arcs share counts once
	// and a tangency counts not at all
	winding(p: float2) {
		const	tau		= 2 * Math.PI;
		const	sweep	= Math.abs(this.sweep);
		const	base	= Math.atan2(this.frame.y.y, this.frame.x.y);
		const	turns: number[] = [];
		for (const angle of [base, base + Math.PI]) {
			const	rel	= (((angle - this.theta0) * Math.sign(this.sweep)) % tau + tau) % tau;
			if (rel > 1e-9 && rel < sweep - 1e-9)
				turns.push(rel / sweep);
		}
		turns.sort((a, b) => a - b);
		const	ts		= [0, ...turns, 1];
		// y is r cos(angle - base) + z.y, so it is p.y at base ± off: of those, the one in the piece being crossed
		const	r		= Math.hypot(this.frame.x.y, this.frame.y.y);
		const	off		= Math.acos(Math.max(-1, Math.min(1, (p.y - this.frame.z.y) / r)));
		const	at		= [base + off, base - off].flatMap(angle => {
			const	t	= ((((angle - this.theta0) * Math.sign(this.sweep)) % tau + tau) % tau) / sweep;
			return [t, t - tau / sweep];
		});
		let		w		= 0;
		for (let k = 1; k < ts.length; k++) {
			const	y0	= this.evaluate(ts[k - 1]).y - p.y, y1 = this.evaluate(ts[k]).y - p.y;
			if ((y0 <= 0) !== (y1 > 0))
				continue;
			const	lo	= ts[k - 1], hi = ts[k], outside = (t: number) => Math.max(lo - t, t - hi, 0);
			if (this.evaluate(at.reduce((best, t) => outside(t) < outside(best) ? t : best)).x > p.x)
				w += y1 > y0 ? 1 : -1;
		}
		return w;
	}
	crossings(p: float2) {
		return Math.abs(this.winding(p));
	}

	// distance along dir from the origin to where the ray first meets the arc, or Infinity
	support(dir: float2) {
		// in the space where the ellipse is the unit circle, the ray starts at z with direction d
		const	d		= this.iframe.mulDir(dir);
		const	z		= this.iframe.z;
		const	A		= d.lensq();
		const	B		= z.dot(d);
		const	discr	= B * B - A * (z.lensq() - 1);
		if (discr < 0)
			return Infinity;

		const	sq		= Math.sqrt(discr);
		return [(-B - sq) / A, (-B + sq) / A].find(t => t > 1e-9 && this.within(z.add(d.scale(t)))) ?? Infinity;
	}
}

export interface CurveSink {
	Begin(a: float2):void;
	End(open?: boolean):void;
	Line(a: float2, b: float2): void;
	Bezier2(a: float2, b: float2, c: float2): void;
	Bezier3(a: float2, b: float2, c: float2, d: float2): void;
	Arc(a: float2, b: float2, c: float2, d: float2): void;
	Arc3(a: float2, b: float2, c: float2): void;
}

export interface CurveSource {
	run(sink: Partial<CurveSink>):void;
}

export function parseCurve(curves: Iterable<curveVertex>): CurveSource {
	let start			= float2(0, 0);
	let prev			= float2(0, 0);
	let prev2			= float2(0, 0);
	let prev3			= float2(0, 0);
	let prev_flags		= ON_BEGIN;
	let prev2_flags 	= ON_BEGIN;

	function on_curve(t: CurveSink, pt: float2) {
		switch (prev_flags) {
			case ON_BEGIN:
			case ON_CURVE:
			case ON_ARC:	t.Line(prev, pt); break;
			case OFF_BEZ2:	t.Bezier2(prev2, prev, pt); break;
			case OFF_BEZ3:	t.Bezier3(prev3, prev2, prev, pt); break;
			case OFF_ARC:
				if (prev2_flags == OFF_ARC) {
					// 2 off-curve
					t.Arc(prev3, prev2, prev, pt);
					if (pt.sub(prev3).cross(pt.sub(prev2)) < 0)
						prev	= pt.add(pt.sub(prev));

				} else {
					// 1 off-curve
					t.Arc3(prev2, prev, pt);
					prev	= pt.sub(reflect(prev.sub(prev2), pt.sub(prev2)));
				}
				break;
		}
	}

	return {
		run(sink0) {
			const sink: CurveSink = {
				Begin() 	{},
				End() 		{},
				Line() 		{},
				Bezier2()	{},
				Bezier3()	{},
				Arc() 		{},
				Arc3() 		{},
				...sink0
			};
			for (const i of curves) {
				let flags	= i.flags;
				let pt		= float2(i.x, i.y);
				switch (flags) {
					case ON_BEGIN:
						if (prev_flags) {
							on_curve(sink, start);
							sink.End();
						}
						sink.Begin(pt);
						start	= pt;
						break;
		
					case ON_CURVE:
						on_curve(sink, pt);
						break;

					case ON_END:
						on_curve(sink, pt);
						sink.End(true);
						flags = ON_BEGIN;
						break;
		
					case OFF_BEZ2:
						if (prev_flags > 1) {
							// two off-curve points in a row: TrueType implies an on-curve point at their midpoint,
							// ending the curve so far there. The loop's own bottom-of-loop bookkeeping below sets
							// prev2 = prev unconditionally, so without this reassignment the *next* Bezier2 would
							// start from the earlier control point again instead of from this implied point,
							// skipping over it and drawing a shape that never actually passes through it.
							const implied = mid(prev, pt);
							on_curve(sink, implied);
							prev = implied;
						}
						break;
		
					case OFF_BEZ3:
						if (prev_flags == 8) {
							on_curve(sink, pt);
							[pt, prev] = [prev, pt];
		
						} else if (prev_flags > 2 && prev2_flags > 1) {
							on_curve(sink, mid(prev, pt));
							prev	= mid(prev, pt);
							flags	= OFF_BEZ2;
						}
						break;
		
					case OFF_ARC:
						break;
		
					case ON_ARC:
						sink.Arc3(prev, prev.add(prev.sub(prev2)), pt);
						break;
				}
		
				prev3		= prev2;
				prev2_flags	= prev_flags;
				prev2		= prev;
				prev_flags	= flags;
				prev		= pt;

			}

			if (prev_flags) {
				on_curve(sink, start);
				sink.End();
				prev_flags = ON_BEGIN;
			}
		}
	};
}

export function curveMaker(out: curveVertex[]): CurveSink {
	let begin = 0;
	return {
		Begin(a)			{ begin = out.length; out.push(makeCurveVertex(a, ON_BEGIN)); },
		// a contour of one point has nothing to draw, a closed one does not repeat its begin point, and an open one ends with ON_END
		End(open)			{
			const last = out[out.length - 1], first = out[begin];
			if (out.length - begin < 2)
				out.length = begin;
			else if (open)
				last.flags = ON_END;
			else if (out.length - begin > 2 && last.flags === ON_CURVE && last.x === first.x && last.y === first.y)
				out.pop();
		},
		Line(_a, b)			{ out.push(makeCurveVertex(b, ON_CURVE)); },
		Bezier2(_a, b, c)	{ out.push(makeCurveVertex(b, OFF_BEZ2), makeCurveVertex(c, ON_CURVE)); },
		Bezier3(_a, b, c, d){ out.push(makeCurveVertex(b, OFF_BEZ3), makeCurveVertex(c, OFF_BEZ3), makeCurveVertex(d, ON_CURVE)); },
		Arc(_a, b, c, d)	{ out.push(makeCurveVertex(b, OFF_ARC), makeCurveVertex(c, OFF_ARC), makeCurveVertex(d, ON_CURVE)); },
		Arc3(_a, b, c)		{ out.push(makeCurveVertex(b, OFF_ARC), makeCurveVertex(c, ON_CURVE)); },
	};
}

function sinkDrawer(sink: Partial<CurveSink>) {
	let a: float2;
	const move	= (to: float2) => { sink.Begin?.(to); a = to; return drawer; };
	const line	= (to: float2) => { sink.Line?.(a!, to); a = to; return drawer; };
	const quad	= (b: float2, c: float2) => { sink.Bezier2?.(a!, b, c); a = c; return drawer; };
	const cubic	= (b: float2, c: float2, d: float2) => { sink.Bezier3?.(a!, b, c, d); a = d; return drawer; };
	const arc	= (ap: ArcParams, to: float2) => {
		const	cp = ap.control_points(a, to);
		sink.Arc?.(a, cp[0], cp[1], to);
		a = to;
		return drawer;
	};

	const drawer = {
		move, line, arc, quad, cubic,
		end: (open?: boolean) => sink.End?.(open),
		hline: (s: number) => line(float2(s, a!.y)),
		vline: (s: number) => line(float2(a!.x, s)),
		/*
		rect: (p0: float2, p1: float2) => move(p0).vline(p0.y).hline(p1.x).vline(p0.y).hline(p0.x),
		
		polygon: (p: float2[]) => { move(p[0]); p.slice(1).forEach(line); },

		roundedRect: (p0: float2, p1: float2, r: float2) => {
			const ap = new ArcParams(r, 0, true, false);
			return move(float2(p0.x + r.x, p0.y))
				.hline(p1.x - r.x).arc(ap, float2(p1.x, p0.y + r.y))
				.vline(p1.y - r.y).arc(ap, float2(p1.x - r.x, p1.y))
				.hline(p0.x + r.x).arc(ap, float2(p0.x, p1.y - r.y))
				.vline(p0.y + r.y).arc(ap, float2(p0.x + r.x, p0.y));
		},

		ellipse: (c: float2, r: float2) => {
			const ap = new ArcParams(r, 0, false, true);
			return move(float2(c.x + r.x, c.y)).arc(ap, float2(c.x - r.x, c.y)).arc(ap, float2(c.x + r.x, c.y));
		},
*/
	};
	return drawer;
}

export function putRect(p0: float2, p1: float2) : CurveSource {
	return {
		run(sink: Partial<CurveSink>) {
			sinkDrawer(sink).move(p0).line(float2(p1.x, p0.y)).line(p1).line(float2(p0.x, p1.y)).end();
		}
	};
}
export function putRoundedRect(p0: float2, p1: float2, r: float2) : CurveSource {
	const ap = new ArcParams(r, 0, true, false);
	return {
		run(sink: Partial<CurveSink>) {
			sinkDrawer(sink)	.move(float2(p0.x + r.x, p0.y))
			.hline(p1.x - r.x)	.arc(ap, float2(p1.x, p0.y + r.y))
			.vline(p1.y - r.y)	.arc(ap, float2(p1.x - r.x, p1.y))
			.hline(p0.x + r.x)	.arc(ap, float2(p0.x, p1.y - r.y))
			.vline(p0.y + r.y)	.arc(ap, float2(p0.x + r.x, p0.y))
			.end();
		}
	};
}
export function putEllipse(c: float2, r: float2) : CurveSource {
	const ap = new ArcParams(r, 0, false, true);
	return {
		run(sink: Partial<CurveSink>) {
			sinkDrawer(sink).move(float2(c.x + r.x, c.y))
				.arc(ap, float2(c.x - r.x, c.y))
				.arc(ap, float2(c.x + r.x, c.y))
			.end();
		}
	};
}

export function putPolygon(p: float2[], close: boolean) : CurveSource {
	return {
		run(sink: Partial<CurveSink>) {
			const drawer = sinkDrawer(sink);
			drawer.move(p[0]);
			p.slice(1).forEach(drawer.line);
			drawer.end(!close);
		}
	};
}


/** Path data (or any CurveSource) as curve vertices, with an arc's two control points as arc vertices. */
export function makeCurve(source: CurveSource, out = [] as curveVertex[]): curveVertex[] {
	source.run(curveMaker(out));
	return out;
}

export function curveExtent(source: CurveSource): float2.extent {
	const ext = new float2.extent;
	source.run({
		Begin(a) 				{ ext.add(a); },
		Line(_a, b) 			{ ext.add(b); },
		Bezier2(_a, b, c) 		{ ext.add(b); ext.add(c); },
		Bezier3(_a, b, c, d)	{ ext.add(b); ext.add(c); ext.add(d); },
		Arc(_a, b, c, d) 		{ ext.add(b); ext.add(c); ext.add(d); },
		Arc3(_a, b, c) 			{ ext.add(b); ext.add(c); }
	});
	return ext;
}

export function curveExtentQuick(source: curveVertex[]): float2.extent {
	return float2.extent.from(source.map(pos));
}

// each contour of a curve as a polygon, within `tolerance` of the curve
export function curveFlatten(curve: curveVertex[], tolerance: number) {
	const contours: float2[][] = [];
	let out: float2[] = [];
	parseCurve(bezier3Curve(curve, tolerance)).run({
		Begin(a)			{ out = [a]; },
		Line(_a, b)			{ out.push(b); },
		Bezier2(a, b, c)	{ bezier2Flatten(out, new bezier2(a, b, c), tolerance); },
		Bezier3(a, b, c, d) { bezier3Flatten(out, new bezier3(a, b, c, d), tolerance); },
		Arc(a, b, c, d)		{ ArcParams.make2off(a, b, c, d).ArcShape(a, d).flatten(out, tolerance); },
		Arc3(a, b, c)		{ ArcParams.make1off(a, b, c).ArcShape(a, c).flatten(out, tolerance); },
		End()				{ if (out.length > 2) contours.push(out); out = []; },
	});
	return contours;
}

//-----------------------------------------------------------------------------
//	approximate curves
//-----------------------------------------------------------------------------

// an on-curve point halfway between two quadratic controls is implied by them, so it is not needed
function stripImpliedPoints(curve: curveVertex[]) {
	return curve.filter((v, i) => {
		const	a = curve[i - 1], b = curve[i + 1];
		return !(v.flags === ON_CURVE && a?.flags === OFF_BEZ2 && b?.flags === OFF_BEZ2 && mid(pos(a), pos(b)).sub(pos(v)).len() < 1e-9 * (1 + Math.abs(v.x) + Math.abs(v.y)));
	});
}

// an arc as cubics, at most a quarter turn each: the arc is a circular arc in the space of its ellipse, which the
// ellipse's affine map carries (along with any bezier's control points) straight into place
export function arcToCubics(params: ArcParams, p0: float2, p1: float2): bezierSpline3<float2> {
	const	arc 	= params.ArcShape(p0, p1);
	const	n		= Math.max(1, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 2) - 1e-9));
	const	step	= arc.sweep / n;
	const	k		= 4 / 3 * Math.tan(step / 4);

	return new bezierSpline3([p0,
		...Array.from({length: n}, (_, i) => {
		const	a	= float2.cossin(arc.theta0 + i * step);
		const	d	= float2.cossin(arc.theta0 + (i + 1) * step);
		return [
			arc.frame.mulPos(a.add(a.perp().scale(k))),
			arc.frame.mulPos(d.sub(d.perp().scale(k))),
			i == n - 1	? p1 : arc.frame.mulPos(d)
		];
	}).flat()]);
}


// replace arc segments by cubics within tol of them; a curve with none is returned as is
export function bezier3Curve(curve: curveVertex[], tol: number) {
	if (curve.every(v => v.flags <= OFF_BEZ3))
		return curve as bezier3Curve;

	if (tol <= 0)
		tol = 1e-6;

	const	out: bezier3Curve = [];
	let		begin: float2;
	// parseCurve closes a contour with a segment ending at the begin point itself, which the format leaves implicit
	const	on	= (p: float2) => p !== begin && out.push(makeCurveVertex(p, ON_CURVE));
	const	off	= (p: float2) => out.push(makeCurveVertex(p, OFF_BEZ2));

	function cubic(_a: float2, b: float2, c: float2, d: float2) {
		out.push(makeCurveVertex(b, OFF_BEZ3));
		out.push(makeCurveVertex(c, OFF_BEZ3));
		on(d);
	}

	function arc(params: ArcParams, a: float2, d: float2) {
		for (const c of arcToCubics(params, a, d))
			cubic(c.c0, c.c1, c.c2, c.c3);
	}

	parseCurve(curve).run({
		Begin(a)			{ out.push(makeCurveVertex(begin = a, ON_BEGIN)); },
		Line(_a, b)			{ on(b); },
		Bezier2(_a, b, c)	{ off(b); on(c); },
		Bezier3(a, b, c, d)	{ cubic(a, b, c, d); },
		Arc(a, b, c, d)		{ arc(ArcParams.make2off(a, b, c, d), a, d); },
		Arc3(a, b, c)		{ arc(ArcParams.make1off(a, b, c), a, c); },
		End(open)			{ if (open) out[out.length - 1].flags = ON_END; },
	});
	return out;
}


function cubic_within(b3: bezier3<float2>, tol: number): boolean {
	if (b3.c1.len() <= tol && b3.c2.len() <= tol)
		return true;
	const	[s0, s1] = b3.split();
	return s0.c3.len() <= tol && cubic_within(s0, tol) && cubic_within(s1, tol);
}

function quadratic_fits(b3: bezier3<float2>, b2: bezier2<float2>, tol: number) {
	const	d0	= b2.c0.sub(b3.c0), d3 = b2.c2.sub(b3.c3);
	return d0.len() <= tol && d3.len() <= tol
		&& cubic_within(new bezier3(d0, lerp(b2.c0, b2.c1, 2 / 3).sub(b3.c1), lerp(b2.c2, b2.c1, 2 / 3).sub(b3.c2), d3), tol);
}

// replace cubic and arc segments by quadratics within tol of them; a curve with none is returned as is
export function bezier2Curve(curve: curveVertex[], tol: number) {
	if (curve.every(v => v.flags <= OFF_BEZ2))
		return curve as bezier2Curve;

	if (tol <= 0)
		tol = 1e-6;

	const	out: bezier2Curve = [];
	let		begin: float2;
	// parseCurve closes a contour with a segment ending at the begin point itself, which the format leaves implicit
	const	on	= (p: float2) => p !== begin && out.push(makeCurveVertex(p, ON_CURVE));
	const	off	= (p: float2) => out.push(makeCurveVertex(p, OFF_BEZ2));

	function cubic(a: float2, b: float2, c: float2, d: float2) {
		const bez3	= new bezier3(a, b, c, d);
		const bez2	= new bezier2(a, new line2(a, b).intersection(new line2(d, c)), d);
		if (quadratic_fits(bez3, bez2, tol)) {
			off(bez2.c1);
		} else {
			for (let n = 2; ; n++) {
				const	pieces	= Array.from({length: n}, (_, i) => bez3.slice(i / n, (i + 1) / n));
				const	q		= pieces.map((p, i) => lerp(lerp(p.c0, p.c1, 1.5), lerp(p.c3, p.c2, 1.5), i / (n - 1)));
				const 	qs 		= new bezierSpline2([
					pieces[0].c0,
					...Array.from({length: n - 1}, (_, i) => [q[i], mid(q[i], q[i + 1])]).flat(),
					q[n - 1],
					pieces[n - 1].c3
				]);
				if (pieces.every((p, i) => quadratic_fits(p, qs.get(i), tol))) {
					pieces.forEach((_, i) => off(qs.get(i).c1));
					break;
				}
			}
		}
		on(d);
	}

	function arc(params: ArcParams, a: float2, d: float2) {
		for (const c of arcToCubics(params, a, d))
			cubic(c.c0, c.c1, c.c2, c.c3);
	}

	parseCurve(curve).run({
		Begin(a)			{ out.push(makeCurveVertex(begin = a, ON_BEGIN)); },
		Line(_a, b)			{ on(b); },
		Bezier2(_a, b, c)	{ off(b); on(c); },
		Bezier3(a, b, c, d)	{ cubic(a, b, c, d); },
		Arc(a, b, c, d)		{ arc(ArcParams.make2off(a, b, c, d), a, d); },
		Arc3(a, b, c)		{ arc(ArcParams.make1off(a, b, c), a, c); },
		End(open)			{ if (open) out[out.length - 1].flags = ON_END; },
	});
	return out;
}

//-----------------------------------------------------------------------------
//	simplify curves
//-----------------------------------------------------------------------------

type Emit = (sink: CurveSink) => void;
function segmentDir(b: bezier3<float2>, end: boolean) {
	const	[p, ...q] = end ? [b.c3, b.c2, b.c1, b.c0] : [b.c0, b.c1, b.c2, b.c3];
	return normalise(q.map(i => end ? p.sub(i) : i.sub(p)).find(d => d.lensq() > 0) ?? float2(1, 0));
}

// a curve fitted to points: where it is, its first and second derivatives, and how it is written
interface Fitted {
	evaluate(t: number): float2;
	tangent(t: number): float2;
	accel(t: number): float2;
	emit: Emit;
}

// the quadratics through on-curve points c[0], c[2]... with the control points c[1], c[3]... between them, each taking an equal share of the parameter
function quadChain(c: float2[]): Fitted {
	const	spline	= new bezierSpline2(c), n = spline.length;
	// the spline's own evaluate indexes past its last segment at t = 1
	const	at		= (t: number) => {
		const	k = Math.min(n - 1, Math.floor(t * n));
		return {b: spline.get(k), s: t * n - k};
	};
	return {
		evaluate(t)	{ const {b, s} = at(t); return b.evaluate(s); },
		tangent(t)	{ const {b, s} = at(t); return b.tangent(s).scale(n); },
		accel(t)	{ const {b} = at(t); return b.c2.sub(b.c1.scale(2)).add(b.c0).scale(2 * n * n); },
		emit: sink => {
			for (const b of spline)
				sink.Bezier2(b.c0, b.c1, b.c2);
		},
	};
}

function cubicFitted(bez: bezier3<float2>): Fitted {
	return {
		evaluate:	t => bez.evaluate(t),
		tangent:	t => bez.tangent(t),
		// the second differences of the control points, blended: no polynomial, which has no second derivative of a straight cubic
		accel:		t => lerp(bez.c2.sub(bez.c1.scale(2)).add(bez.c0), bez.c3.sub(bez.c2.scale(2)).add(bez.c1), t).scale(6),
		emit:		sink => sink.Bezier3(bez.c0, bez.c1, bez.c2, bez.c3),
	};
}

// a way to fit a curve to points from p[0] to p[n] leaving along t1 and arriving along -t2
type Maker = (p: float2[], u: number[], t1: float2, t2: float2) => Fitted | undefined;

// handles along the end tangents, their lengths by least squares: the curve is base + h1 * w1(t) + h2 * w2(t) in the weights basis gives, and make builds it from the handle ends
function handleMaker(basis: (t: number) => number[], make: (p0: float2, h1: float2, h2: float2, p3: float2) => Fitted): Maker {
	return (p, u, t1, t2) => {
		const	p0	= p[0], p3 = p[p.length - 1];
		let		c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
		p.forEach((pt, i) => {
			const	[w0, w1, w2, w3] = basis(u[i]);
			const	a1	= t1.scale(w1), a2 = t2.scale(w2);
			const	r	= pt.sub(p0.scale(w0 + w1)).sub(p3.scale(w2 + w3));
			c00	+= a1.dot(a1);
			c01	+= a1.dot(a2);
			c11	+= a2.dot(a2);
			x0	+= a1.dot(r);
			x1	+= a2.dot(r);
		});
		const	det	= c00 * c11 - c01 * c01;
		const	len	= p3.sub(p0).len();
		let		l1	= (x0 * c11 - x1 * c01) / det;
		let		l2	= (c00 * x1 - c01 * x0) / det;
		if (!(l1 > 1e-6 * len && l2 > 1e-6 * len))
			l1 = l2 = len / 3;
		return make(p0, p0.add(t1.scale(l1)), p3.add(t2.scale(l2)), p3);
	};
}

const cubicMaker = handleMaker(
	t => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3],
	(p0, h1, h2, p3) => cubicFitted(new bezier3(p0, h1, h2, p3))
);

// the weights, over p0, the controls q1..qn and p3, of the point at t on the chain of n quadratics through p0, q1, mid(q1, q2), q2 ... qn, p3
function chainWeights(n: number, t: number) {
	const	k = Math.min(n - 1, Math.floor(t * n)), s = t * n - k, v = 1 - s;
	const	w = new Array<number>(n + 2).fill(0);
	// the segment runs from the previous joint through control q(k+1) to the next, a joint being halfway between two controls
	if (k) {
		w[k]		+= v * v / 2;
		w[k + 1]	+= v * v / 2;
	} else {
		w[0]		+= v * v;
	}
	w[k + 1] += 2 * s * v;
	if (k < n - 1) {
		w[k + 1]	+= s * s / 2;
		w[k + 2]	+= s * s / 2;
	} else {
		w[n + 1]	+= s * s;
	}
	return w;
}

// a chain of n quadratics, whose joints are implied by the controls: the first and last controls lie along the end tangents and the rest are free, all by least squares
const chainMaker = (n: number): Maker => (p, u, t1, t2) => {
	const	p0 = p[0], p3 = p[p.length - 1], unknowns = 2 * n - 2;
	if (p.length < 2 * n)
		return;
	const	N = Array.from({length: unknowns}, () => new Array<number>(unknowns).fill(0)), g = new Array<number>(unknowns).fill(0);
	p.forEach((pt, i) => {
		const	w = chainWeights(n, u[i]);
		for (const c of ['x', 'y'] as const) {
			// the point's coordinate is base + the unknowns' coefficients dotted with them: a and b, then the free controls' x and y
			const	row = new Array<number>(unknowns).fill(0);
			const	base = w[0] * p0[c] + w[1] * p0[c] + w[n] * p3[c] + w[n + 1] * p3[c];
			row[0] = w[1] * t1[c];
			row[1] = w[n] * t2[c];
			for (let k = 2; k < n; k++)
				row[2 * k - 2 + (c === 'x' ? 0 : 1)] = w[k];
			for (let r = 0; r < unknowns; r++) {
				g[r] += row[r] * (pt[c] - base);
				for (let k = 0; k < unknowns; k++)
					N[r][k] += row[r] * row[k];
			}
		}
	});
	const	x = Matrix(N).inverse()?.mulVec(g);
	if (!x || !(x[0] > 0 && x[1] > 0))
		return;
	const	q = [p0.add(t1.scale(x[0])), ...Array.from({length: n - 2}, (_, k) => float2(x[2 + 2 * k], x[3 + 2 * k])), p3.add(t2.scale(x[1]))];
	return quadChain([p0, ...q.flatMap((c, k) => k ? [mid(q[k - 1], c), c] : [c]), p3]);
};

// one quadratic, whose control point is where the end tangents meet
const quadMaker: Maker = (p, _u, t1, t2) => {
	const	p0	= p[0], p3 = p[p.length - 1], den = t1.cross(t2);
	const	l1	= p3.sub(p0).cross(t2) / den, l2 = t1.cross(p3.sub(p0)) / den;
	return l1 > 0 && l2 > 0 ? quadChain([p0, p0.add(t1.scale(l1)), p3]) : undefined;
};

function distToSegment(q: float2, a: float2, b: float2) {
	const	ab = b.sub(a);
	return q.sub(a.add(ab.scale(Math.min(1, Math.max(0, q.sub(a).dot(ab) / (ab.lensq() || 1)))))).len();
}

// points along a polyline, vertices and between them no further than step apart
function densify(poly: float2[], step: number) {
	return poly.flatMap((b, i) => {
		const	a = poly[i - 1], n = a ? Math.max(1, Math.ceil(b.sub(a).len() / step)) : 1;
		return Array.from({length: n}, (_, m) => a ? lerp(a, b, (m + 1) / n) : b);
	});
}

// whether every point is within tol of the polyline, which runs the same way as they do: the chord one is near is near the last one's, so the search goes outward from there
// and stops at the first chord near enough; a chord whose box (grown by tol) leaves the point out is passed over without measuring it
function allNear(points: float2[], poly: float2[], tol: number) {
	const	chords = poly.length - 1;
	let		j = 0;
	return points.every(p => {
		const	near = (k: number) => {
			const	a = poly[k], b = poly[k + 1];
			return k >= 0 && k < chords
				&& p.x >= Math.min(a.x, b.x) - tol && p.x <= Math.max(a.x, b.x) + tol && p.y >= Math.min(a.y, b.y) - tol && p.y <= Math.max(a.y, b.y) + tol
				&& distToSegment(p, a, b) <= tol;
		};
		for (let d = 0; d <= chords; d++) {
			const	k = near(j + d) ? j + d : near(j - d) ? j - d : -1;
			if (k >= 0) {
				j = k;
				return true;
			}
		}
		return false;
	});
}

// whether the curve and the polyline of the points stay within tol of each other, all along both, however sparsely the points were sampled
function closeTo(f: Fitted, q: float2[], tol: number) {
	const	length	= q.reduce((sum, pt, i) => sum + (i ? pt.sub(q[i - 1]).len() : 0), 0);
	const	curve	= (step: number) => {
		const	n = Math.min(1024, Math.max(8, Math.ceil(length / step)));
		return Array.from({length: n + 1}, (_, i) => f.evaluate(i / n));
	};
	// most curves that do not fit are seen not to by looking along them coarsely
	return allNear(curve(4 * tol), q, tol) && (c => allNear(c, q, tol) && allNear(densify(q, tol), c, tol))(curve(tol));
}

// a single curve through the points, with the end tangents given, if one is within tol of all of them
function fitCurve(p: float2[], u: number[], t1: float2, t2: float2, tol: number, make: Maker) {
	for (let iter = 0; iter < 5; iter++) {
		const	f = make(p, u, t1, t2);
		if (!f)
			return;
		if (closeTo(f, p, tol))
			return f;
		u = u.map((t, i) => {
			const	q	= f.evaluate(t).sub(p[i]), v = f.tangent(t);
			const	den	= v.lensq() + q.dot(f.accel(t));
			return den ? Math.min(1, Math.max(0, t - q.dot(v) / den)) : t;
		});
	}
}

// the line from p[0] to p[n], if it is within tol of all the points
function fitLine(p: float2[], tol: number) {
	const	a	= p[0], d = p[p.length - 1].sub(a), len = d.len();
	return len > 0 && p.every(pt => {
		const	r = pt.sub(a), s = r.dot(d) / len;
		return s >= -tol && s <= len + tol && Math.abs(r.cross(d)) <= tol * len;
	});
}

// the longest pieces of samples, with the unit tangent at each, that are each a line or a curve within tol, with the breaks free to fall anywhere along them;
// `exact` gives what a stretch of samples already is (a piece that need not be fitted), where it is one
function fitSamples(p: float2[], t: float2[], tol: number, quad: boolean, exact: (i: number, j: number) => Emit | undefined, sink: CurveSink) {
	const	last	= p.length - 1;

	const	fit = (i: number, j: number): Emit | undefined => {
		const	known = exact(i, j);
		if (known)
			return known;

		const	q = p.slice(i, j + 1);
		if (fitLine(q, tol))
			return s => s.Line(q[0], q[j - i]);

		let		total = 0;
		const	u = q.map((pt, k) => total += k ? pt.sub(q[k - 1]).len() : 0).map(l => l / total);
		for (const make of quad ? [quadMaker, ...[2, 3, 4, 5, 6, 8].map(chainMaker)] : [cubicMaker]) {
			const	f = fitCurve(q, u, t[i], t[j].scale(-1), tol, make);
			if (f)
				return f.emit;
		}
	};

	for (let i = 0; i < last;) {
		let	good = i + 1, bad = last + 1;
		let	best = fit(i, good);

		// double the piece until a fit fails, then bisect between the last that worked and the first that did not
		while (good < last && bad > last) {
			const	k = Math.min(last, i + 2 * (good - i)), f = fit(i, k);
			if (f) {
				good = k;
				best = f;
			} else {
				bad = k;
			}
		}
		while (bad - good > 1) {
			const	k = (good + bad) >> 1, f = fit(i, k);
			if (f) {
				good = k;
				best = f;
			} else {
				bad = k;
			}
		}
		best!(sink);
		i = good;
	}
}

export interface SimplifyOptions {
	quadratic?:	boolean;	// lines and quadratics, rather than lines and cubics
	corner?:	number;		// a turn sharper than this (radians), seen over `window`, is a corner that is kept; a gentler one may be smoothed over
	window?:	number;		// how far (arc length) either side of a point its direction is taken over; 4 tol
	noisy?:		boolean;	// the points are samples with noise in them (a pointer's), so one sharp turn is one corner and not a run of them
}

// a contour as points along it, with the segments they came from
interface Flat {
	p:		float2[];
	tin:	(float2 | undefined)[];						// the direction a point is reached in, and left in, where the segment on that side gives it (a curve does; a short line does not)
	tout:	(float2 | undefined)[];
	segs:	{from: number, to: number, emit: Emit}[];	// the points each segment spans, and how it was written
	closed:		boolean;
}

function flatten(curve: curveVertex[], tol: number, window: number): Flat {
	const	flat: Flat = {p: [], tin: [], tout: [], segs: [], closed: true};
	const	add = (pt: float2, tin?: float2, tout = tin) => { flat.p.push(pt); flat.tin.push(tin); flat.tout.push(tout); };

	const	curveTo = (b: bezier3<float2>, emit: Emit) => {
		const	n = Math.min(64, Math.max(2, Math.ceil(b.c3.sub(b.c0).len() / (16 * tol)), Math.ceil(Math.sqrt(6 * Math.max(b.c2.sub(b.c1.scale(2)).add(b.c0).len(), b.c3.sub(b.c2.scale(2)).add(b.c1).len()) / tol))));
		const	from = flat.p.length - 1;
		flat.tout[from] = segmentDir(b, false);
		for (let m = 1; m < n; m++)
			add(b.evaluate(m / n), normalise(b.tangent(m / n)));
		add(b.c3, segmentDir(b, true), undefined);
		flat.segs.push({from, to: flat.p.length - 1, emit});
	};
	parseCurve(curve).run({
		Begin(a)			{ add(a); },
		Line(a, b)			{
			if (a.sub(b).lensq() > 0) {
				// a line shorter than a couple of windows says little of the way the path goes: a pointer's stroke is hundreds of them
				const	d = a.sub(b).len() < 2 * window ? undefined : normalise(b.sub(a));
				const	from = flat.p.length - 1;
				flat.tout[from] = d;
				add(b, d, undefined);
				flat.segs.push({from, to: flat.p.length - 1, emit: s => s.Line(a, b)});
			}
		},
		Bezier2(a, b, c)	{ curveTo(new bezier3(a, lerp(a, b, 2 / 3), lerp(c, b, 2 / 3), c), s => s.Bezier2(a, b, c)); },
		Bezier3(a, b, c, d)	{ curveTo(new bezier3(a, b, c, d), s => s.Bezier3(a, b, c, d)); },
		Arc(a, b, c, d)		{ for (const s of arcToCubics(ArcParams.make2off(a, b, c, d), a, d)) curveTo(new bezier3(s.c0, s.c1, s.c2, s.c3), e => e.Bezier3(s.c0, s.c1, s.c2, s.c3)); },
		Arc3(a, b, c)		{ for (const s of arcToCubics(ArcParams.make1off(a, b, c), a, c)) curveTo(new bezier3(s.c0, s.c1, s.c2, s.c3), e => e.Bezier3(s.c0, s.c1, s.c2, s.c3)); },
		End(open)			{ flat.closed = !open; },
	});
	return flat;
}

function simplifyFlat(flat: Flat, tol: number, options: SimplifyOptions, sink: CurveSink) {
	const	{closed, segs} = flat;
	const	corner	= options.corner ?? Math.PI / 6, w = options.window ?? 4 * tol;
	// a closed contour ends where it began, so that point is there once
	const	N		= flat.p.length - (closed ? 1 : 0);
	const	wrap	= (i: number) => closed ? ((i % N) + N) % N : Math.max(0, Math.min(N - 1, i));
	const	P		= (i: number) => flat.p[wrap(i)];
	// where one has got to, going one way from a point, once it has gone far enough (or can go no further)
	const	reach	= (i: number, side: 1 | -1, limit = N) => {
		let		j = i, d = 0;
		while (d < w && Math.abs(j - i) < limit && (closed || (j + side >= 0 && j + side < N))) {
			d += P(j + side).sub(P(j)).len();
			j += side;
		}
		return j;
	};
	const	joints	= new Set(segs.map(s => s.from % N));
	// how sharply the path turns at a joint, seen over the window either side of it
	const	turn	= (i: number) => {
		const	before = P(i).sub(P(reach(i, -1))), after = P(reach(i, 1)).sub(P(i));
		return before.lensq() > 0 && after.lensq() > 0 ? Math.acos(Math.max(-1, Math.min(1, normalise(before).dot(normalise(after))))) : 0;
	};
	const	turns	= new Map([...joints].map(i => [i, turn(i)] as const));
	// a corner is the sharpest turn in its neighbourhood, which one sharp turn would otherwise spread over several joints
	const	corners	= [...joints].filter(i => {
		const	a = turns.get(i)!;
		if (a <= corner || (!closed && (i === 0 || i === N - 1)))
			return false;
		for (let k = reach(i, -1); options.noisy && k <= reach(i, 1); k++) {
			const	b = turns.get(wrap(k));
			if (k !== i && b !== undefined && (b > a || (b === a && k < i)))
				return false;
		}
		return true;
	}).sort((a, b) => a - b);

	// the runs between corners, by where they begin and how many points they take
	const	runs: {start: number, length: number}[] = [];
	if (closed) {
		const	starts = corners.length ? corners : [0];
		// each run ends where the next begins, and the last where the first does
		starts.forEach((c, k) => runs.push({start: c, length: starts.length === 1 ? N + 1 : (starts[(k + 1) % starts.length] - c + N) % N + 1}));
	} else {
		const	ends = [0, ...corners, N - 1];
		ends.slice(1).forEach((e, k) => runs.push({start: ends[k], length: e - ends[k] + 1}));
	}

	sink.Begin(P(runs[0].start));
	for (const {start, length} of runs) {
		const	g	= (m: number) => wrap(start + m);
		const	p	= Array.from({length}, (_, m) => P(start + m));
		// a point's direction: exact inside a curve; elsewhere the way the path goes over a few tol either side, and only the way it goes on, or came, at the ends of a run
		const	t	= p.map((pt, m) => {
			// where the segments either side give it: both (at a joint, the mean of the two), or the one on the side the run is on at its ends
			const	tin = m ? flat.tin[g(m)] : undefined, tout = m < length - 1 ? flat.tout[g(m)] : undefined;
			const	known = tin && tout ? normalise(tin.add(tout)) : tin ?? tout;
			if (known)
				return known;
			const	a = m ? reach(start + m, -1, m) : start + m, b = m < length - 1 ? reach(start + m, 1, length - 1 - m) : start + m;
			const	d = P(b).sub(P(a));
			return d.lensq() ? normalise(d) : float2(1, 0);
		});
		// a piece of the run that is one of the segments is put out as it was
		const	known = new Map(segs.map(sg => [((sg.from - start) % N + N) % N, sg] as const));
		const	exact = (i: number, j: number) => {
			const	sg = known.get(i);
			return sg && sg.to - sg.from === j - i ? sg.emit : undefined;
		};
		fitSamples(p, t, tol, !!options.quadratic, exact, sink);
	}
	sink.End(!closed);
}

/**
 * Fewer control points for the same shape: the contours are flattened to points, and each stretch between corners is fitted again as the fewest lines and cubics
 * (or with `quadratic` quadratics) that stay within tol of it. A segment that cannot be merged with its neighbours is put out as it was; arcs become cubics.
 */
export function curveSimplify(curve: curveVertex[], tol: number, options: SimplifyOptions = {}) {
	const	out: curveVertex[] = [];
	for (let i = 0, j = 1; i < curve.length; j++) {
		if (j == curve.length || curve[j].flags === ON_BEGIN) {
			const	contour = curve.slice(i, j), flat = flatten(contour, tol, options.window ?? 4 * tol);
			let		simple: curveVertex[] = [];
			if (flat.p.length > 1)
				simplifyFlat(flat, tol, options, curveMaker(simple));
			if (options.quadratic)
				simple = bezier2Curve(stripImpliedPoints(simple), tol);
			// a contour that is already as compact as can be found is kept as it was
			const	keep = simple.length >= contour.length && !(options.quadratic && contour.some(v => v.flags > OFF_BEZ2));
			out.push(...(keep ? contour : simple));
			i = j;
		}
	}
	return out;
}

export function curveDistance(p: float2, curve: bezier2Curve): number {
	let d2 = Infinity, crossings = 0;

	parseCurve(curve).run({
		Line(a, b) {
			const line = new line2(a, b);
			d2 = Math.min(d2, line.distanceSq(p));
			if (line.crossings(p))
				++crossings;
		},
		Bezier2(a, b, c) {
			const bez = new bezier2(a, b, c);
			d2 = Math.min(d2, bezierDistanceSq(p, bez));
			crossings += bezierCrossings(p, bez);
		},
		Bezier3(a, b, c, d)	{
			const bez = new bezier3(a, b, c, d);
			d2 = Math.min(d2, bezierDistanceSq(p, bez));
			crossings += bezierCrossings(p, bez);
		},
		Arc(a, b, c, d)		{
			const ap = ArcParams.make2off(a, b, c, d).ArcShape(a, d);
			d2 = Math.min(d2, ap.distanceSq(p));
			crossings += ap.crossings(p);
		},
		Arc3(a, b, c)		{
			const ap = ArcParams.make1off(a, b, c).ArcShape(a, c);
			d2 = Math.min(d2, ap.distanceSq(p));
			crossings += ap.crossings(p);
		},
	});

	// d2 can come out a rounding error below zero for a point on the curve itself
	return (crossings & 1 ? -1 : 1) * Math.sqrt(Math.max(d2, 0));
}

// the signed number of times a ray from p towards +x crosses a quadratic or cubic bezier. Each piece between two
// y-turning points crosses at most once, and is judged by the same half-open rule as crossesRay, so a crossing at a
// vertex two segments share falls to the one that starts there, and a tangency or a spike contributes nothing
export function bezierWinding(p: float2, bez: bezier2<float2> | bezier3<float2>) {
	const	s		= bez.spline().sub(p);
	const	x		= s.map(c => c.x), y = s.map(c => c.y);
	const	turns	= [0, ...y.deriv().realRoots().filter(t => t > 1e-9 && t < 1 - 1e-9).sort((a, b) => a - b), 1];
	let		w		= 0;
	for (let k = 1; k < turns.length; k++) {
		const	t0	= turns[k - 1], t1 = turns[k];
		const	y0	= y.evaluate(t0), y1 = y.evaluate(t1);
		if ((y0 <= 0) !== (y1 > 0))
			continue;
		// monotone in y between the turns, so bisection finds its one crossing
		let		a	= t0, b = t1;
		for (let i = 0; i < 40; i++) {
			const	m	= (a + b) / 2;
			if ((y.evaluate(m) <= 0) === (y0 <= 0))
				a = m;
			else
				b = m;
		}
		if (x.evaluate((a + b) / 2) > 0)
			w += y1 > y0 ? 1 : -1;
	}
	return w;
}

/**
 * The winding number of a path round p: plus one for each time it runs anticlockwise about p, minus one clockwise. A
 * point is inside under the non-zero rule where this is not zero, which is what fonts and SVG fill by.
 */
export function curveWinding(p: float2, curve: curveVertex[] | CurveSource): number {
	// where the ray runs along an edge the count depends on the convention rather than the geometry, so the query is
	// nudged a hair off the point asked about; the winding is constant across the neighbourhood of any point that is
	// not itself on the path, so the answer is the one that belongs to the point
	const	q	= p.add(float2(0, 1e-12 * (1 + Math.abs(p.x) + Math.abs(p.y))));
	let		w	= 0;
	(Array.isArray(curve) ? parseCurve(curve) : curve).run({
		Line(a, b)			{
			if (crossesRay(q, a, b))
				w += b.y > a.y ? 1 : -1;
		},
		Bezier2(a, b, c)	{ w += bezierWinding(q, new bezier2(a, b, c)); },
		Bezier3(a, b, c, d)	{ w += bezierWinding(q, new bezier3(a, b, c, d)); },
		Arc(a, b, c, d)		{ w += ArcParams.make2off(a, b, c, d).ArcShape(a, d).winding(q); },
		Arc3(a, b, c)		{ w += ArcParams.make1off(a, b, c).ArcShape(a, c).winding(q); },
	});
	return w;
}


export function curveSupport(source: CurveSource, dir: float2): number {
	let dmin	= 1e9;

	const along = (p: float2) => float2(dir.dot(p), dir.cross(p));

	source.run({
		Line(a, b) 			{
			const line = new line2(a, b);
			dmin = Math.min(dmin, line.support(dir));
		},
		Bezier2(a, b, c) 		{
			//so dir becomes [1,0]
			const bez = new bezier2(along(a), along(b), along(c));
			const roots	= bez.spline().map(c => c.y).realRoots();
			if (roots.length)
				dmin = Math.min(dmin, roots[0]);
		},
		Bezier3(a, b, c, d)	{
			//so dir becomes [1,0]
			const bez = new bezier3(along(a), along(b), along(c), along(d));
			const roots	= bez.spline().map(c => c.y).realRoots();
			if (roots.length)
				dmin = Math.min(dmin, roots[0]);
		},
		Arc(a, b, c, d) 		{
			//so dir becomes [1,0]
			const ap = ArcParams.make2off(a, b, c, d).ArcShape(a, d);
			dmin = Math.min(dmin, ap.support(dir));
		},
		Arc3(a, b, c) 			{
			const ap = ArcParams.make1off(a, b, c).ArcShape(a, c);
			dmin = Math.min(dmin, ap.support(dir));
		}
	});
	return dmin;
}

//-----------------------------------------------------------------------------
//	Fill
//-----------------------------------------------------------------------------

export const FILL = {
	SOLID:		0,
	LINEAR:		1,
	SWEEP:		2,
	RADIAL: 	3,
} as const;

export const EXTEND = {
	PAD:		0,	 // Use nearest color stop
	REPEAT: 	1,	 // Repeat from farthest color stop
	REFLECT:	2,	 // Mirror color line from nearest end
} as const;
export type EXTEND = typeof EXTEND[keyof typeof EXTEND];

export interface ColorStop {
	color:	color,
	stop:	number;
}

export interface Gradient {
	stops:		ColorStop[];
	extend:		EXTEND;
	transform:	float2x3;
}

export type Fill =
	{type: typeof FILL.SOLID,	color: color}
|	{type: typeof FILL.LINEAR,	p0: float2, p1: float2, p2: float2, gradient: Gradient}
|	{type: typeof FILL.SWEEP,	p0: float2, angle0: number, angle1: number, gradient: Gradient}
|	{type: typeof FILL.RADIAL,	c0: circle, c1: circle, gradient: Gradient}


export interface Layer {
	curve:		curveVertex[];
	fill:		Fill;
};
