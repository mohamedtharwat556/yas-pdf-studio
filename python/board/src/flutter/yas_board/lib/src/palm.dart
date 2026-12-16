part of 'surface.dart';

/// A touch on the glass. What it is only shows a moment after it lands, once the board has measured it.
class _Touch {
  final Offset start;
  final DateTime since = DateTime.now();
  Offset at;
  double girth; // the widest it was in its first moments
  double reach = 0; // the furthest it has been from where it landed
  bool settled = false; // part of a hand, and no longer anything else

  _Touch(this.start, this.girth) : at = start;

  Duration get age => DateTime.now().difference(since);
}

/// Wiping with the hand itself, once the board has been taught what that hand looks like.
///
/// A hand also rests on the glass while it writes. So it wipes only when it moves with no pen beside it, and a pen that
/// comes down right after it brings back what it wiped.
mixin _Palming on _Choosing {
  static const landing = Duration(milliseconds: 220); // how long a board takes to measure a contact
  static const together = Duration(milliseconds: 120); // landed in one movement
  static const sure = 60.0; // a hand that went this far is wiping, whatever lands beside it

  final Map<int, _Touch> _touches = {};
  (Offset, DateTime)? _inked, _wiped; // where and when a pen, and a wiping hand, last left the glass
  int _most = 0;
  final List<_Touch> _seen = [];

  Map<int, _Hand> get _hands;
  Map<int, _Resting> get _resting;
  bool get _penBusy;
  Offset _toSheet(Offset glass);
  void _drop(_Hand hand);
  void _finish(_Hand hand);
  void _wipe(_Hand hand, Offset from, Offset to);
  void _leavePinch(int pointer);
  void _shine(Offset at);

  BoardTool get _tool => widget.tool;
  Iterable<_Hand> get _palms => _hands.values.where((h) => h.palm);

  /// Some boards know a hand when they see one, and name it instead of measuring it.
  static double _girth(PointerEvent e) => switch (e.kind) {
        PointerDeviceKind.touch => BoardSurfaceState._contact(e),
        PointerDeviceKind.unknown => 1000,
        PointerDeviceKind.invertedStylus => 900,
        _ => 0,
      };

  static bool _near(Offset a, Offset b) => (a - b).distance < BoardSurfaceState.handSpan;

  static bool _just((Offset, DateTime)? left, Offset at, int milliseconds) =>
      left != null && _near(left.$1, at) && DateTime.now().difference(left.$2).inMilliseconds < milliseconds;

  bool _wide(_Touch touch) => _tool.handSize > 0 && touch.girth >= _tool.handSize;

  /// The touches that have just landed around this place.
  List<int> _company(Offset at) => [
        for (final MapEntry(key: pointer, value: touch) in _touches.entries)
          if (!touch.settled && touch.age < landing && _near(touch.at, at)) pointer
      ];

  // Each of these says whether it has dealt with the pointer.

  bool _palmDown(PointerDownEvent e) {
    final named = e.kind == PointerDeviceKind.unknown || e.kind == PointerDeviceKind.invertedStylus;
    final known = e.kind == PointerDeviceKind.touch && (_tool.handSize > 0 || _tool.handTouches > 0);
    if (!known && !(named && _tool.handSize > 400)) return false;
    final at = e.localPosition, touch = _touches[e.pointer] = _Touch(at, _girth(e));
    final palm = _palms.where((p) => p.parts.values.any((part) => _near(part, at))).firstOrNull;
    if (palm != null) {
      if (_wide(touch) || palm.wiping && palm.reach >= sure) {
        touch.settled = true;
        palm.parts[e.pointer] = at;
        return true;
      }
      // Something thin beside a hand that has hardly moved is the pen, and the hand only rests there.
      if (palm.age > together) _drop(palm);
      return false;
    }
    if (_just(_wiped, at, 250)) {
      _lay([e.pointer]); // the same hand, lost for a moment
      return true;
    }
    return _decide(e.pointer, touch);
  }

  bool _palmMove(PointerMoveEvent e) {
    final touch = _touches[e.pointer];
    if (touch == null) return false;
    touch.at = e.localPosition;
    touch.reach = math.max(touch.reach, (touch.at - touch.start).distance);
    if (touch.age < landing) touch.girth = math.max(touch.girth, _girth(e));
    if (_tool.learning) {
      if (identical(touch, _seen.firstOrNull)) _shine(_toSheet(touch.at));
      _live.value++;
      return true;
    }
    if (!touch.settled) return _decide(e.pointer, touch);
    final palm = _palms.where((p) => p.parts.containsKey(e.pointer)).firstOrNull;
    if (palm != null) _sweep(palm);
    return true;
  }

  bool _palmUp(PointerEvent e) {
    final touch = _touches.remove(e.pointer);
    if (touch == null) return false;
    if (_tool.learning) {
      if (_touches.isEmpty) _report();
      return true;
    }
    if (!touch.settled) return false;
    final palm = _palms.where((p) => p.parts.containsKey(e.pointer)).firstOrNull;
    palm?.parts.remove(e.pointer);
    if (palm != null && palm.parts.isEmpty) {
      if (palm.wiping) _wiped = (touch.at, DateTime.now());
      palm.wiping ? _finish(palm) : _drop(palm);
    }
    return true;
  }

  bool _decide(int pointer, _Touch touch) {
    if (touch.age > landing) return false;
    final company = _company(touch.at), wide = _wide(touch);
    if (!wide && (_tool.handTouches == 0 || company.length < _tool.handTouches)) return false;
    _lay(wide ? [pointer] : company);
    return true;
  }

  /// These touches are a hand. Whatever they had begun was not writing.
  void _lay(List<int> pointers) {
    final at = _touches[pointers.first]!.at;
    final resting = _penBusy ||
        _hands.values.any((h) =>
            h.touch && !h.palm && !pointers.contains(h.pointer) && _near(h.last, at) && (h.age > together || h.reach > 12));
    pointers.forEach(_settle);
    if (resting) return;
    final palm = _Hand(pointers.first, _sheet.id, const BoardTool(kind: ToolKind.eraser), at, _toSheet(at),
        touch: true, back: false, palm: true)
      ..need = _just(_inked, at, 400) ? 120 : 18
      ..wipe = _Wipe(strokes);
    for (final pointer in pointers) {
      palm.parts[pointer] = _touches[pointer]!.start;
    }
    _hands[palm.pointer] = palm;
    _sweep(palm);
  }

  void _settle(int pointer) {
    _touches[pointer]?.settled = true;
    _resting.remove(pointer);
    _leavePinch(pointer);
    final begun = _hands[pointer];
    if (begun != null) _drop(begun);
  }

  void _sweep(_Hand palm) {
    final parts = palm.parts, touches = [for (final pointer in parts.keys) _touches[pointer]!];
    palm.reach = touches.fold(palm.reach, (most, t) => math.max(most, t.reach));
    final begins = !palm.wiping;
    if (begins) {
      if (palm.reach < palm.need) return;
      final at = touches.first.at;
      final beside = [..._hands.values.where((h) => h.touch && !h.palm && _near(h.last, at))];
      // What landed in the same movement and kept beside the hand is a part of it. Anything else is a pen.
      if (beside.any((h) => h.since.difference(palm.since).abs() > together || h.reach > palm.reach * 1.5)) {
        return _drop(palm);
      }
      for (final h in beside) {
        final touch = _touches[h.pointer];
        _settle(h.pointer);
        if (touch != null) parts[h.pointer] = touch.start;
      }
      palm.wiping = true;
      if (_chosen != null) _choose({}, {});
    }
    final widest = touches.fold(0.0, (most, t) => math.max(most, t.girth));
    palm.radius = (widest < 80 || widest > 400 ? 40 : math.min(widest / 2, 110)) / scale;
    for (final MapEntry(key: pointer, value: from) in [...parts.entries]) {
      final to = _touches[pointer]!.at;
      if (to == from && !begins) continue;
      _wipe(palm, _toSheet(from), _toSheet(to));
      parts[pointer] = to;
    }
    _live.value++;
  }

  /// A pen has left the glass here. A hand lying still beside it was the one that held it.
  void _wrote(_Hand hand) {
    _inked = (hand.last, DateTime.now());
    for (final palm in [..._palms]) {
      if (!palm.wiping && palm.parts.values.any((part) => _near(part, hand.last))) _drop(palm);
    }
  }

  // ---- being taught ----------------------------------------------------------------------------------

  void _study(PointerDownEvent e) {
    if (_touches.isEmpty) {
      _seen.clear();
      _most = 0;
    }
    _seen.add(_touches[e.pointer] = _Touch(e.localPosition, _girth(e)));
    _most = math.max(_most, _company(e.localPosition).length);
    _live.value++;
  }

  /// Everything has left the glass: how thin and how wide what moved was, and how many touches landed as one.
  void _report() {
    final far = _seen.fold(0.0, (most, t) => math.max(most, t.reach));
    final moved = [for (final t in _seen) if (t.reach >= far / 2) t.girth];
    _live.value++;
    if (far >= 30) widget.onEvent('sample', [moved.reduce(math.min), moved.reduce(math.max), _most]);
  }

  void _paintStudy(Canvas canvas) {
    if (!_tool.learning) return;
    for (final t in _touches.values) {
      final size = math.max(14.0, t.girth > 400 ? 40.0 : t.girth / 2) / scale;
      canvas.drawCircle(_toSheet(t.at), size, Paint()..color = const Color(0x331A73E8));
      canvas.drawCircle(_toSheet(t.at), size, strokePaint(0xFF1A73E8, 2 / scale));
    }
  }
}
