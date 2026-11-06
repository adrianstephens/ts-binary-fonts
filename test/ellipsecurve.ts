import { curveVertex, curveFlatten, ON_BEGIN, ON_CURVE, OFF_ARC } from '../src/curves';

const v = curveVertex;
function check(name: string, curve: ReturnType<typeof v>[], rx: number, ry: number) {
	const [poly] = curveFlatten(curve, 0.01);
	const worst = Math.max(...poly.map(p => Math.abs(Math.hypot(p.x / rx, p.y / ry) - 1) * Math.min(rx, ry)));
	console.log(name, poly.length, 'points, worst radial error', worst.toExponential(2));
	if (worst > 0.011) throw new Error(name + ' is not the ellipse');
}
// circle: two half circles, one off-curve point each
check('circle', [v(-5, 0, ON_BEGIN), v(-5, 5, OFF_ARC), v(5, 0, ON_CURVE), v(5, -5, OFF_ARC)], 5, 5);
// ellipse: two half ellipses, two off-curve points each, at 2*ry
check('ellipse', [v(-8, 0, ON_BEGIN), v(-8, -6, OFF_ARC), v(8, -6, OFF_ARC), v(8, 0, ON_CURVE), v(8, 6, OFF_ARC), v(-8, 6, OFF_ARC)], 8, 3);
