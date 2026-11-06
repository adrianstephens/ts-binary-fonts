// Replacing the image of a glyph in an sbix font (Apple Color Emoji, where macOS has it): the font is written, read again, and the
// glyph must have the new image, every other glyph the one it had, and undo and redo must go back and forth.
//   node test/glyphimage.js [font.ttc|ttf]
const { load, loadFile, Font, TTF_OTF } = require('../dist/index.js');
const { float2 } = require('@isopodlabs/maths/vector');

const FILE = process.argv[2] ?? '/System/Library/Fonts/Apple Color Emoji.ttc';
let bad = 0;
const check = (ok, msg) => { if (!ok) { console.log(`   FAIL: ${msg}`); bad++; } };
const same = (a, b) => !!a && !!b && a.type === b.type && a.originOffset.x === b.originOffset.x && a.originOffset.y === b.originOffset.y && Buffer.compare(a.data, b.data) === 0;

(async () => {
	const loaded = await loadFile(FILE);
	const font = loaded instanceof Font ? loaded : loaded.fonts[0];
	const ppem = Math.min(...font.sbix.strikes.map(s => s.ppem));
	const ids = font.sbix.strikes.find(s => s.ppem === ppem).glyphs.flatMap((g, id) => g.type === 'png ' ? [id] : []).slice(10, 13);
	const [target, other, bystander] = ids;
	const keep = id => ({...font.getGlyphImage(id, ppem)});
	const was = {target: keep(target), other: keep(other), bystander: keep(bystander)};

	// another glyph's picture, moved
	const image = {type: 'png ', originOffset: float2(3, -4), data: font.getGlyphImage(other, ppem).data};
	const {undo, redo} = font.setGlyphImage(target, ppem, image);
	check(same(font.getGlyphImage(target, ppem), image), 'the font has the new image');
	check(font.modified.has('sbix'), 'the sbix table is marked as changed');

	const bytes = TTF_OTF.write(font);
	const again = await load(bytes);
	check(same(again.getGlyphImage(target, ppem), image), 'a font written and read again has the new image');
	check(same(again.getGlyphImage(other, ppem), was.other) && same(again.getGlyphImage(bystander, ppem), was.bystander), 'the others are as they were');
	check(again.sbix.strikes.length === font.sbix.strikes.length, 'every strike was written');
	// the checksum adjustment makes the whole file's checksum a fixed number
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength & ~3);
	let sum = 0;
	for (let i = 0; i < view.byteLength; i += 4)
		sum = (sum + view.getUint32(i)) >>> 0;
	check(sum === 0xB1B0AFBA, `the file's checksum holds: ${sum.toString(16)}`);

	undo();
	check(same(font.getGlyphImage(target, ppem), was.target), 'undo gives the old image back');
	redo();
	check(same(font.getGlyphImage(target, ppem), image), 'redo gives the new one');

	check((() => { try { font.setGlyphImage(target, 7, image); } catch { return true; } })(), 'a size the font has no strike for is refused');
	console.log(bad ? `${bad} FAILED` : 'glyph images ok');
	process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
