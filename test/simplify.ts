import { float2, lerp } from '@isopodlabs/maths/vector';
import * as fontbin from '../dist';

// simplifyCurve keeps every contour within tol of the original while using fewer vertices
const FONT	= '/System/Library/Fonts/Supplemental/STIXGeneral.otf';
const TOL	= 1;	// font units
const STEPS	= 64;

function flatten(curve: fontbin.curveVertex[]) {
	const pts: float2[][] = [];
	fontbin.parseCurve(fontbin.bezier3Curve(curve, 1e-3)).run({
		Begin(a)			{ pts.push([a]); },
		Line(_a, b)			{ pts[pts.length - 1].push(b); },
		Bezier2(a, b, c)	{ for (let i = 1; i <= STEPS; i++) pts[pts.length - 1].push(lerp(lerp(a, b, i / STEPS), lerp(b, c, i / STEPS), i / STEPS)); },
		Bezier3(a, b, c, d)	{ for (let i = 1; i <= STEPS; i++) {
			const t = i / STEPS;
			pts[pts.length - 1].push(lerp(lerp(lerp(a, b, t), lerp(b, c, t), t), lerp(lerp(b, c, t), lerp(c, d, t), t), t));
		} },
	});
	return pts.flat();
}

function distToPolyline(p: float2, poly: float2[]) {
	let d = Infinity;
	for (let i = 1; i < poly.length; i++) {
		const a = poly[i - 1], ab = poly[i].sub(a), l = ab.lensq();
		const t = l ? Math.min(1, Math.max(0, p.sub(a).dot(ab) / l)) : 0;
		d = Math.min(d, p.sub(a.add(ab.scale(t))).len());
	}
	return d;
}

// the farthest any point of either curve is from the other (the polylines are fine enough to stand for the curves)
function deviation(a: fontbin.curveVertex[], b: fontbin.curveVertex[]) {
	const pa = flatten(a), pb = flatten(b);
	return Math.max(pa.reduce((m, p) => Math.max(m, distToPolyline(p, pb)), 0), pb.reduce((m, p) => Math.max(m, distToPolyline(p, pa)), 0));
}

function checkCircle() {
	const r = 50, n = 64, tol = 0.1;
	const circle = Array.from({length: n}, (_, i) => fontbin.curveVertex(r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n), i ? fontbin.ON_CURVE : fontbin.ON_BEGIN));
	const simple = fontbin.simplifyCurve(circle, tol);
	const dev = deviation(circle, simple);
	console.log(`circle: ${circle.length} -> ${simple.length} vertices, deviation ${dev.toFixed(3)}`);
	if (simple.length > 16 || dev > tol + 0.1)
		throw new Error('circle did not simplify well');

	const square = [[0, 0], [10, 0], [20, 0], [20, 10], [20, 20], [0, 20]].map(([x, y], i) => fontbin.curveVertex(x, y, i ? fontbin.ON_CURVE : fontbin.ON_BEGIN));
	const sq = fontbin.simplifyCurve(square, tol);
	if (sq.length != 4 || sq.some(v => v.flags > fontbin.ON_CURVE))
		throw new Error(`collinear lines did not merge: ${JSON.stringify(sq)}`);
}

// a stroke as a pointer gives it, 3 pixels apart and a pixel unsteady, comes back as a few curves that stay near it, with a sharp turn kept
function checkStroke() {
	let seed = 7;
	const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
	const stroke = (at: (t: number) => number[], length: number) =>
		Array.from({length: Math.floor(length / 3) + 1}, (_, i) => { const p = at(i * 3 / length); return float2(p[0] + noise() * 1.6, p[1] + noise() * 1.6); });
	const tol = 2;
	const cases: [string, float2[], number][] = [
		['arc', stroke(t => [100 + 80 * Math.cos(Math.PI * t), 100 + 80 * Math.sin(Math.PI * t)], 250), 8],
		['corner', stroke(t => t < 0.5 ? [20 + t * 160, 20 + t * 160] : [100 + (t - 0.5) * 160, 100 - (t - 0.5) * 160], 230), 5],
	];
	for (const [name, points, most] of cases) {
		const fitted = fontbin.simplifyCurve(points.map((p, i) => fontbin.curveVertex(p.x, p.y, i ? i == points.length - 1 ? fontbin.ON_END : fontbin.ON_CURVE : fontbin.ON_BEGIN)), tol, {corner: Math.PI / 3, noisy: true});
		const dev = Math.max(...points.map(p => distToPolyline(p, flatten(fitted))));
		console.log(`stroke ${name}: ${points.length} points -> ${fitted.length} vertices, farthest point ${dev.toFixed(2)}`);
		if (fitted.length > most || dev > tol * 1.25 || fitted[0].flags !== fontbin.ON_BEGIN || fitted[fitted.length - 1].flags !== fontbin.ON_END)
			throw new Error(`stroke ${name} did not fit well`);
	}
}

async function checkFont(file: string, quadratic: boolean) {
	const loaded = await fontbin.loadFile(file);
	const font = loaded instanceof fontbin.Font ? loaded : (loaded as any)?.fonts?.[0];
	if (!(font instanceof fontbin.Font))
		throw new Error(`${file} did not load as a font`);

	let before = 0, after = 0, worst = 0, count = 0;
	for (let id = 0; id < font.numGlyphs(); id += 23) {
		const curve = font.getGlyphCurves(id);
		if (!curve.length)
			continue;
		const simple = fontbin.simplifyCurve(curve, TOL, {quadratic});
		const dev = deviation(curve, simple);
		before += curve.length;
		after += simple.length;
		worst = Math.max(worst, dev);
		++count;
		if (dev > TOL * 1.1)
			throw new Error(`glyph ${id}: deviation ${dev} exceeds ${TOL}`);
		if (quadratic && simple.some(v => v.flags > fontbin.OFF_BEZ2))
			throw new Error(`glyph ${id}: cubic vertices remain`);
	}
	console.log(`${file.split('/').pop()}${quadratic ? ' (quadratic)' : ''}: ${count} glyphs: vertices ${before} -> ${after}, worst deviation ${worst.toFixed(3)}`);
}

(async() => {
	checkCircle();
	checkStroke();
	await checkFont(FONT, false);
	await checkFont(FONT, true);
	await checkFont(__dirname + '/ALGER.TTF', true);
})();
