import { float2, float2x3 } from '@isopodlabs/maths/vector';
import { ArcParams } from '../src/curves';

// every flattened point lies on the arc, and no chord sags more than the tolerance
function check(a: float2, b: float2, c: float2, d: float2, tol: number) {
	const arc = ArcParams.make2off(a, b, c, d).ArcShape(a, d);
	const out = [a];
	arc.flatten(out, tol);
	let worst = 0;
	for (let i = 1; i < out.length; i++) {
		const mid = out[i - 1].add(out[i]).scale(0.5);
		const u = arc.iframe.mulPos(mid);
		worst = Math.max(worst, Math.abs(1 - u.len()) * Math.max(arc.frame.x.len(), arc.frame.y.len()));
	}
	const end = out[out.length - 1].sub(d).len();
	console.log(out.length, 'points, worst sag', worst.toFixed(4), 'end error', end.toExponential(2));
	if (worst > tol * 1.05 || end > 1e-6 * (1 + d.len()))
		throw new Error('arc flatten out of tolerance');
}
check(float2(0, 0), float2(0, 50), float2(100, 50), float2(100, 0), 0.1);
check(float2(0, 0), float2(0, 20), float2(200, 90), float2(150, 0), 0.05);
