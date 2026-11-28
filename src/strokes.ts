// Glyphs as strokes: the centre lines of a glyph's filled area (its medial axis), each point with how far the outline is from it (the
// stroke's half width there), pruned of the little branches every corner makes and joined through junctions where a line runs straight
// on. The glyph is then the union of discs along its strokes. The medial axis is found from the Voronoi diagram of points close together
// round the outline (the circumcentres of their Delaunay triangles): the diagram's corners inside the glyph lie on it, each as far from
// the outline as from the points it is the corner of.

import { delaunay } from '@isopodlabs/maths/geometry';
import { curveVertex, curveFlatten } from './curves.js';

/** A point of a stroke: where its centre line is, and the half width there */
export type StrokePoint = [x: number, y: number, r: number];

export interface StrokeOptions {
	spacing?:	number;		// of the em: how close together the points round the outline are, and those along a stroke
	prune?:		number;		// a branch to an end is kept only if it is longer than this many times the half width where it leaves its junction
	straight?:	number;		// degrees: lines through a junction this near to straight on are one stroke
	corner?:	number;		// degrees: a stroke is cut where it turns more than this within `reach` (or twice its half width) either side
	reach?:		number;		// of the em
	spur?:		number;		// an open stroke hanging off another and shorter than this many of its half widths is dropped
}
const DEFAULTS: Required<StrokeOptions> = {spacing: 0.004, prune: 1.6, straight: 40, corner: 120, reach: 0.03, spur: 4};

const dist	= (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const median	= (v: number[]) => {
	const	s = [...v].sort((a, b) => a - b), m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// points every `h` round a closed polyline from its start, each with the direction of the polyline there
function sampleRing(ring: number[][], h: number) {
	const	closed	= [...ring, ring[0]];
	const	at		= [0];
	for (let i = 1; i < closed.length; i++)
		at.push(at[i - 1] + dist(closed[i - 1], closed[i]));
	const	length	= at[at.length - 1], n = Math.max(8, Math.floor(length / h)), out: number[][] = [];
	for (let k = 0, i = 1; k < n; k++) {
		const	s = k * length / n;
		while (at[i] < s)
			i++;
		const	t = (s - at[i - 1]) / ((at[i] - at[i - 1]) || 1), a = closed[i - 1], b = closed[i], l = dist(a, b) || 1;
		out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / l, (b[1] - a[1]) / l]);
	}
	return out;
}

// how many times the polylines go round (x, y), anticlockwise positive
function winding(rings: number[][][], x: number, y: number) {
	let		w = 0;
	for (const ring of rings) {
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
			const	[ax, ay] = ring[j], [bx, by] = ring[i];
			const	side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
			if (ay <= y && by > y && side > 0)
				w++;
			else if (ay > y && by <= y && side < 0)
				w--;
		}
	}
	return w;
}

interface Axis {X: number[][], r: number[], near: Map<number, Set<number>>}

// the medial axis of what the polylines fill (by the non-zero rule): its points, their distances from the outline, and which are joined.
// The points round the outline are those of the polylines with the area on one side of them and not the other: so none where contours
// overlap, or along a spike that goes out and back
function medial(rings: number[][][], h: number, upm: number): Axis {
	const	off		= 1e-6 * upm;
	const	P		= rings.flatMap(ring => sampleRing(ring, h)).filter(([x, y, dx, dy]) =>
		(winding(rings, x - dy * off, y + dx * off) !== 0) !== (winding(rings, x + dy * off, y - dx * off) !== 0));
	const	{triangles, halfedges} = delaunay(P.flatMap(p => [p[0], p[1]]));
	const	T		= triangles.length / 3;
	const	X: number[][] = [], r: number[] = [], node = new Int32Array(T).fill(-1);
	// a circumcentre shared by neighbouring triangles (points round one circle) is one corner of the diagram, as Voronoi has it
	const	root	= new Int32Array(T).map((_, t) => t);
	const	find	= (t: number): number => root[t] === t ? t : (root[t] = find(root[t]));
	const	centre	= Array.from({length: T}, (_, t) => {
		const	[a, b, c] = [triangles[3 * t], triangles[3 * t + 1], triangles[3 * t + 2]].map(i => P[i]);
		const	bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1], d = 2 * (bx * cy - by * cx);
		const	ux = (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / d, uy = (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / d;
		return [a[0] + ux, a[1] + uy, Math.min(...[a, b, c].map(p => Math.hypot(a[0] + ux - p[0], a[1] + uy - p[1])))];
	});
	const	inside	= centre.map(([x, y]) => winding(rings, x, y) !== 0);
	for (let e = 0; e < halfedges.length; e++) {
		const	o = halfedges[e], s = Math.floor(e / 3), t = Math.floor(o / 3);
		if (o > e && inside[s] && inside[t] && dist(centre[s], centre[t]) <= 1e-9 * (1 + Math.abs(centre[s][0]) + Math.abs(centre[s][1])))
			root[find(s)] = find(t);
	}
	for (let t = 0; t < T; t++) {
		const	k = find(t);
		if (inside[t] && node[k] < 0) {
			node[k] = X.length;
			X.push(centre[k].slice(0, 2));
			r.push(centre[k][2]);
		}
	}
	const	near = new Map<number, Set<number>>(X.map((_, i) => [i, new Set<number>()]));
	for (let e = 0; e < halfedges.length; e++) {
		const	o = halfedges[e], s = Math.floor(e / 3), t = Math.floor(o / 3);
		if (o > e && inside[s] && inside[t]) {
			const	a = node[find(s)], b = node[find(t)];
			if (a !== b) {
				near.get(a)!.add(b);
				near.get(b)!.add(a);
			}
		}
	}
	return {X, r, near};
}

// takes off, again and again, branches to an end that are short for the half width where they leave their junction (a corner's, mostly)
function prune({X, r, near}: Axis, ratio: number) {
	const	out		= new Map([...near].map(([k, v]) => [k, new Set(v)]));
	for (let changed = true; changed;) {
		changed = false;
		for (const leaf of [...out].filter(([, v]) => v.size === 1).map(([k]) => k)) {
			if (out.get(leaf)?.size !== 1)
				continue;
			const	path = [leaf];
			let		prev = -1, at = leaf, length = 0;
			while (out.get(at)!.size <= 2) {
				const	next = [...out.get(at)!].find(k => k !== prev);
				if (next === undefined)
					break;
				length += dist(X[next], X[at]);
				prev	= at;
				at		= next;
				path.push(at);
				if (out.get(at)!.size !== 2)
					break;
			}
			if (out.get(at)!.size >= 3 && length < ratio * r[at]) {
				for (const k of path.slice(0, -1)) {
					for (const j of out.get(k)!)
						out.get(j)?.delete(k);
					out.delete(k);
				}
				changed = true;
			}
		}
	}
	return out;
}

// the pruned axis as branches: runs of points from a junction or end to the next, and rings with neither (an O's)
function branches(near: Map<number, Set<number>>) {
	const	key		= new Set([...near].filter(([, v]) => v.size !== 2).map(([k]) => k));
	const	seen	= new Set<string>(), out: number[][] = [];
	for (const s of key) {
		for (const first of near.get(s)!) {
			if (seen.has(`${s},${first}`))
				continue;
			const	path = [s, first];
			let		prev = s, at = first;
			while (!key.has(at)) {
				const	next = [...near.get(at)!].find(k => k !== prev);
				if (next === undefined)
					break;
				prev	= at;
				at		= next;
				path.push(at);
				if (at === s)
					break;
			}
			seen.add(`${path[0]},${path[1]}`);
			seen.add(`${path[path.length - 1]},${path[path.length - 2]}`);
			out.push(path);
		}
	}
	const	on		= new Set(out.flat());
	const	left	= new Set([...near.keys()].filter(k => !on.has(k)));
	for (const s of left) {
		left.delete(s);
		const	path = [s];
		let		prev = -1, at = s;
		for (;;) {
			const	next = [...near.get(at)!].find(k => k !== prev && k !== path[0] || (path.length > 2 && k === path[0]));
			if (next === undefined)
				break;
			prev	= at;
			at		= next;
			path.push(at);
			left.delete(at);
			if (at === path[0])
				break;
		}
		out.push(path);
	}
	return out;
}

// the branches joined through junctions where they run straight on: lists of point indices (a closed stroke ends where it began)
function join({X, r}: Axis, near: Map<number, Set<number>>, straight: number) {
	const	bs		= branches(near);
	const	ends	= new Map<number, [number, number][]>();
	bs.forEach((b, i) => {
		if (b[0] !== b[b.length - 1]) {
			for (const [k, e] of [[b[0], 0], [b[b.length - 1], 1]] as const)
				ends.set(k, [...(ends.get(k) ?? []), [i, e]]);
		}
	});
	// the direction a branch leaves its end e by: towards its point a few half widths along
	const	leaving	= ([i, e]: [number, number]) => {
		const	b = e === 0 ? bs[i] : [...bs[i]].reverse();
		let		d = 0, at = b[0];
		for (const k of b.slice(1)) {
			d	+= dist(X[k], X[at]);
			at	= k;
			if (d >= 1.5 * r[b[0]])
				break;
		}
		const	vx = X[at][0] - X[b[0]][0], vy = X[at][1] - X[b[0]][1], l = Math.hypot(vx, vy) + 1e-9;
		return [vx / l, vy / l];
	};
	const	id		= ([i, e]: [number, number]) => i * 2 + e;
	const	on		= new Map<number, [number, number]>();
	for (const es of ends.values()) {
		const	pairs = es.flatMap((a, x) => es.slice(x + 1).filter(b => a[0] !== b[0]).map(b => {
			const	la = leaving(a), lb = leaving(b);
			return {s: -(la[0] * lb[0] + la[1] * lb[1]), a, b};
		})).sort((p, q) => q.s - p.s);
		const	used = new Set<number>();
		for (const {s, a, b} of pairs) {
			if (s >= straight && !used.has(id(a)) && !used.has(id(b))) {
				on.set(id(a), b);
				on.set(id(b), a);
				used.add(id(a));
				used.add(id(b));
			}
		}
	}
	const	out: number[][] = [], done = new Set<number>();
	bs.forEach((_, i) => {
		if (done.has(i))
			return;
		// back to where this stroke begins, then forward along it
		let		at = i, e = 0;
		while (on.has(id([at, e]))) {
			const	[nb, ne] = on.get(id([at, e]))!;
			at	= nb;
			e	= 1 - ne;
			if (at === i)
				break;
		}
		const	path: number[] = [];
		for (let cur = at, ce = e;;) {
			done.add(cur);
			const	b = ce === 0 ? bs[cur] : [...bs[cur]].reverse();
			path.push(...(path.length ? b.slice(1) : b));
			const	next = on.get(id([cur, 1 - ce]));
			if (!next || done.has(next[0]))
				break;
			[cur, ce] = next;
		}
		out.push(path);
	});
	return out;
}

// a stroke's points evenly along it, every h
function resample({X, r}: Axis, path: number[], h: number): StrokePoint[] {
	const	at = [0];
	for (let i = 1; i < path.length; i++)
		at.push(at[i - 1] + dist(X[path[i - 1]], X[path[i]]));
	const	length = at[at.length - 1], n = Math.max(2, Math.round(length / h) + 1), out: StrokePoint[] = [];
	for (let k = 0, i = 1; k < n; k++) {
		const	s = k * length / (n - 1);
		while (i < path.length - 1 && at[i] < s)
			i++;
		const	t = Math.min(1, Math.max(0, (s - at[i - 1]) / ((at[i] - at[i - 1]) || 1))), a = path[i - 1], b = path[i];
		out.push([X[a][0] + (X[b][0] - X[a][0]) * t, X[a][1] + (X[b][1] - X[a][1]) * t, r[a] + (r[b] - r[a]) * t]);
	}
	return out;
}

// a stroke cut where it turns more than `corner` degrees within `reach` either side, or twice its half width if more (a rounded apex
// turns no tighter than the stroke is wide)
function corners(s: StrokePoint[], h: number, upm: number, o: Required<StrokeOptions>) {
	const	w = Math.max(2, Math.round(Math.max(o.reach * upm, 2 * median(s.map(p => p[2]))) / h));
	if (s.length < 2 * w + 3)
		return [s];
	const	a: number[] = [];
	for (let i = 1; i < s.length; i++) {
		const	angle = Math.atan2(s[i][1] - s[i - 1][1], s[i][0] - s[i - 1][0]);
		a.push(a.length ? angle + 2 * Math.PI * Math.round((a[a.length - 1] - angle) / (2 * Math.PI)) : angle);
	}
	const	turn = s.map((_, i) => i >= w && i < s.length - w ? Math.abs(a[i + w - 1] - a[i - w]) : 0);
	const	cut: number[] = [];
	for (let i = w; i < s.length - w;) {
		if (turn[i] * 180 / Math.PI > o.corner) {
			const	j = i + turn.slice(i, i + 2 * w).reduce((best, t, k, all) => t > all[best] ? k : best, 0);
			cut.push(j);
			i = j + 2 * w;
		} else {
			i++;
		}
	}
	return [0, ...cut].map((c, k) => s.slice(c, cut[k] ?? s.length)).filter(p => p.length > 1);
}

// without the spurs: open strokes shorter than `spur` half widths with an end on another stroke (left where pruning stops, at terminals
// and serifs). A short stroke on its own, a dot, stays
function spurs(ss: StrokePoint[][], h: number, spur: number) {
	if (!spur || ss.length < 2)
		return ss;
	let		out = [...ss];
	for (const s of ss) {
		const	closed = s.length > 3 && dist(s[0], s[s.length - 1]) <= 1.5 * h;
		const	length = s.slice(1).reduce((t, p, i) => t + dist(s[i], p), 0);
		if (closed || length >= spur * median(s.map(p => p[2])))
			continue;
		const	others = out.filter(t => t !== s);
		if (others.length && others.flat().some(p => Math.min(dist(p, s[0]), dist(p, s[s.length - 1])) <= 2 * h))
			out = others;
	}
	return out;
}

/** A glyph's strokes: the centre lines of what its contours fill (by the non-zero rule, overlaps and all, in font units of an em of
 *  `upm`), with their half widths */
export function glyphStrokes(curve: curveVertex[], upm: number, options: StrokeOptions = {}): StrokePoint[][] {
	const	o		= {...DEFAULTS, ...options}, h = o.spacing * upm;
	const	rings	= curveFlatten(curve, 1e-4 * upm).map(ring => ring.map(p => [p.x, p.y]));
	if (!rings.length)
		return [];
	const	axis	= medial(rings, h, upm);
	const	near	= o.prune ? prune(axis, o.prune) : axis.near;
	const	ss		= spurs(join(axis, near, Math.cos(o.straight * Math.PI / 180)).filter(p => p.length > 1).map(p => resample(axis, p, h)), h, o.spur);
	return ss.flatMap(s => corners(s, h, upm, o));
}
