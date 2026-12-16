import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yas_board/src/built.dart';
import 'package:yas_board/src/ink.dart';
import 'package:yas_board/src/shapes.dart';
import 'package:yas_board/src/surface.dart';
import 'package:yas_board/src/things.dart';

final events = <(String, dynamic)>[];
List<dynamic> named(String name) => [for (final e in events) if (e.$1 == name) e.$2];

final frame = GlobalKey();

/// The test window is 800 x 600, so this sheet is shown at exactly one pixel to the point.
Widget board({
  String id = 'p0',
  List<InkStroke> ink = const [],
  int version = 0,
  int seq = 0,
  bool askable = false,
  List<Mark> marks = const [],
  List<Thing> things = const [],
  List<String> aids = const [],
  String veil = '',
  BoardTool tool = const BoardTool(),
}) =>
    Directionality(
      textDirection: TextDirection.rtl,
      child: RepaintBoundary(
        key: frame,
        child: BoardSurface(
          sheet: SheetData(
              id: id,
              size: const Size(800, 600),
              picture: Uint8List(0),
              ink: packInk(ink),
              inkVersion: version,
              inkSeq: seq,
              askable: askable,
              marks: marks,
              things: things),
          tool: tool,
          aids: aids,
          veil: veil,
          onEvent: (name, [data]) => events.add((name, data)),
        ),
      ),
    );

InkStroke line(int id, double y) => InkStroke(id, 0xFF000000, 2, Float32List.fromList([100, y, 300, y, 500, y]));

BoardSurfaceState state(WidgetTester t) => t.state(find.byType(BoardSurface));

Future<TestGesture> press(WidgetTester t, Offset at, {PointerDeviceKind kind = PointerDeviceKind.touch}) =>
    t.startGesture(at, kind: kind);

/// A touch of a certain width, as boards report them.
class Contact {
  static int _ids = 5000;
  final WidgetTester t;
  final TestPointer pointer = TestPointer(_ids++);
  double size;

  Contact(this.t, this.size);

  Future<void> _send(PointerEvent e) => t.sendEventToBinding(e.copyWith(radiusMajor: size / 2, radiusMinor: size / 2));
  Future<void> down(Offset at) => _send(pointer.down(at));
  Future<void> to(Offset at) => _send(pointer.move(at));
  Future<void> up() => t.sendEventToBinding(pointer.up());
}

/// How dark each of these places is on the screen, from 0 (white) to 255.
Future<List<int>> dark(WidgetTester t, List<Offset> places) async => (await t.runAsync(() async {
      final box = frame.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await box.toImage();
      final data = (await image.toByteData(format: ui.ImageByteFormat.rawRgba))!;
      return [for (final p in places) 255 - data.getUint8((p.dy.toInt() * image.width + p.dx.toInt()) * 4)];
    }))!;

void main() {
  setUp(events.clear);

  test('ink survives packing', () {
    final s = InkStroke(7, 0x59F9A825, 12, Float32List.fromList([1.5, 2, 3, 4]), sharp: true);
    final back = unpackInk(packInk([line(1, 5), s]));
    expect(back.length, 2);
    expect((back[1].id, back[1].argb, back[1].width, back[1].sharp), (7, 0x59F9A825, 12.0, true));
    expect(back[1].points, s.points);
  });

  test('the eraser cuts the middle out of a line', () {
    final pieces = cutStroke(line(1, 50), const Offset(200, 50), 19)!;
    expect(pieces.length, 2);
    expect(pieces[0], [100, 50, 180, 50]);
    expect(pieces[1], [220, 50, 300, 50, 500, 50]);
    expect(cutStroke(line(1, 50), const Offset(200, 90), 19), isNull);
    expect(cutStroke(line(1, 50), const Offset(300, 50), 19)!.length, 2);
    expect(cutStroke(InkStroke(1, 0, 2, Float32List.fromList([5, 5])), const Offset(6, 6), 9), isEmpty);
  });

  testWidgets('writing with a finger', (t) async {
    await t.pumpWidget(board());
    final g = await press(t, const Offset(100, 100));
    for (var i = 1; i <= 10; i++) {
      await g.moveBy(const Offset(10, 5));
    }
    await g.up();
    final sent = unpackInk(named('stroke').single[2])[0];
    expect(sent.at(0), const Offset(100, 100));
    expect(sent.at(sent.length - 1), const Offset(200, 150));
    expect(state(t).strokes.single.id, sent.id);
  });

  testWidgets('ink is on the glass while the pen is still down', (t) async {
    await t.pumpWidget(board(tool: const BoardTool(width: 8)));
    final g = await press(t, const Offset(100, 100));
    for (var i = 0; i < 10; i++) {
      await g.moveBy(const Offset(20, 0));
    }
    await t.pump();
    expect(await dark(t, const [Offset(110, 100), Offset(298, 100), Offset(330, 100)]), [238, 238, 0]);
    await g.up();
  });

  testWidgets('the back of the pen writes the other colour', (t) async {
    await t.pumpWidget(board(tool: const BoardTool(argb: 0xFF000000, backArgb: 0xFF00FF00)));
    for (final kind in [PointerDeviceKind.stylus, PointerDeviceKind.invertedStylus]) {
      final g = await press(t, const Offset(100, 100), kind: kind);
      await g.moveBy(const Offset(50, 0));
      await g.up();
    }
    expect([for (final s in state(t).strokes) s.argb], [0xFF000000, 0xFF00FF00]);
  });

  testWidgets('a hand resting near the writing is ignored, before and after it', (t) async {
    await t.pumpWidget(board());
    final hand = await press(t, const Offset(400, 400));
    final pen = await press(t, const Offset(330, 330));
    for (var i = 0; i < 10; i++) {
      await pen.moveBy(const Offset(-12, 0));
    }
    final palm = await press(t, const Offset(260, 400));
    await palm.moveBy(const Offset(13, 3));
    await pen.up();
    await palm.up();
    await hand.up();
    expect(state(t).strokes.length, 1);
    expect(state(t).strokes.single.at(0), const Offset(330, 330));
    expect(state(t).scale, 1);
  });

  testWidgets('a whole palm writes nothing, also when the board measures it one way only', (t) async {
    await t.pumpWidget(board());
    for (final (major, minor) in [(45.0, 40.0), (45.0, 0.0), (6.0, 0.0)]) {
      final g = TestPointer(major.toInt() * 100 + minor.toInt());
      const at = Offset(300, 300);
      Future<void> send(PointerEvent e) => t.sendEventToBinding(e);
      await send(g.down(at).copyWith(radiusMajor: major, radiusMinor: minor));
      await send(g.move(at + const Offset(50, 0)).copyWith(radiusMajor: major, radiusMinor: minor));
      await send(g.up());
    }
    expect(state(t).strokes.length, 1);
  });

  // ---- wiping with the hand ----

  const taught = BoardTool(handSize: 50);
  final page = [line(1, 100), line(2, 300), line(3, 500)];

  Future<void> later(WidgetTester t, int milliseconds) =>
      t.runAsync(() => Future<void>.delayed(Duration(milliseconds: milliseconds)));

  testWidgets('a hand wipes what it passes over, in one change, and writes nothing', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 80);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 200));
    await hand.to(const Offset(200, 380));
    await t.pump();
    await hand.up();
    final e = named('erase').single;
    expect(e[2], [1, 2]);
    expect(named('stroke'), isEmpty);
    // As wide as the hand: 40 to either side.
    expect(state(t).strokes.first.points[2], closeTo(160, 6));
  });

  testWidgets('a hand the board was not taught wipes nothing', (t) async {
    await t.pumpWidget(board(ink: page));
    final hand = Contact(t, 80);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 380));
    await hand.up();
    expect(events.where((e) => e.$1 != 'touch'), isEmpty);
    expect(state(t).strokes.length, 3);
  });

  testWidgets('a hand that lands thin and then widens leaves no line', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 8);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 60));
    hand.size = 70;
    await hand.to(const Offset(200, 160));
    await hand.up();
    expect(named('stroke'), isEmpty);
    expect(named('erase').single[2], [1]);
  });

  testWidgets('the hand that holds the pen wipes nothing, whichever lands first', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    // The hand first.
    final hand = Contact(t, 80), pen = Contact(t, 6);
    await hand.down(const Offset(300, 320));
    await later(t, 150);
    await pen.down(const Offset(220, 280));
    await pen.to(const Offset(120, 280));
    await hand.to(const Offset(260, 310));
    await pen.up();
    await hand.to(const Offset(120, 300)); // on to the next word
    await hand.up();
    expect(named('stroke').length, 1);
    // The pen first.
    final pen2 = Contact(t, 6), hand2 = Contact(t, 80);
    await pen2.down(const Offset(400, 280));
    await later(t, 150);
    await hand2.down(const Offset(450, 320));
    await pen2.to(const Offset(300, 280));
    await hand2.to(const Offset(350, 310));
    await pen2.up();
    await hand2.to(const Offset(200, 300));
    await hand2.up();
    expect(named('stroke').length, 2);
    expect(named('erase'), isEmpty);
    expect(state(t).strokes.length, 5);
  });

  testWidgets('a pen and its hand that land as one still write', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 80), pen = Contact(t, 6);
    await hand.down(const Offset(300, 320));
    await pen.down(const Offset(220, 280));
    await pen.to(const Offset(160, 280));
    await hand.to(const Offset(275, 315));
    await pen.to(const Offset(120, 280));
    await pen.up();
    await hand.to(const Offset(150, 300));
    await hand.up();
    expect(named('stroke').length, 1);
    expect(named('erase'), isEmpty);
    // A dot, and then the hand slides on.
    final hand2 = Contact(t, 80), pen2 = Contact(t, 6);
    await hand2.down(const Offset(300, 320));
    await pen2.down(const Offset(220, 280));
    await pen2.up();
    await hand2.to(const Offset(150, 300));
    await hand2.up();
    expect(named('stroke').length, 2);
    expect(named('erase'), isEmpty);
  });

  testWidgets('a pen that lands right after the hand slid brings back what it wiped', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 80), pen = Contact(t, 6);
    await hand.down(const Offset(300, 300));
    await hand.to(const Offset(260, 300));
    expect(state(t).strokes.length, 4);
    await later(t, 150);
    await pen.down(const Offset(200, 250));
    expect(state(t).strokes.length, 3);
    await pen.to(const Offset(150, 250));
    await pen.up();
    await hand.to(const Offset(150, 300));
    await hand.up();
    expect(named('erase'), isEmpty);
    expect(state(t).strokes.length, 4);
  });

  testWidgets('a short slide right after writing is no wipe, a long one is', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    for (final (to, wiped) in [(const Offset(220, 300), 0), (const Offset(140, 300), 1)]) {
      final pen = Contact(t, 6), hand = Contact(t, 80);
      await pen.down(const Offset(250, 240));
      await pen.to(const Offset(200, 240));
      await pen.up();
      await hand.down(const Offset(300, 300));
      await hand.to(to);
      await hand.up();
      expect(named('erase').length, wiped);
    }
  });

  testWidgets('pieces of a wiping hand belong to it, and someone else goes on writing', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 80), piece = Contact(t, 6), other = Contact(t, 6);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 130));
    await piece.down(const Offset(260, 150));
    await other.down(const Offset(650, 400));
    await hand.to(const Offset(200, 320));
    await piece.to(const Offset(260, 340));
    await other.to(const Offset(700, 450));
    await hand.up();
    await piece.up();
    final again = Contact(t, 6); // lost for a moment, and seen again
    await again.down(const Offset(270, 350));
    await again.to(const Offset(270, 420));
    await again.up();
    await other.up();
    expect(named('stroke').length, 1);
    expect(unpackInk(named('stroke').single[2]).single.at(0), const Offset(650, 400));
    expect(named('erase').single[2], [1, 2]);
  });

  testWidgets('a hand seen as several touches wipes, and two fingers still zoom', (t) async {
    await t.pumpWidget(board(ink: page, tool: const BoardTool(handTouches: 3)));
    final hand = [for (var i = 0; i < 4; i++) Contact(t, 6)];
    for (final (i, part) in hand.indexed) {
      await part.down(Offset(180 + i * 20, 40));
    }
    for (final (i, part) in hand.indexed) {
      await part.to(Offset(180 + i * 20, 200));
    }
    for (final part in hand) {
      await part.up();
    }
    expect(named('stroke'), isEmpty);
    expect(named('erase').single[2], [1]);
    final a = Contact(t, 6), b = Contact(t, 6);
    await a.down(const Offset(300, 400));
    await b.down(const Offset(500, 400));
    await a.to(const Offset(200, 400));
    await b.to(const Offset(600, 400));
    await a.up();
    await b.up();
    expect(state(t).scale, closeTo(2, 0.1));
    expect(named('erase').length, 1);
  });

  testWidgets('a wiping hand lets go of what was picked out', (t) async {
    await t.pumpWidget(board(ink: page, tool: const BoardTool(kind: ToolKind.select, handSize: 50)));
    state(t).choose([1], []);
    final hand = Contact(t, 80);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 160));
    await hand.up();
    expect(named('select').last[0], isEmpty);
    expect(named('erase').single[2], [1]);
  });

  testWidgets('a page turned under a wiping hand keeps both pages right', (t) async {
    await t.pumpWidget(board(ink: page, tool: taught));
    final hand = Contact(t, 80);
    await hand.down(const Offset(200, 40));
    await hand.to(const Offset(200, 160));
    await t.pumpWidget(board(id: 'p1', ink: page, tool: taught));
    await hand.to(const Offset(200, 400));
    await hand.up();
    expect([for (final e in named('erase')) (e[0], e[2].length)], [('p0', 1)]);
    expect(state(t).strokes.length, 3);
  });

  testWidgets('while it is being taught, the board measures and changes nothing', (t) async {
    await t.pumpWidget(board(ink: page, tool: const BoardTool(learning: true)));
    final pen = Contact(t, 6), rest = Contact(t, 70);
    await rest.down(const Offset(300, 350));
    await pen.down(const Offset(250, 300));
    await pen.to(const Offset(100, 300));
    await t.pump();
    await pen.up();
    await rest.up();
    final tap = Contact(t, 6);
    await tap.down(const Offset(250, 300));
    await tap.up();
    final hand = Contact(t, 70), piece = Contact(t, 10);
    await hand.down(const Offset(200, 40));
    hand.size = 84;
    await piece.down(const Offset(260, 40));
    await hand.to(const Offset(200, 300));
    await piece.to(const Offset(260, 300));
    await hand.up();
    await piece.up();
    expect(named('sample'), [
      [6, 6, 2],
      [10, 84, 2]
    ]);
    expect(events.where((e) => e.$1 != 'touch' && e.$1 != 'sample'), isEmpty);
    expect(state(t).strokes.length, 3);
    await t.pumpAndSettle();
  });

  testWidgets('touch is ignored while a real pen is writing', (t) async {
    await t.pumpWidget(board());
    final palm = await press(t, const Offset(700, 500));
    final pen = await press(t, const Offset(100, 100), kind: PointerDeviceKind.stylus);
    await pen.moveBy(const Offset(60, 0));
    final late = await press(t, const Offset(600, 100));
    await late.moveBy(const Offset(60, 0));
    await pen.up();
    await late.up();
    await palm.up();
    expect(state(t).strokes.length, 1);
  });

  testWidgets('two people write at once', (t) async {
    await t.pumpWidget(board());
    final a = await press(t, const Offset(100, 100));
    for (var i = 0; i < 8; i++) {
      await a.moveBy(const Offset(10, 0));
    }
    final b = await press(t, const Offset(600, 400));
    await b.moveBy(const Offset(50, 0));
    await a.moveBy(const Offset(50, 0));
    await b.up();
    await a.up();
    expect(state(t).strokes.length, 2);
  });

  testWidgets('two fingers zoom without leaving ink', (t) async {
    await t.pumpWidget(board());
    final a = await press(t, const Offset(300, 300)), b = await press(t, const Offset(500, 300));
    await a.moveBy(const Offset(-100, 0));
    await b.moveBy(const Offset(100, 0));
    expect(state(t).scale, closeTo(2, 0.01));
    expect(state(t).offset, const Offset(-400, -300));
    await a.up();
    await b.up();
    expect(state(t).strokes, isEmpty);
    expect(named('zoom').single, closeTo(2, 0.01));
    // And writing lands under the pen on the zoomed page.
    final g = await press(t, const Offset(400, 300));
    await g.moveBy(const Offset(100, 0));
    await g.up();
    expect(state(t).strokes.single.at(0), const Offset(400, 300));
    expect(state(t).strokes.single.at(1), const Offset(450, 300));
  });

  testWidgets('two fingers that start close together zoom when they move apart', (t) async {
    await t.pumpWidget(board());
    final a = await press(t, const Offset(380, 300)), b = await press(t, const Offset(440, 300));
    for (var i = 0; i < 20; i++) {
      await a.moveBy(const Offset(-6, 0));
      await b.moveBy(const Offset(6, 0));
    }
    await a.up();
    await b.up();
    expect(state(t).scale, greaterThan(2));
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('two fingers of one hand turn the page and zoom, and leave no ink', (t) async {
    await t.pumpWidget(board());
    Future<void> both(Offset from, Offset a, Offset b) async {
      final one = Contact(t, 14), two = Contact(t, 17);
      await one.down(from);
      await two.down(from + const Offset(45, 10));
      for (var i = 1; i <= 20; i++) {
        await one.to(from + a * (i / 20));
        await two.to(from + const Offset(45, 10) + b * (i / 20));
      }
      await one.up();
      await two.up();
    }

    await both(const Offset(300, 400), const Offset(-8, -130), const Offset(12, -140));
    await both(const Offset(300, 200), const Offset(10, 140), const Offset(0, 120));
    await both(const Offset(300, 300), const Offset(130, 0), const Offset(135, 8));
    expect(named('swipe'), [1, -1, 1]);
    expect(state(t).scale, 1);
    // One of them hardly moves.
    await both(const Offset(400, 250), const Offset(-190, 80), const Offset(40, 60));
    expect(state(t).scale, greaterThan(2));
    expect(named('swipe').length, 3);
    expect(named('stroke'), isEmpty);
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('a pen and the hand that moves along with it draw a line', (t) async {
    await t.pumpWidget(board());
    for (final penFirst in [true, false]) {
      final pen = Contact(t, 6), hand = Contact(t, 14);
      await (penFirst ? pen : hand).down(penFirst ? const Offset(300, 300) : const Offset(340, 360));
      await (penFirst ? hand : pen).down(penFirst ? const Offset(340, 360) : const Offset(300, 300));
      for (var i = 1; i <= 20; i++) {
        await pen.to(Offset(300 - i * 10, 300));
        await hand.to(Offset(340 - i * 10, 360));
      }
      await pen.up();
      await hand.up();
    }
    expect(named('swipe'), isEmpty);
    expect(named('zoom'), isEmpty);
    expect(named('stroke').length, 2);
  });

  testWidgets('a pen as wide as the still hand beside it loses nothing of its line', (t) async {
    await t.pumpWidget(board());
    final hand = Contact(t, 10), pen = Contact(t, 10);
    await hand.down(const Offset(340, 360));
    await pen.down(const Offset(300, 300));
    for (var i = 1; i <= 20; i++) {
      await pen.to(Offset(300 - i * 10, 300));
      await hand.to(Offset(340 - i % 3, 360));
    }
    await pen.up();
    await hand.up();
    expect(state(t).strokes.single.at(0), const Offset(300, 300));
  });

  testWidgets('two fingers swiped turn the page', (t) async {
    await t.pumpWidget(board());
    for (final move in [const Offset(0, -120), const Offset(0, 120), const Offset(120, 0)]) {
      final a = await press(t, const Offset(300, 300)), b = await press(t, const Offset(500, 300));
      await a.moveBy(move);
      await b.moveBy(move);
      await a.up();
      await b.up();
    }
    expect(named('swipe'), [1, -1, 1]);
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('a fast wipe leaves no gaps and reports what is left of each stroke', (t) async {
    await t.pumpWidget(
        board(ink: [line(1, 100), line(2, 300), line(3, 500)], tool: const BoardTool(kind: ToolKind.eraser)));
    final g = await press(t, const Offset(200, 50));
    await g.moveTo(const Offset(200, 400));
    await g.up();
    final e = named('erase').single;
    expect(e[2], [1, 2]);
    expect([for (final ink in e[3]) unpackInk(ink).length], [2, 2]);
    expect(state(t).strokes.length, 5);
    expect(state(t).strokes.last.id, 3);
  });

  testWidgets('zooming with the eraser in hand erases nothing', (t) async {
    await t.pumpWidget(board(ink: [line(1, 300)], tool: const BoardTool(kind: ToolKind.eraser)));
    final a = await press(t, const Offset(300, 300));
    expect(state(t).strokes.length, 2);
    final b = await press(t, const Offset(500, 300));
    await b.moveBy(const Offset(100, 0));
    await a.up();
    await b.up();
    expect(state(t).strokes.single.id, 1);
    expect(named('erase'), isEmpty);
  });

  testWidgets('ink packed before the last stroke does not lose it', (t) async {
    await t.pumpWidget(board(ink: [line(1, 100), line(2, 200)]));
    final g = await press(t, const Offset(100, 400));
    await g.moveBy(const Offset(50, 0));
    await g.up();
    // Python undid line 2 without having heard of the new stroke (seq 1) yet.
    await t.pumpWidget(board(ink: [line(1, 100)], version: 1, seq: 0));
    expect(state(t).strokes.length, 2);
    // Now it has, and undid that too.
    await t.pumpWidget(board(ink: [line(1, 100)], version: 2, seq: 1));
    expect(state(t).strokes.length, 1);
  });

  testWidgets('undo in the middle of a wipe loses nothing', (t) async {
    const eraser = BoardTool(kind: ToolKind.eraser);
    await t.pumpWidget(board(ink: [line(1, 100), line(2, 300), line(3, 500)], tool: eraser));
    final g = await press(t, const Offset(200, 100));
    await t.pumpWidget(board(ink: [line(1, 100), line(2, 300)], version: 1, tool: eraser));
    expect(state(t).strokes.length, 3);
    await g.moveTo(const Offset(200, 300));
    await g.up();
    expect(state(t).strokes.length, 4);
    expect([for (final e in named('erase')) e[2]], [[1], [2]]);
    expect([for (final e in named('erase')) unpackInk(e[3][0]).length], [2, 2]);
  });

  testWidgets('turning the page keeps a line in progress on the page it was written on', (t) async {
    await t.pumpWidget(board(id: 'p0'));
    final g = await press(t, const Offset(100, 100));
    await g.moveBy(const Offset(100, 0));
    await t.pumpWidget(board(id: 'p1'));
    await g.moveBy(const Offset(100, 0));
    await g.up();
    expect(named('stroke').single[0], 'p0');
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('a full page looks the same once its ink is one picture', (t) async {
    final full = [for (var i = 0; i < 30; i++) line(i + 1, 10.0 + i * 10)];
    const places = [Offset(200, 10), Offset(200, 300), Offset(200, 305), Offset(200, 450)];
    const eraser = BoardTool(kind: ToolKind.eraser, eraser: 12);
    await t.pumpWidget(board(ink: full));
    await t.pump();
    expect(state(t).baked, isTrue);
    final before = await dark(t, places);
    expect(before[0], greaterThan(200));
    expect(before[1], greaterThan(200));
    expect(before.sublist(2), [0, 0]);
    // A new stroke shows on top of the picture, and the eraser takes ink out of it.
    final pen = await press(t, const Offset(100, 450));
    await pen.moveBy(const Offset(200, 0));
    await pen.up();
    await t.pumpWidget(board(ink: full, tool: eraser));
    final g = await press(t, const Offset(200, 300));
    await g.up();
    await t.pump();
    final after = await dark(t, places);
    expect(state(t).baked, isTrue);
    expect(after[0], greaterThan(200));
    expect(after[1], 0);
    expect(after[3], greaterThan(200));
  });

  testWidgets('holding still asks for a clean shape and takes it', (t) async {
    await t.pumpWidget(board());
    final g = await press(t, const Offset(100, 100));
    for (var i = 0; i < 10; i++) {
      await g.moveBy(Offset(10, i.isEven ? 2 : -2));
    }
    await t.pump(const Duration(milliseconds: 600));
    final pointer = named('hold').single[0];
    state(t).snap(pointer, Float32List.fromList([100, 100, 200, 100]).buffer.asUint8List(), true);
    await g.moveBy(const Offset(1, 5));
    await g.up();
    expect(state(t).strokes.single.points, [100, 100, 200, 100]);
    expect(state(t).strokes.single.sharp, isTrue);
  });

  testWidgets('circling a question flies to it and reports its box', (t) async {
    await t.pumpWidget(board(askable: true, tool: const BoardTool(kind: ToolKind.question)));
    final g = await press(t, const Offset(200, 200));
    for (final p in const [Offset(400, 200), Offset(400, 300), Offset(200, 300), Offset(200, 205)]) {
      await g.moveTo(p);
    }
    await g.up();
    final box = (named('question').single as List).cast<double>();
    expect(box[0], closeTo(200, 25));
    expect(box[2], closeTo(200, 50));
    await t.pumpAndSettle();
    expect(state(t).scale, greaterThan(2.5));
    expect(state(t).strokes, isEmpty);
    await t.pumpWidget(board(id: 'q1'));
    await t.pump();
    expect(state(t).scale, 1);
  });

  testWidgets('a badge opens its question instead of drawing', (t) async {
    await t.pumpWidget(board(marks: [const Mark('q1', Rect.fromLTWH(100, 100, 200, 50))]));
    await t.tapAt(const Offset(302, 98));
    expect(named('mark'), ['q1']);
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('the laser fades and leaves nothing', (t) async {
    await t.pumpWidget(board(tool: const BoardTool(kind: ToolKind.laser)));
    final g = await press(t, const Offset(100, 100));
    await g.moveBy(const Offset(100, 0));
    await t.pump(const Duration(milliseconds: 100));
    await g.up();
    await t.pumpAndSettle();
    expect(state(t).strokes, isEmpty);
    expect(named('stroke'), isEmpty);
  });

  const select = BoardTool(kind: ToolKind.select);
  const words = Thing('t1', Rect.fromLTWH(300, 300, 100, 40), text: 'abc', size: 20);

  Future<void> drag(WidgetTester t, List<Offset> places) async {
    final g = await press(t, places.first);
    for (final (i, to) in places.indexed.skip(1)) {
      for (var step = 1; step <= 8; step++) {
        await g.moveTo(Offset.lerp(places[i - 1], to, step / 8)!);
      }
    }
    await g.up();
    await t.pump();
  }

  testWidgets('what is circled is picked out, dragged and made larger', (t) async {
    await t.pumpWidget(board(ink: [line(1, 100), line(2, 500)], version: 1, things: [words], tool: select));
    await drag(t, const [Offset(80, 80), Offset(520, 80), Offset(520, 360), Offset(80, 360), Offset(80, 90)]);
    expect(named('select').last.sublist(0, 2), [
      [1],
      ['t1']
    ]);
    await drag(t, const [Offset(350, 200), Offset(370, 250)]);
    final [sheet, seq, ids, names, dx, dy, larger] = named('moved').single as List;
    expect((sheet, seq, dx, dy, larger), ('p0', 1, 20, 50, 1));
    expect([ids, names], [
      [1],
      ['t1']
    ]);
    expect(state(t).strokes.first.at(0), const Offset(120, 150));
    expect(state(t).strokes.last.at(0), const Offset(100, 500));
    expect(state(t).things.single.box.topLeft, const Offset(320, 350));
    // By its handle, away from the corner that stays: twice as large.
    final box = named('select').last as List;
    final corner = Offset(box[2] as double, box[3] as double), far = corner + Offset(box[4] as double, box[5] as double);
    await drag(t, [far, far + (far - corner)]);
    expect((named('moved').last as List)[6], closeTo(2, 0.01));
    expect(state(t).things.single.size, closeTo(40, 0.2));
    expect(state(t).strokes.first.width, closeTo(4, 0.02));
  });

  testWidgets('a tap picks out one thing, and a tap on nothing lets go', (t) async {
    await t.pumpWidget(board(ink: [line(1, 100)], version: 1, things: [words], tool: select));
    await t.tapAt(const Offset(200, 108));
    expect(named('select').last[0], [1]);
    await t.tapAt(const Offset(350, 320));
    expect(named('select').last[1], ['t1']);
    await t.tapAt(const Offset(600, 500));
    expect(named('select').last.sublist(0, 2), [[], []]);
  });

  testWidgets('a move Python has not heard of yet survives ink it packed before', (t) async {
    await t.pumpWidget(board(ink: [line(1, 100)], version: 1, things: [words], tool: select));
    await t.tapAt(const Offset(350, 320));
    await drag(t, const [Offset(350, 320), Offset(350, 420)]);
    await t.pumpWidget(board(ink: [line(1, 100)], version: 2, things: [words], tool: select));
    expect(state(t).things.single.box.top, 400);
    await t.pumpWidget(board(ink: [line(1, 100)], version: 3, seq: 1, things: [words], tool: select));
    expect(state(t).things.single.box.top, 300);
  });

  testWidgets('shapes are dragged out corner to corner', (t) async {
    await t.pumpWidget(board(tool: const BoardTool(kind: ToolKind.shape, shape: 'rectangle')));
    await drag(t, const [Offset(100, 100), Offset(300, 220)]);
    final box = unpackInk(named('stroke').single[2])[0];
    expect((box.sharp, box.length, box.at(0), box.at(2)), (true, 5, const Offset(100, 100), const Offset(300, 220)));
    await t.tapAt(const Offset(400, 400));
    expect(state(t).strokes.length, 1);
  });

  test('shapes come out clean', () {
    Offset last((Float32List, bool) s) => Offset(s.$1[s.$1.length - 2], s.$1.last);
    expect(last(shapePoints('line', Offset.zero, const Offset(200, 6))).dy, closeTo(0, 0.001)); // nearly level
    expect(last(shapePoints('line', Offset.zero, const Offset(200, 40))), const Offset(200, 40));
    final hexagon = shapePoints('hexagon', Offset.zero, const Offset(100, 90)).$1;
    expect(hexagon.length, 14);
    for (final v in hexagon) {
      expect(v, inInclusiveRange(-0.001, 100.001));
    }
    final round = shapePoints('ellipse', Offset.zero, const Offset(100, 97)).$1; // nearly a circle
    expect((Offset(round[0], round[1]) - Offset(round[72], round[73])).distance, closeTo(98.5, 0.1));
  });

  List<Offset> built(String shape, List<InkStroke> ink, List<Offset> way) {
    final points = Build.begin(shape, ink, way.first, 20)!.to(way.last)!;
    return [for (var i = 0; i < points.length; i += 2) Offset(points[i], points[i + 1])];
  }

  InkStroke sharp(int id, List<double> points) => InkStroke(id, 0xFF000000, 2, Float32List.fromList(points), sharp: true);
  Matcher at(double x, double y) =>
      isA<Offset>().having((p) => p.dx, 'x', closeTo(x, 0.01)).having((p) => p.dy, 'y', closeTo(y, 0.01));

  test('lines are built on lines', () {
    final level = line(1, 100); // from 100 to 500, as the pen left it
    expect(built('parallel', [level], const [Offset(250, 104), Offset(255, 200)]), [at(100, 200), at(500, 200)]);
    expect(built('parallel', [level], const [Offset(250, 100), Offset(350, 200)]), [at(200, 200), at(600, 200)]);
    final up = built('perpendicular', [level], const [Offset(200, 100), Offset(204, 20)]);
    expect(up, [at(200, 20), at(200, 100), at(200, 86), at(214, 86), at(214, 100)]);
    expect(built('perpendicular', [level], const [Offset(200, 100), Offset(260, 20)])[1], at(260, 100)); // from the pen down
    expect(built('perpendicular', [level], const [Offset(310, 100), Offset(301, 20)])[1], at(300, 100)); // the middle
    final dot = built('midpoint', [level], const [Offset(130, 100), Offset(130, 100)]);
    expect(dot.reduce((a, b) => a + b) / dot.length.toDouble(), at(300.15, 100));
    for (final shape in builds) {
      expect(Build.begin(shape, [level], const Offset(250, 160), 20), isNull);
    }
    // A curve is not a line, and neither is the head of an arrow.
    expect(sidesOf(InkStroke(1, 0, 2, Float32List.fromList([0, 0, 50, 40, 100, 0]))), isEmpty);
    expect(sidesOf(sharp(1, [0, 0, 100, 0, 90, 10, 100, 0, 90, -10])).length, 1);
  });

  test('a bisector comes out of a corner, whether one line made it or two', () {
    final corner = sharp(1, [300, 100, 100, 100, 100, 300]);
    for (final ink in [
      [corner],
      [sharp(1, [300, 100, 104, 100]), sharp(2, [100, 108, 100, 300])],
    ]) {
      expect(built('bisector', ink, const [Offset(106, 104), Offset(190, 210)]), [at(100, 100), at(200, 200)]);
    }
    final cross = [sharp(1, [0, 100, 200, 100]), sharp(2, [100, 0, 100, 200])];
    expect(built('bisector', cross, const [Offset(102, 102), Offset(50, 50)]), [at(100, 100), at(50, 50)]);
    expect(built('bisector', cross, const [Offset(102, 102), Offset(50, 150)]), [at(100, 100), at(50, 150)]);
    expect(Build.begin('bisector', [line(1, 100)], const Offset(200, 100), 20), isNull);
  });

  testWidgets('a line is built on the line the pen came down on, and nothing on none', (t) async {
    await t.pumpWidget(board(ink: [line(1, 100)], tool: const BoardTool(kind: ToolKind.shape, shape: 'parallel')));
    await drag(t, const [Offset(250, 110), Offset(250, 180), Offset(250, 300)]);
    final made = unpackInk(named('stroke').single[2])[0];
    expect((made.sharp, made.length, made.at(0)), (true, 2, const Offset(100, 300)));
    await t.tapAt(const Offset(250, 100)); // nothing dragged out
    await drag(t, const [Offset(250, 450), Offset(250, 500)]);
    expect((state(t).strokes.length, named('miss').length), (2, 1));
    await t.pumpWidget(board(ink: [line(1, 100)], tool: const BoardTool(kind: ToolKind.shape, shape: 'midpoint')));
    await t.tapAt(const Offset(150, 100));
    expect(state(t).strokes.length, 3);
  });

  testWidgets('an angle is sent as it was drawn', (t) async {
    await t.pumpWidget(board(tool: const BoardTool(kind: ToolKind.shape, shape: 'angle')));
    await drag(t, const [Offset(300, 100), Offset(100, 300), Offset(400, 300)]);
    expect(Float32List.sublistView(named('angle').single[1] as Uint8List).length, greaterThan(20));
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('a line begun at the edge of the ruler runs along it, and the hand on it draws nothing', (t) async {
    await t.pumpWidget(board(aids: ['ruler']));
    await t.pump();
    final ruler = state(t).aids['ruler']!;
    expect(ruler.at, const Offset(400, 300));
    final hand = await press(t, const Offset(420, 330));
    await drag(t, const [Offset(300, 292), Offset(400, 280), Offset(500, 305)]);
    await hand.moveBy(const Offset(50, 50));
    await hand.up();
    final s = state(t).strokes.single;
    for (var i = 0; i < s.length; i++) {
      expect(s.at(i).dy, closeTo(298.5, 0.01));
    }
    expect((s.at(0).dx, s.at(s.length - 1).dx), (300, 500));
    expect(ruler.at, const Offset(400, 300));
  });

  testWidgets('the ruler is pushed, turned and put away', (t) async {
    await t.pumpWidget(board(aids: ['ruler']));
    await drag(t, const [Offset(380, 330), Offset(380, 430)]);
    final ruler = state(t).aids['ruler']!;
    expect(ruler.at, const Offset(400, 400));
    final middle = ruler.toSheet(ruler.middle), knob = ruler.toSheet(ruler.knob);
    await drag(t, [knob, middle + Offset((middle - knob).dy, (knob - middle).dx)]); // a quarter turn
    expect(ruler.degrees, 270);
    expect((ruler.toSheet(ruler.middle) - middle).distance, lessThan(0.01));
    await t.tapAt(ruler.toSheet(ruler.cross));
    expect(named('aid').single, isEmpty);
    expect(state(t).aids, isEmpty);
    expect(state(t).strokes, isEmpty);
  });

  testWidgets('the curtain uncovers from the top, and what is uncovered can be written on', (t) async {
    await t.pumpWidget(board(veil: 'curtain'));
    await drag(t, const [Offset(400, 30), Offset(400, 230)]);
    expect(state(t).strokes, isEmpty);
    expect(await dark(t, const [Offset(100, 100), Offset(100, 300)]), [0, 255 - 0x23]);
    await drag(t, const [Offset(100, 100), Offset(200, 100)]);
    expect(state(t).strokes.length, 1);
    await t.pumpWidget(board());
    expect(await dark(t, const [Offset(100, 300)]), [0]);
  });

  testWidgets('the spotlight follows the finger and nothing is written', (t) async {
    await t.pumpWidget(board(veil: 'spotlight'));
    await t.pump();
    await drag(t, const [Offset(400, 270), Offset(250, 270)]);
    expect((await dark(t, const [Offset(250, 270), Offset(600, 270)])).map((v) => v > 100), [false, true]);
    expect(state(t).strokes, isEmpty);
  });

  test('words keep their lines when they are made larger', () {
    const text = 'solve for x then draw the line of the function';
    final [w, h] = measureText(text, 20, 300);
    final large = layText(text, 46, w * 2.3);
    expect(large.height, closeTo(h * 2.3, 1));
    expect(layText('حل المسألة', 20, 300).textDirection, TextDirection.rtl);
    expect(layText('12 + x = حل', 20, 300).textDirection, TextDirection.ltr);
  });
}
