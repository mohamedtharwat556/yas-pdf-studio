import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'aids.dart';
import 'built.dart';
import 'ink.dart';
import 'shapes.dart';
import 'things.dart';

part 'chosen.dart';
part 'floating.dart';
part 'palm.dart';

enum ToolKind { pen, eraser, question, laser, select, shape }

@immutable
class BoardTool {
  final ToolKind kind;
  final int argb, backArgb;
  final double width, eraser, backSize;
  final double handSize; // a contact this wide is the whole hand; 0 until the board was taught
  final int handTouches; // and so are this many touches landing side by side
  final bool learning; // nothing is written: every touch is measured and reported
  final String shape;

  const BoardTool({
    this.kind = ToolKind.pen,
    this.argb = 0xFF111111,
    this.backArgb = 0xFF43A047,
    this.width = 3,
    this.eraser = 16,
    this.backSize = 0,
    this.handSize = 0,
    this.handTouches = 0,
    this.learning = false,
    this.shape = 'line',
  });
}

/// A question already taken from this page: its box, and the badge that opens its board.
class Mark {
  final String id;
  final Rect box;

  const Mark(this.id, this.box);

  factory Mark.parse(List m) {
    double n(int i) => (m[i] as num).toDouble();
    return Mark(m[0] as String, Rect.fromLTWH(n(1), n(2), n(3), n(4)));
  }
}

class SheetData {
  final String id;
  final Size size;
  final Uint8List picture, ink;
  final int inkVersion, inkSeq;
  final bool askable;
  final List<Mark> marks;
  final List<Thing> things;
  final Map<String, Uint8List> pictures;
  final List<Rect> found; // words a search was for

  const SheetData({
    required this.id,
    required this.size,
    required this.picture,
    required this.ink,
    this.inkVersion = 0,
    this.inkSeq = 0,
    this.askable = false,
    this.marks = const [],
    this.things = const [],
    this.pictures = const {},
    this.found = const [],
  });
}

/// A change Python may not have heard of yet, kept so that ink it packed earlier is never shown without it.
class _Change {
  final int seq;
  final Map<int, List<InkStroke>> pieces;
  final Map<String, Thing> things;
  final InkStroke? added;

  _Change(this.seq, {this.pieces = const {}, this.things = const {}, this.added});

  List<InkStroke> apply(List<InkStroke> strokes) => [
        for (final s in strokes) ...pieces[s.id] ?? [s],
        if (added != null) added!,
      ];
}

/// What the eraser has done since it came down.
class _Wipe {
  final List<InkStroke> before;
  final Map<int, int> from = {}; // each piece, and the stroke it was part of before
  final Set<int> cut = {};

  _Wipe(this.before);
}

/// One pointer that is writing, erasing, circling or pointing, with the tool and sheet it started on.
class _Hand {
  final int pointer;
  final String sheet;
  final BoardTool tool;
  final bool touch;
  final Offset start; // on the glass
  final DateTime since = DateTime.now();
  final List<double> points = [];
  Path path = Path();
  Offset last; // on the glass
  final Offset begin; // on the sheet
  Offset head; // on the sheet
  double reach = 0; // the furthest it has been from where it started, on the glass
  double size = 0;
  bool back, sharp = false, locked = false;
  Timer? still;
  _Wipe? wipe;
  Aid? edge; // what it is being drawn along
  Build? build; // the line it is being built on
  _Grip grip = _Grip.lasso;

  // Only for the whole hand laid on the glass to wipe with: see palm.dart.
  final bool palm;
  final Map<int, Offset> parts = {}; // its touches, and how far each has wiped, on the glass
  bool wiping = false;
  double need = 0; // how far it has to move before it wipes
  double radius; // of what is wiped, on the sheet

  _Hand(this.pointer, this.sheet, this.tool, this.start, this.head,
      {required this.touch, required this.back, this.palm = false})
      : last = start,
        radius = tool.eraser,
        begin = head {
    points.addAll([head.dx, head.dy]);
    path.moveTo(head.dx, head.dy);
  }

  ToolKind get kind => tool.kind;
  int get argb => back ? tool.backArgb : tool.argb;
  Duration get age => DateTime.now().difference(since);

  void add(Offset p) {
    final n = points.length;
    final mid = Offset((points[n - 2] + p.dx) / 2, (points[n - 1] + p.dy) / 2);
    if (n > 2) path.quadraticBezierTo(points[n - 2], points[n - 1], mid.dx, mid.dy);
    points.addAll([p.dx, p.dy]);
    head = p;
  }
}

/// A touch that came down next to a hand already on the glass: part of the same hand until it shows otherwise.
class _Resting {
  final int beside;
  final bool together, atOnce; // both came down at nearly the same moment, or in one movement
  final List<Offset> points;
  double size;

  _Resting(this.beside, Duration apart, this.size, Offset at)
      : together = apart < BoardSurfaceState.young,
        atOnce = apart < _Palming.together,
        points = [at];
}

class BoardSurface extends StatefulWidget {
  final SheetData sheet;
  final BoardTool tool;
  final List<String> aids;
  final String veil; // '', 'curtain' or 'spotlight'
  final void Function(String name, [dynamic data]) onEvent;

  const BoardSurface(
      {super.key,
      required this.sheet,
      required this.tool,
      required this.onEvent,
      this.aids = const [],
      this.veil = ''});

  @override
  State<BoardSurface> createState() => BoardSurfaceState();
}

class BoardSurfaceState extends State<BoardSurface> with TickerProviderStateMixin, _Choosing, _Palming, _Floating {
  // Two touches closer than this are one hand on the glass, unless they come down together and move apart.
  static const handSpan = 180.0;
  static const palm = 60.0;
  static const young = Duration(milliseconds: 300);
  static const holdStill = Duration(milliseconds: 550);
  static const badge = 22.0;

  @override
  List<InkStroke> strokes = [];
  @override
  List<Thing> things = [];
  final Map<String, ui.Image> _pictures = {};
  @override
  final List<_Change> _unheard = [];
  @override
  final Map<int, _Hand> _hands = {};
  @override
  final Map<int, _Resting> _resting = {};
  final List<(Offset, Duration)> _laser = [];
  @override
  final _paper = ValueNotifier(0);
  @override
  final _live = ValueNotifier(0);
  final _ink = ValueNotifier(0);
  late final AnimationController _flight =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 280));
  late final Ticker _fade = createTicker(_fadeLaser);
  late final AppLifecycleListener _life;
  ui.Image? _picture;
  @override
  Size _room = Size.zero;
  double _density = 1;
  @override
  double scale = 1;
  @override
  Offset offset = Offset.zero;
  @override
  int _seq = 0;
  int _nextId = 1;
  DateTime _penSeen = DateTime(0);
  bool _hasPen = false;
  (Mark, Offset, int)? _pressed;

  // The ink as a picture, so a page full of writing costs no more to show under the pen than an empty one.
  ui.Image? _baked;
  int _bakedCount = 0;
  double _bakedScale = 0;
  Offset _bakedOffset = Offset.zero;

  // The two fingers of a pinch, and the view when it began.
  Map<int, Offset>? _pinch;
  Offset _pinchFocus = Offset.zero, _pinchMoved = Offset.zero, _pinchOffset = Offset.zero;
  double _pinchSpan = 1, _pinchScale = 1, _spread = 1;
  Offset _pinchLead = Offset.zero; // how far the fingers went before they were known to be fingers

  @override
  SheetData get _sheet => widget.sheet;
  double get _fit => math.min(_room.width / _sheet.size.width, _room.height / _sheet.size.height);
  bool get _whole => scale <= _fit * 1.02;
  bool get baked => _baked != null;

  @override
  void initState() {
    super.initState();
    // Android may throw away pictures held by the graphics chip while the app is in the background.
    _life = AppLifecycleListener(onResume: _bake);
    _loadInk();
    _loadPicture();
    _loadPictures();
  }

  @override
  void didUpdateWidget(BoardSurface old) {
    super.didUpdateWidget(old);
    if (old.sheet.id != _sheet.id) {
      for (final hand in [..._hands.values]) {
        // What was being written stays on the page it was written on.
        const [ToolKind.pen, ToolKind.eraser, ToolKind.shape].contains(hand.kind) ? _finish(hand) : _drop(hand);
      }
      _unheard.clear();
      _flight.stop();
      _picture?.dispose();
      _picture = null;
      _pressed = null;
      _pinch = null;
      _chosen = null;
      _loadInk();
      _loadPicture();
      fit();
      for (final aid in aids.values) {
        aid.at = _sheet.size.center(Offset.zero);
      }
    } else {
      if (old.sheet.inkVersion != _sheet.inkVersion) _loadInk();
      if (!identical(old.sheet.picture, _sheet.picture)) _loadPicture();
    }
    if (widget.tool.kind != ToolKind.select) _chosen = null;
    if (old.veil != widget.veil) _curtain = 0;
    _loadPictures();
    _bringAids();
    _paper.value++;
    _live.value++;
    _veilMoved.value++;
  }

  @override
  void dispose() {
    for (final hand in _hands.values) {
      hand.still?.cancel();
    }
    _wheelRest?.cancel();
    _life.dispose();
    _flight.dispose();
    _fade.dispose();
    _picture?.dispose();
    _baked?.dispose();
    for (final picture in _pictures.values) {
      picture.dispose();
    }
    super.dispose();
  }

  void _loadInk() {
    for (final hand in _hands.values) {
      if (hand.wipe != null) _reportWipe(hand);
    }
    _unheard.removeWhere((c) => c.seq <= _sheet.inkSeq);
    strokes = _unheard.fold(unpackInk(_sheet.ink), (list, change) => change.apply(list));
    for (final s in strokes) {
      _nextId = math.max(_nextId, s.id + 1);
    }
    for (final hand in _hands.values) {
      if (hand.kind == ToolKind.eraser) hand.wipe = _Wipe(strokes);
    }
    things = [for (final t in _sheet.things) _unheard.fold(t, (now, change) => change.things[now.id] ?? now)];
    final chosen = _chosen;
    if (chosen != null) _choose(chosen.strokes, chosen.things);
    _bake();
  }

  Future<void> _loadPictures() async {
    for (final gone in _pictures.keys.where((name) => !_sheet.pictures.containsKey(name)).toList()) {
      _pictures.remove(gone)!.dispose();
    }
    for (final MapEntry(key: name, value: bytes) in _sheet.pictures.entries) {
      if (_pictures.containsKey(name)) continue;
      final codec = await ui.instantiateImageCodec(bytes);
      final image = (await codec.getNextFrame()).image;
      codec.dispose();
      if (!mounted) return image.dispose();
      if (!_sheet.pictures.containsKey(name) || _pictures.containsKey(name)) {
        image.dispose();
      } else {
        _pictures[name] = image;
        _paper.value++;
        _live.value++;
      }
    }
  }

  Future<void> _loadPicture() async {
    final bytes = _sheet.picture;
    if (bytes.isEmpty) return;
    final codec = await ui.instantiateImageCodec(bytes);
    final image = (await codec.getNextFrame()).image;
    codec.dispose();
    if (!mounted || !identical(bytes, _sheet.picture)) return image.dispose();
    _picture?.dispose();
    _picture = image;
    _paper.value++;
  }

  // ---- view ------------------------------------------------------------------------------------------

  @override
  Offset _toSheet(Offset glass) => (glass - offset) / scale;

  /// Shows the whole sheet.
  void fit() {
    _look(_fit, Offset.zero);
    _bake();
    _tellChosen();
  }

  void _look(double toScale, Offset toOffset) {
    if (_room.isEmpty) return;
    scale = toScale.clamp(_fit, _fit * 8);
    double settle(double value, double room, double sheet) =>
        sheet <= room + 0.5 ? (room - sheet) / 2 : value.clamp(room - sheet, 0.0);
    offset = Offset(
      settle(toOffset.dx, _room.width, _sheet.size.width * scale),
      settle(toOffset.dy, _room.height, _sheet.size.height * scale),
    );
    _paper.value++;
    _ink.value++;
    _live.value++;
    _aidsMoved.value++;
  }

  /// The part of the sheet that is on the glass now.
  Rect get seen => (Offset.zero & _sheet.size)
      .intersect(Rect.fromPoints(_toSheet(Offset.zero), _toSheet(_room.bottomRight(Offset.zero))));

  void _zoomAt(Offset focus, double toScale) {
    final under = _toSheet(focus);
    toScale = toScale.clamp(_fit, _fit * 8);
    _look(toScale, focus - under * toScale);
  }

  void _flyTo(Rect box) {
    final middle = _room.center(Offset.zero);
    final fromScale = scale, fromCentre = _toSheet(middle);
    final toScale = math.min(_room.width / box.width, _room.height / box.height) * 0.9;
    final curve = CurvedAnimation(parent: _flight, curve: Curves.easeInOutCubic);
    void step() {
      final s = ui.lerpDouble(fromScale, toScale, curve.value)!;
      _look(s, middle - Offset.lerp(fromCentre, box.center, curve.value)! * s);
    }

    _flight.reset();
    curve.addListener(step);
    _flight.forward().whenCompleteOrCancel(() {
      curve.removeListener(step);
      curve.dispose();
    });
  }

  // ---- pointers --------------------------------------------------------------------------------------

  void _down(PointerDownEvent e) {
    if (_flight.isAnimating) return;
    widget.onEvent('touch');
    if (widget.tool.learning) return _study(e);
    final at = e.localPosition;
    if (_veilDown(e.pointer, at) || _aidDown(e.pointer, at) || _palmDown(e)) return;
    final mark = _markAt(at);
    if (mark != null) {
      _pressed = (mark, at, e.pointer);
      return;
    }
    if (e.kind != PointerDeviceKind.touch) {
      if (e.kind != PointerDeviceKind.mouse) {
        _hasPen = true;
        // The hand often lands just before the pen does. Whatever it started was not writing.
        for (final hand in [..._hands.values]) {
          if (hand.touch && hand.reach < (hand.palm ? _Palming.sure : 40)) _drop(hand);
        }
      }
      _startHand(e.pointer, at, e);
      return;
    }
    if (_pinch != null || _penBusy || _narrow(e) >= palm) return;
    final touches = _hands.values.where((h) => h.touch && !h.palm);
    // A pen that says it is a pen leaves no doubt about the rest: they are fingers.
    final near = _hasPen ? null : touches.where((h) => (h.last - at).distance < handSpan).firstOrNull;
    if (near != null) {
      _resting[e.pointer] = _Resting(near.pointer, near.age, _contact(e), at);
      return;
    }
    final first = touches.where((h) => h.age < young && h.reach < 60).firstOrNull;
    if (first != null) {
      _startPinch(first, e.pointer, at);
    } else {
      _startHand(e.pointer, at, e);
    }
  }

  @override
  bool get _penBusy =>
      _hands.values.any((h) => !h.touch) || DateTime.now().difference(_penSeen) < const Duration(milliseconds: 600);

  void _move(PointerMoveEvent e) {
    if (_veilHolds.contains(e.pointer)) return _moveVeil(e);
    final aid = _aidDrags[e.pointer];
    if (aid != null) return _moveAid(aid, _toSheet(e.localPosition));
    if (_palmMove(e)) return;
    final pinch = _pinch;
    if (pinch != null && pinch.containsKey(e.pointer)) {
      pinch[e.pointer] = e.localPosition;
      _movePinch();
      return;
    }
    final resting = _resting[e.pointer];
    if (resting != null) {
      _moveResting(resting, e);
      return;
    }
    final hand = _hands[e.pointer];
    if (hand != null) _moveHand(hand, e.localPosition, e);
  }

  void _moveResting(_Resting resting, PointerMoveEvent e) {
    resting.points.add(e.localPosition);
    resting.size = math.max(resting.size, _contact(e));
    final moved = e.localPosition - resting.points.first;
    final first = _hands[resting.beside];
    if (first == null) return;
    // Two fingers of one hand are equally wide and land as one. A pen is thinner than the hand that holds it.
    final alike = resting.atOnce &&
        math.min(first.size, resting.size) > 0 &&
        math.max(first.size, resting.size) < math.min(first.size, resting.size) * 1.6;
    if (moved.distance <= (alike ? 24 : 12)) return;
    final other = first.last - first.start;
    final parting = resting.together && first.reach.clamp(5, 60) == first.reach && moved.dx * other.dx + moved.dy * other.dy < 0;
    if (parting || alike && first.reach.clamp(8, 100) == first.reach) {
      _resting.remove(e.pointer);
      _startPinch(first, e.pointer, e.localPosition);
      _pinchLead = (moved + other) / 2;
    } else if (first.reach < 12) {
      // The touch that moves is the one writing: the one that landed first and stayed put was the hand.
      _takeOver(resting, first, e);
    }
  }

  void _takeOver(_Resting resting, _Hand first, PointerEvent e) {
    _resting.remove(e.pointer);
    _drop(first);
    _startHand(e.pointer, resting.points.first, e);
    for (final p in resting.points.skip(1)) {
      _moveHand(_hands[e.pointer]!, p, e);
    }
  }

  void _up(PointerEvent e) {
    if (_veilHolds.remove(e.pointer) || _aidDrags.remove(e.pointer) != null) return _tellChosen();
    if (_palmUp(e)) return;
    final pressed = _pressed;
    if (pressed != null && pressed.$3 == e.pointer) {
      _pressed = null;
      if (e is PointerUpEvent && (e.localPosition - pressed.$2).distance < 30) widget.onEvent('mark', pressed.$1.id);
      return;
    }
    if (_pinch?.containsKey(e.pointer) ?? false) {
      _endPinch();
      return;
    }
    final resting = _resting[e.pointer];
    if (resting != null) {
      // A dot put down beside a hand that was resting there first.
      final first = _hands[resting.beside];
      if (e is PointerUpEvent && first != null && first.reach < 12 && !resting.together) _takeOver(resting, first, e);
      _resting.remove(e.pointer);
    }
    final hand = _hands[e.pointer];
    if (hand == null) return;
    if (!hand.touch) _penSeen = DateTime.now();
    if (e is PointerCancelEvent && hand.reach < 40) return _drop(hand);
    _finish(hand);
    if (hand.touch) _wrote(hand);
  }

  /// Forgets a pointer as if it had never touched the glass.
  @override
  void _drop(_Hand hand) {
    _hands.remove(hand.pointer)?.still?.cancel();
    final wipe = hand.wipe;
    if (wipe != null && wipe.cut.isNotEmpty) {
      final had = {for (final s in wipe.before) s.id};
      strokes = [
        ...wipe.before,
        for (final s in strokes)
          if (!had.contains(s.id) && !wipe.from.containsKey(s.id)) s,
      ];
      _bake();
    }
    if (hand.kind == ToolKind.select && hand.grip != _Grip.lasso) _putDown(Way.none);
    _live.value++;
  }

  void _startHand(int pointer, Offset at, PointerEvent e) {
    if (widget.tool.kind == ToolKind.select && _hands.values.any((h) => h.kind == ToolKind.select)) return;
    final build = widget.tool.kind == ToolKind.shape && builds.contains(widget.tool.shape)
        ? Build.begin(widget.tool.shape, strokes, _toSheet(at), 30 / scale)
        : null;
    if (build == null && widget.tool.kind == ToolKind.shape && builds.contains(widget.tool.shape)) {
      widget.onEvent('miss');
      return;
    }
    final edge = build == null ? _edgeAt(_toSheet(at)) : null;
    final hand = _Hand(pointer, _sheet.id, widget.tool, at, edge?.along(_toSheet(at), widget.tool.width) ?? _toSheet(at),
        touch: e.kind == PointerDeviceKind.touch, back: _isBack(e))
      ..edge = edge
      ..build = build;
    hand.size = _contact(e);
    _hands[pointer] = hand;
    if (build != null) _build(hand, hand.head);
    if (hand.kind == ToolKind.select) _takeHold(hand, at);
    if (hand.kind == ToolKind.eraser) {
      hand.wipe = _Wipe(strokes);
      _wipe(hand, hand.head, hand.head);
    }
    if (hand.kind == ToolKind.laser) _shine(hand.head);
    _live.value++;
  }

  static double _contact(PointerEvent e) => math.max(e.radiusMajor, e.radiusMinor) * 2;

  /// Some boards measure a contact one way only, and leave the other at zero.
  static double _narrow(PointerEvent e) => (e.radiusMinor > 0 ? e.radiusMinor : e.radiusMajor) * 2;

  bool _isBack(PointerEvent e) {
    if (e.kind == PointerDeviceKind.invertedStylus) return true;
    if (e.kind == PointerDeviceKind.stylus) return e.buttons & (kPrimaryStylusButton | kSecondaryStylusButton) != 0;
    return e.kind == PointerDeviceKind.touch && widget.tool.backSize > 0 && _contact(e) >= widget.tool.backSize;
  }

  void _moveHand(_Hand hand, Offset at, PointerEvent e) {
    // Infrared frames measure a contact properly only once it has settled.
    if (hand.age < const Duration(milliseconds: 80)) {
      hand.size = math.max(hand.size, _contact(e));
      hand.back = hand.back || _isBack(e);
    }
    final step = (at - hand.last).distance;
    if (step < 0.7 || hand.locked) return;
    final from = hand.head, to = hand.edge?.along(_toSheet(at), hand.tool.width) ?? _toSheet(at);
    hand.last = at;
    hand.reach = math.max(hand.reach, (at - hand.start).distance);
    switch (hand.kind) {
      case ToolKind.eraser:
        _wipe(hand, from, to);
        hand.head = to;
      case ToolKind.laser:
        hand.head = to;
        _shine(to);
      case ToolKind.question:
        hand.add(to);
      case ToolKind.select:
        _drag(hand, to);
      case ToolKind.shape when hand.tool.shape == 'angle':
        hand.add(to);
      case ToolKind.shape when hand.build != null:
        _build(hand, to);
      case ToolKind.shape:
        final (points, sharp) = shapePoints(hand.tool.shape, hand.begin, to);
        _shape(hand, points, sharp);
        hand.head = to;
      case ToolKind.pen:
        hand.add(to);
        if (hand.edge == null && (step > 2 || hand.still == null)) {
          hand.still?.cancel();
          hand.still = Timer(holdStill, () => _held(hand));
        }
    }
    _live.value++;
  }

  void _shape(_Hand hand, Float32List points, bool sharp) {
    hand.points
      ..clear()
      ..addAll(points);
    hand
      ..path = points.isEmpty ? Path() : strokePath(points, sharp: sharp)
      ..sharp = sharp;
  }

  void _build(_Hand hand, Offset to) {
    hand.head = to;
    _shape(hand, hand.build!.to(to) ?? Float32List(0), hand.build!.sharp);
  }

  void _held(_Hand hand) {
    if (hand.reach < 40 || !_hands.containsKey(hand.pointer)) return;
    final points = Float32List.fromList(hand.points).buffer.asUint8List();
    widget.onEvent('hold', [hand.pointer, points]);
  }

  /// Puts the clean shape Python recognised in place of the line still under the pen.
  void snap(int pointer, Uint8List points, bool sharp) {
    final hand = _hands[pointer];
    if (hand == null) return;
    final list = Float32List.sublistView(Uint8List.fromList(points));
    hand.points
      ..clear()
      ..addAll(list);
    hand
      ..path = strokePath(list, sharp: sharp)
      ..head = Offset(list[list.length - 2], list[list.length - 1])
      ..sharp = sharp
      ..locked = true;
    HapticFeedback.selectionClick();
    _live.value++;
  }

  @override
  void _finish(_Hand hand) {
    _hands.remove(hand.pointer)?.still?.cancel();
    switch (hand.kind) {
      case ToolKind.select:
        _letGo(hand);
      case ToolKind.shape when hand.build == null ? hand.reach < 10 : hand.points.isEmpty:
        break;
      case ToolKind.shape when hand.tool.shape == 'angle':
        widget.onEvent('angle', [hand.sheet, Float32List.fromList(hand.points).buffer.asUint8List()]);
      case ToolKind.pen || ToolKind.shape:
        final s = InkStroke(_nextId++, hand.argb, hand.tool.width, Float32List.fromList(hand.points),
            sharp: hand.sharp);
        _unheard.add(_Change(++_seq, added: s));
        strokes = [...strokes, s];
        strokes.length - _bakedCount > 20 ? _bake() : _ink.value++;
        widget.onEvent('stroke', [hand.sheet, _seq, packInk([s]), hand.size]);
      case ToolKind.eraser:
        _reportWipe(hand);
        _bake();
      case ToolKind.question:
        final box = hand.path.getBounds().intersect(Offset.zero & _sheet.size);
        if (box.width * scale < 40 || box.height * scale < 24) break;
        if (_sheet.askable) _flyTo(box);
        widget.onEvent('question', [box.left, box.top, box.width, box.height]);
      case ToolKind.laser:
        break;
    }
    _live.value++;
  }

  void _reportWipe(_Hand hand) {
    final wipe = hand.wipe!;
    if (wipe.cut.isEmpty) return;
    final pieces = {for (final id in wipe.cut) id: <InkStroke>[]};
    for (final s in strokes) {
      pieces[wipe.from[s.id]]?.add(s);
    }
    _unheard.add(_Change(++_seq, pieces: pieces));
    widget.onEvent('erase', [
      hand.sheet,
      _seq,
      [...pieces.keys],
      [for (final left in pieces.values) packInk(left)],
    ]);
  }

  @override
  void _wipe(_Hand hand, Offset from, Offset to) {
    final wipe = hand.wipe!, radius = hand.radius;
    final steps = math.max(1, ((to - from).distance / (radius / 2)).ceil());
    var changed = false;
    for (var i = 1; i <= steps; i++) {
      final at = Offset.lerp(from, to, i / steps)!;
      final next = <InkStroke>[];
      for (final s in strokes) {
        final pieces = cutStroke(s, at, radius);
        if (pieces == null) {
          next.add(s);
          continue;
        }
        changed = true;
        final origin = wipe.from[s.id] ?? s.id;
        // Ink another hand added since this wipe began is cut as itself.
        wipe.cut.add(origin);
        for (final points in pieces) {
          wipe.from[_nextId] = origin;
          next.add(InkStroke(_nextId++, s.argb, s.width, points, sharp: s.sharp));
        }
      }
      strokes = next;
    }
    if (!changed) return;
    _unbake();
    _ink.value++;
  }

  // ---- two fingers -----------------------------------------------------------------------------------

  void _startPinch(_Hand first, int pointer, Offset b) {
    _drop(first);
    final a = first.last;
    _pinch = {first.pointer: a, pointer: b};
    _pinchFocus = (a + b) / 2;
    _pinchSpan = math.max(1, (a - b).distance);
    _pinchScale = scale;
    _pinchOffset = offset;
    _pinchMoved = _pinchLead = Offset.zero;
    _spread = 1;
  }

  void _movePinch() {
    final [a, b] = _pinch!.values.toList();
    final focus = (a + b) / 2;
    _pinchMoved = focus - _pinchFocus;
    _spread = (a - b).distance / _pinchSpan;
    // A little spread is only the hand moving; without this every swipe would also nudge the zoom.
    final grow = (_spread - 1).abs() < 0.08 ? 1.0 : _spread;
    final under = (_pinchFocus - _pinchOffset) / _pinchScale, to = (_pinchScale * grow).clamp(_fit, _fit * 8);
    _look(to, focus - under * to);
  }

  /// One of the two fingers was no finger: the view goes back to where it was.
  @override
  void _leavePinch(int pointer) {
    if (_pressed?.$3 == pointer) _pressed = null;
    if (!(_pinch?.containsKey(pointer) ?? false)) return;
    _pinch = null;
    _look(_pinchScale, _pinchOffset);
    _bake();
  }

  void _endPinch() {
    _pinch = null;
    final m = _pinchMoved + _pinchLead, spread = (_spread - 1).abs();
    // Fingers held close together always part a little on the way.
    final swiped = _pinchScale <= _fit * 1.02 && m.distance > 90 && (spread < 0.15 || spread * _pinchSpan < m.distance * 0.3);
    if (swiped) _look(_pinchScale, _pinchOffset);
    _bake();
    _tellChosen();
    if (swiped) {
      // Up is onwards, and so is right: an Arabic book turns that way.
      widget.onEvent('swipe', (m.dy.abs() > m.dx.abs() ? m.dy < 0 : m.dx > 0) ? 1 : -1);
    } else {
      widget.onEvent('zoom', scale / _fit);
    }
  }

  Timer? _wheelRest;

  void _signal(PointerSignalEvent e) {
    if (e is! PointerScrollEvent) return;
    const rest = Duration(milliseconds: 250);
    if (HardwareKeyboard.instance.isControlPressed) {
      _zoomAt(e.localPosition, scale * math.exp(-e.scrollDelta.dy / 400));
      _wheelRest?.cancel();
      _wheelRest = Timer(rest, () {
        _bake();
        widget.onEvent('zoom', scale / _fit);
      });
    } else if (!_whole) {
      _look(scale, offset - e.scrollDelta);
    } else if (_wheelRest?.isActive != true) {
      _wheelRest = Timer(rest, () {});
      widget.onEvent('swipe', e.scrollDelta.dy > 0 ? 1 : -1);
    }
  }

  // ---- laser and badges ------------------------------------------------------------------------------

  Duration _now = Duration.zero;

  @override
  void _shine(Offset at) {
    if (!_fade.isActive) {
      _now = Duration.zero;
      _fade.start();
    }
    _laser.add((at, _now));
  }

  void _fadeLaser(Duration elapsed) {
    _now = elapsed;
    _laser.removeWhere((p) => elapsed - p.$2 > const Duration(milliseconds: 700));
    if (_laser.isEmpty && !_hands.values.any((h) => h.kind == ToolKind.laser)) _fade.stop();
    _live.value++;
  }

  Offset _badgeCentre(Mark m) => m.box.topRight * scale + offset;

  Mark? _markAt(Offset glass) =>
      _sheet.marks.reversed.where((m) => (_badgeCentre(m) - glass).distance < badge * 1.4).firstOrNull;

  // ---- painting --------------------------------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    _density = View.of(context).devicePixelRatio;
    Widget layer(Listenable on, void Function(Canvas) paint) =>
        Positioned.fill(child: RepaintBoundary(child: CustomPaint(painter: _Layer(on, paint))));
    return LayoutBuilder(builder: (context, constraints) {
      // The keyboard only covers the sheet. It must not squeeze it, or lose the place it was zoomed to.
      final keyboard = View.of(context).viewInsets.bottom > 0 && constraints.maxWidth == _room.width;
      if (constraints.biggest != _room && !keyboard) {
        _room = constraints.biggest;
        fit();
        _bringAids();
      }
      return Listener(
        behavior: HitTestBehavior.opaque,
        onPointerDown: _down,
        onPointerMove: _move,
        onPointerUp: _up,
        onPointerCancel: _up,
        onPointerSignal: _signal,
        child: ClipRect(
          child: Stack(children: [
            layer(_paper, _paintPaper),
            layer(_ink, _paintInk),
            layer(_aidsMoved, _paintAids),
            layer(_live, _paintLive),
            layer(_veilMoved, _paintVeil),
          ]),
        ),
      );
    });
  }

  void _paintPaper(Canvas canvas) {
    canvas.drawColor(const Color(0xFFE4E9F0), BlendMode.src);
    final page = offset & _sheet.size * scale;
    canvas.drawRect(page, Paint()..color = const Color(0xFFFFFFFF));
    final picture = _picture;
    if (picture != null) {
      final whole = Rect.fromLTWH(0, 0, picture.width.toDouble(), picture.height.toDouble());
      var place = page;
      if ((picture.width - page.width * _density).abs() < 2) {
        // Made for this very view: shown pixel for pixel, or small print turns soft.
        double snap(double v) => (v * _density).round() / _density;
        place = Offset(snap(page.left), snap(page.top)) & whole.size / _density;
      }
      canvas.drawImageRect(picture, whole, place, Paint()..filterQuality = FilterQuality.medium);
    }
    canvas.save();
    _ontoSheet(canvas);
    for (final t in things) {
      if (!_carried(thing: t.id)) t.paint(canvas, (name) => _pictures[name]);
    }
    final pen = Paint()
      ..color = const Color(0xFFFFE54A)
      ..blendMode = BlendMode.multiply;
    for (final word in _sheet.found) {
      canvas.drawRRect(RRect.fromRectAndRadius(word.inflate(2), const Radius.circular(3)), pen);
    }
    canvas.restore();
    for (final (i, m) in _sheet.marks.indexed) {
      final box = Rect.fromPoints(m.box.topLeft * scale + offset, m.box.bottomRight * scale + offset);
      canvas.drawRRect(RRect.fromRectAndRadius(box, const Radius.circular(10)), strokePaint(0x801A73E8, 2));
      canvas.drawCircle(_badgeCentre(m), badge, Paint()..color = const Color(0xFF1A73E8));
      final text = TextPainter(
          text: TextSpan(
              text: '${i + 1}',
              style: const TextStyle(color: Color(0xFFFFFFFF), fontSize: 20, fontWeight: FontWeight.bold)),
          textDirection: TextDirection.ltr)
        ..layout();
      text.paint(canvas, _badgeCentre(m) - text.size.center(Offset.zero));
      text.dispose();
    }
  }

  void _unbake() {
    _baked?.dispose();
    _baked = null;
    _bakedCount = 0;
  }

  @override
  void _bake() {
    _unbake();
    _ink.value++;
    if (strokes.length < 20 || _room.isEmpty) return;
    final recorder = ui.PictureRecorder();
    _paintStrokes(Canvas(recorder)..scale(_density), strokes);
    final drawing = recorder.endRecording();
    _baked = drawing.toImageSync((_room.width * _density).ceil(), (_room.height * _density).ceil());
    drawing.dispose();
    _bakedCount = strokes.length;
    _bakedScale = scale;
    _bakedOffset = offset;
  }

  void _paintInk(Canvas canvas) {
    final baked = _baked;
    if (baked == null || _bakedScale != scale || _bakedOffset != offset) return _paintStrokes(canvas, strokes);
    canvas
      ..save()
      ..scale(1 / _density)
      ..drawImage(baked, Offset.zero, Paint())
      ..restore();
    _paintStrokes(canvas, strokes.skip(_bakedCount));
  }

  void _paintStrokes(Canvas canvas, Iterable<InkStroke> some) {
    _ontoSheet(canvas);
    final seen = Rect.fromPoints(_toSheet(Offset.zero), _toSheet(_room.bottomRight(Offset.zero)));
    for (final s in some) {
      if (s.bounds.overlaps(seen) && !_carried(stroke: s.id)) canvas.drawPath(s.path, s.paint);
    }
  }

  @override
  void _ontoSheet(Canvas canvas, {bool clip = true}) {
    canvas
      ..translate(offset.dx, offset.dy)
      ..scale(scale);
    if (clip) canvas.clipRect(Offset.zero & _sheet.size);
  }

  void _paintLive(Canvas canvas) {
    _ontoSheet(canvas);
    _paintChosen(canvas, (name) => _pictures[name]);
    _paintStudy(canvas);
    for (final hand in _hands.values) {
      switch (hand.kind) {
        case ToolKind.pen:
          _paintHand(canvas, hand, strokePaint(hand.argb, hand.tool.width));
          if (hand.edge != null) _paintLength(canvas, hand);
        case ToolKind.shape:
          for (final (a, b) in hand.build?.on ?? const <Side>[]) {
            canvas.drawLine(a, b, strokePaint(0x551A73E8, 10 / scale));
          }
          _paintHand(canvas, hand, strokePaint(hand.argb, hand.tool.width));
          if (hand.tool.shape == 'line') _paintLength(canvas, hand);
        case ToolKind.select:
          if (hand.grip == _Grip.lasso) _paintHand(canvas, hand, strokePaint(0xFF1A73E8, 3 / scale));
        case ToolKind.question:
          canvas.drawRRect(RRect.fromRectAndRadius(hand.path.getBounds(), Radius.circular(10 / scale)),
              Paint()..color = const Color(0x221A73E8));
          _paintHand(canvas, hand, strokePaint(0xFF1A73E8, 4 / scale));
        case ToolKind.eraser:
          final places = hand.palm ? [if (hand.wiping) ...hand.parts.values.map(_toSheet)] : [hand.head];
          for (final at in places) {
            canvas.drawCircle(at, hand.radius, Paint()..color = const Color(0x331A73E8));
            canvas.drawCircle(at, hand.radius, strokePaint(0xFF1A73E8, 2 / scale));
          }
        case ToolKind.laser:
          canvas.drawCircle(hand.head, 14 / scale, Paint()..color = const Color(0x55FF1744));
          canvas.drawCircle(hand.head, 7 / scale, Paint()..color = const Color(0xFFFF1744));
      }
    }
    for (var i = 1; i < _laser.length; i++) {
      final (a, before) = _laser[i - 1];
      final (b, at) = _laser[i];
      final left = 1 - (_now - at).inMilliseconds / 700;
      // A long gap is the pointer lifted and put down somewhere else.
      if (left > 0 && at - before < const Duration(milliseconds: 120)) {
        canvas.drawLine(a, b, strokePaint(0xFFFF1744, 8 * left / scale));
      }
    }
  }

  void _paintHand(Canvas canvas, _Hand hand, Paint paint) {
    if (hand.locked || hand.kind == ToolKind.shape && hand.tool.shape != 'angle') return canvas.drawPath(hand.path, paint);
    final p = hand.points, n = p.length;
    if (paint.color.a < 1 || n < 6) return canvas.drawPath(strokePath(Float32List.fromList(p)), paint);
    // The finished curve stops half way to the last point; the rest is drawn fresh so ink reaches the pen tip.
    canvas.drawPath(hand.path, paint);
    canvas.drawLine(Offset((p[n - 4] + p[n - 2]) / 2, (p[n - 3] + p[n - 1]) / 2), hand.head, paint);
  }
}

class _Layer extends CustomPainter {
  final void Function(Canvas) draw;

  _Layer(Listenable on, this.draw) : super(repaint: on);

  @override
  void paint(Canvas canvas, Size size) => draw(canvas);

  @override
  bool shouldRepaint(_Layer old) => false;
}
