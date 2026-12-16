part of 'surface.dart';

/// What has been picked out to be moved, and how far the hand has taken it so far.
class _Chosen {
  final Set<int> strokes;
  final Set<String> things;
  Rect box; // on the sheet
  Way way = Way.none;

  _Chosen(this.strokes, this.things, this.box);
}

/// What a hand with the select tool is doing.
enum _Grip { lasso, move, size }

/// Picking things out with a circle or a tap, then moving them or making them larger.
mixin _Choosing on State<BoardSurface> {
  List<InkStroke> get strokes;
  set strokes(List<InkStroke> value);
  List<Thing> get things;
  set things(List<Thing> value);
  List<_Change> get _unheard;
  ValueNotifier<int> get _paper;
  ValueNotifier<int> get _live;
  double get scale;
  Offset get offset;
  int get _seq;
  set _seq(int value);
  SheetData get _sheet;
  void _bake();

  _Chosen? _chosen;

  Rect _onGlass(Rect r) => Rect.fromPoints(r.topLeft * scale + offset, r.bottomRight * scale + offset);

  /// Picks these out, dropping any that are no longer on the sheet, and says where they are.
  void _choose(Set<int> ids, Set<String> names) {
    final ink = strokes.where((s) => ids.contains(s.id)), put = things.where((t) => names.contains(t.id));
    final boxes = [...ink.map((s) => s.bounds), ...put.map((t) => t.box)];
    _chosen = boxes.isEmpty
        ? null
        : _Chosen({...ink.map((s) => s.id)}, {...put.map((t) => t.id)}, boxes.reduce((a, b) => a.expandToInclude(b)));
    _tell();
    _live.value++;
  }

  /// What Python asks for after putting something on the sheet.
  void choose(List<int> ids, List<String> names) => _choose({...ids}, {...names});

  void _tellChosen() {
    if (_chosen != null) _tell();
  }

  void _tell() {
    final c = _chosen, box = c == null ? Rect.zero : _onGlass(c.box);
    widget.onEvent('select', [
      [...?c?.strokes],
      [...?c?.things],
      box.left,
      box.top,
      box.width,
      box.height
    ]);
  }

  /// Whether this is in the hand now, and so drawn there instead of in its place.
  bool _carried({int? stroke, String? thing}) {
    final c = _chosen;
    return c != null && !c.way.still && (c.strokes.contains(stroke) || c.things.contains(thing));
  }

  void _takeHold(_Hand hand, Offset at) {
    final c = _chosen;
    if (c == null) return;
    final box = _onGlass(c.box).inflate(10);
    if ((at - box.bottomRight).distance < 36) {
      hand.grip = _Grip.size;
    } else if (box.contains(at)) {
      hand.grip = _Grip.move;
    } else {
      _chosen = null;
    }
  }

  void _drag(_Hand hand, Offset to) {
    if (hand.grip == _Grip.lasso) return hand.add(to);
    final c = _chosen;
    if (c == null || hand.reach < 6) return;
    final lift = c.way.still, corner = c.box.topLeft;
    if (hand.grip == _Grip.move) {
      c.way = Way(to - hand.begin);
    } else {
      final far = math.max(1.0, (hand.begin - corner).distance);
      final larger = ((to - corner).distance / far).clamp(0.15, 12.0);
      c.way = Way(corner - corner * larger, larger);
    }
    hand.head = to;
    if (lift) {
      _bake();
      _paper.value++;
    }
  }

  /// Leaves what was carried where the hand took it, or back where it came from.
  void _putDown(Way way) {
    final c = _chosen;
    if (c == null) return;
    c.way = Way.none;
    if (!way.still) {
      final change = _Change(++_seq,
          pieces: {for (final s in strokes) if (c.strokes.contains(s.id)) s.id: [s.moved(way)]},
          things: {for (final t in things) if (c.things.contains(t.id)) t.id: t.moved(way)});
      _unheard.add(change);
      strokes = change.apply(strokes);
      things = [for (final t in things) change.things[t.id] ?? t];
      c.box = way.rect(c.box);
      widget.onEvent(
          'moved', [_sheet.id, _seq, [...c.strokes], [...c.things], way.by.dx, way.by.dy, way.scale]);
    }
    _bake();
    _paper.value++;
  }

  void _letGo(_Hand hand) {
    if (hand.grip != _Grip.lasso) {
      _putDown(_chosen?.way ?? Way.none);
      _tell();
      return;
    }
    if (hand.reach < 12) {
      final p = hand.begin, reach = 14 / scale;
      final stroke = strokes.reversed.where((s) => s.near(p, reach)).firstOrNull;
      final thing = things.reversed.where((t) => t.box.inflate(reach / 2).contains(p)).firstOrNull;
      _choose({if (stroke != null) stroke.id}, {if (stroke == null && thing != null) thing.id});
      return;
    }
    final around = strokePath(Float32List.fromList(hand.points))..close();
    bool inside(InkStroke s) {
      var n = 0;
      for (var i = 0; i < s.length; i++) {
        if (around.contains(s.at(i))) n++;
      }
      return n >= s.length * 0.6;
    }

    _choose({...strokes.where(inside).map((s) => s.id)},
        {...things.where((t) => around.contains(t.box.center)).map((t) => t.id)});
  }

  void _paintChosen(Canvas canvas, ui.Image? Function(String) pictureOf) {
    final c = _chosen;
    if (c == null) return;
    if (!c.way.still) {
      canvas
        ..save()
        ..translate(c.way.by.dx, c.way.by.dy)
        ..scale(c.way.scale);
      for (final t in things) {
        if (c.things.contains(t.id)) t.paint(canvas, pictureOf);
      }
      for (final s in strokes) {
        if (c.strokes.contains(s.id)) canvas.drawPath(s.path, s.paint);
      }
      canvas.restore();
    }
    final box = c.way.rect(c.box).inflate(10 / scale);
    canvas
      ..drawRect(box, strokePaint(0xFF1A73E8, 2 / scale))
      ..drawCircle(box.bottomRight, 14 / scale, Paint()..color = const Color(0xFF1A73E8))
      ..drawCircle(box.bottomRight, 14 / scale, strokePaint(0xFFFFFFFF, 3 / scale));
  }
}
