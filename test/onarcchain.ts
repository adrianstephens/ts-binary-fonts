import { curveVertex, parseCurve, ON_BEGIN, ON_ARC } from '../src/curves';
const v = curveVertex, r = 5;
for (const n of [4, 8]) {
	const curve = Array.from({length: n}, (_, i) => v(r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n), i === 0 ? ON_BEGIN : ON_ARC));
	const calls: string[] = [];
	const f = (p: {x: number, y: number}) => `(${p.x.toFixed(1)},${p.y.toFixed(1)})`;
	parseCurve(curve).run({
		Line(a, b)		{ calls.push(`Line ${f(a)}->${f(b)}`); },
		Arc3(a, b, c)	{ calls.push(`Arc3 ${f(a)} tangent via ${f(b)} -> ${f(c)}`); },
	});
	console.log(n, 'points on a circle of radius', r, '\n  ' + calls.join('\n  '));
}
