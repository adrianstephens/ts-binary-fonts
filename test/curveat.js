// parseCurve tells a sink where each of a segment's points is in the curve, and -1 for one that is implied between two controls.
//   node test/curveat.js
const { parseCurve, curveVertex, ON_BEGIN, ON_CURVE, ON_END, OFF_BEZ2, OFF_BEZ3 } = require('../dist/index.js');

let bad = 0;
const check = (ok, msg) => { if (!ok) { console.log(`   FAIL: ${msg}`); bad++; } };
const at = curve => { const out = []; parseCurve(curve).run({Line: (_a, _b, a) => out.push(['L', a]), Bezier2: (_a, _b, _c, a) => out.push(['Q', a]), Bezier3: (_a, _b, _c, _d, a) => out.push(['C', a])}); return JSON.stringify(out); };
const v = (flags, n = 0) => curveVertex(n, n, flags);

check(at([v(ON_BEGIN), v(ON_CURVE, 1), v(ON_CURVE, 2)]) === '[["L",[0,1]],["L",[1,2]],["L",[2,0]]]', 'a closed polygon, closing back to the begin point');
check(at([v(ON_BEGIN), v(ON_CURVE, 1), v(ON_END, 2)]) === '[["L",[0,1]],["L",[1,2]]]', 'an open one is not closed');
check(at([v(ON_BEGIN), v(OFF_BEZ2, 1), v(ON_CURVE, 2), v(ON_CURVE, 3)]) === '[["Q",[0,1,2]],["L",[2,3]],["L",[3,0]]]', 'a quadratic');
check(at([v(ON_BEGIN), v(OFF_BEZ2, 1), v(OFF_BEZ2, 2), v(ON_CURVE, 3)]) === '[["Q",[0,1,-1]],["Q",[-1,2,3]],["L",[3,0]]]', 'two controls in a row have an implied point between them');
check(at([v(ON_BEGIN), v(OFF_BEZ3, 1), v(OFF_BEZ3, 2), v(ON_CURVE, 3), v(ON_CURVE, 4)]) === '[["C",[0,1,2,3]],["L",[3,4]],["L",[4,0]]]', 'a cubic');
console.log(bad ? `${bad} failed` : 'curve indices ok');
process.exit(bad ? 1 : 0);
