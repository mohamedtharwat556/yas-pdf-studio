part of 'surface.dart';

/// A finger pushing or turning a ruler or protractor.
class _AidDrag {
  final Aid aid;
  final bool turning;
  final Offset start, from; // the finger and the aid, on the sheet
  bool moving = false;

  _AidDrag(this.aid, this.turning, this.start) : from = aid.at;
}

/// What lies over the sheet and is never part of it: ruler and protractor, curtain and spotlight.
mixin _Floating on State<BoardSurface> {
  Map<int, _Hand> get _hands;
  double get scale;
  Size get _room;
  SheetData get _sheet;
  Offset _toSheet(Offset glass);
  void _ontoSheet(Canvas canvas, {bool clip = true});

  // ---- ruler and protractor --------------------------------------------------------------------------

  final Map<String, Aid> aids = {};
  final Map<int, _AidDrag> _aidDrags = {};
  final _aidsMoved = ValueNotifier(0);

  void _bringAids() {
    aids.removeWhere((kind, _) => !widget.aids.contains(kind));
    for (final kind in widget.aids) {
      aids.putIfAbsent(kind, () => Aid(kind, _toSheet(_room.center(Offset.zero))));
    }
    _aidsMoved.value++;
  }

  /// The edge a line begun here is meant to run along, if any.
  Aid? _edgeAt(Offset sheet) {
    final tool = widget.tool;
    final straight = tool.kind == ToolKind.shape && (tool.shape == 'line' || tool.shape == 'arrow');
    if (tool.kind != ToolKind.pen && !straight) return null;
    final aid = aids.values.where((a) => a.near(sheet, 18 / scale)).lastOrNull;
    // Now it is being drawn along, so the hand holding it down no longer pushes it.
    if (aid != null) _aidDrags.removeWhere((_, drag) => drag.aid == aid);
    return aid;
  }

  bool _aidDown(int pointer, Offset at) {
    final p = _toSheet(at);
    for (final aid in aids.values.toList().reversed) {
      final own = aid.toOwn(p), reach = math.max(Aid.button * 1.4, 26 / scale);
      final onKnob = (own - aid.knob).distance < reach;
      if (!aid.covers(p) && !onKnob) continue;
      if (_hands.isNotEmpty) return true; // the side of the hand that is drawing along it
      if ((own - aid.cross).distance < reach) {
        aids.remove(aid.kind);
        widget.onEvent('aid', [...aids.keys]);
      } else {
        _aidDrags[pointer] = _AidDrag(aid, onKnob, p);
      }
      _aidsMoved.value++;
      return true;
    }
    return false;
  }

  void _moveAid(_AidDrag drag, Offset to) {
    if (!drag.moving && (to - drag.start).distance * scale < 8) return;
    drag.moving = true;
    final aid = drag.aid;
    if (drag.turning) {
      final middle = aid.toSheet(aid.middle), now = aid.toSheet(aid.knob) - middle, then = to - middle;
      aid.turnTo(aid.turn + (then.direction - now.direction + 3 * math.pi) % (2 * math.pi) - math.pi);
    } else {
      final size = _sheet.size, at = drag.from + to - drag.start;
      aid.at = Offset(at.dx.clamp(0, size.width), at.dy.clamp(0, size.height));
    }
    _aidsMoved.value++;
  }

  void _paintAids(Canvas canvas) {
    _ontoSheet(canvas, clip: false);
    for (final aid in aids.values) {
      aid.paint(canvas, scale);
    }
  }

  /// How long the line being drawn is, in centimetres of the sheet.
  void _paintLength(Canvas canvas, _Hand hand) {
    final long = (hand.head - hand.begin).distance / cm;
    if (long < 0.3) return;
    final words = layText('${long.toStringAsFixed(1)} سم', 18 / scale, 200 / scale, argb: 0xFFFFFFFF, measure: true);
    final box = Rect.fromLTWH(
        hand.head.dx + 24 / scale, hand.head.dy - 60 / scale, words.width + 20 / scale, words.height + 4 / scale);
    canvas.drawRRect(
        RRect.fromRectAndRadius(box, Radius.circular(12 / scale)), Paint()..color = const Color(0xE60F4C81));
    words.paint(canvas, box.topLeft + Offset(10 / scale, 2 / scale));
    words.dispose();
  }

  // ---- curtain and spotlight -------------------------------------------------------------------------

  static const rim = 34.0; // how near its edge a finger has to be to widen the light

  final Set<int> _veilHolds = {};
  final _veilMoved = ValueNotifier(0);
  double _curtain = 0; // how much of the glass it has uncovered, from the top
  Offset _lamp = const Offset(0.5, 0.45); // the middle of the light, as parts of the glass
  double _light = 170;
  bool _widening = false;

  Offset get _lampAt => Offset(_lamp.dx * _room.width, _lamp.dy * _room.height);

  bool _veilDown(int pointer, Offset at) {
    if (widget.veil.isEmpty || widget.veil == 'curtain' && at.dy < _curtain * _room.height - 24) return false;
    if (_veilHolds.isNotEmpty) return true;
    _veilHolds.add(pointer);
    if (widget.veil == 'spotlight') {
      final away = (at - _lampAt).distance;
      _widening = (away - _light).abs() < rim;
      // Touched out in the dark, the light comes to the finger.
      if (away > _light + rim) _lamp = Offset(at.dx / _room.width, at.dy / _room.height);
    }
    _veilMoved.value++;
    return true;
  }

  void _moveVeil(PointerMoveEvent e) {
    final d = e.localDelta;
    if (widget.veil == 'curtain') {
      _curtain = (_curtain + d.dy / _room.height).clamp(0.0, 0.97);
    } else if (_widening) {
      _light = (e.localPosition - _lampAt).distance.clamp(60.0, _room.longestSide);
    } else {
      _lamp = Offset((_lamp.dx + d.dx / _room.width).clamp(0, 1), (_lamp.dy + d.dy / _room.height).clamp(0, 1));
    }
    _veilMoved.value++;
  }

  void _paintVeil(Canvas canvas) {
    if (widget.veil == 'curtain') {
      final top = _curtain * _room.height, middle = Offset(_room.width / 2, top + 30);
      final tab = Rect.fromCenter(center: middle, width: 150, height: 34);
      canvas
        ..drawRect(Rect.fromLTRB(0, top, _room.width, _room.height), Paint()..color = const Color(0xFF23384C))
        ..drawRRect(RRect.fromRectAndRadius(tab, const Radius.circular(17)), Paint()..color = const Color(0xFFFFFFFF))
        ..drawPath(
            Path()
              ..moveTo(middle.dx - 12, middle.dy - 5)
              ..lineTo(middle.dx, middle.dy + 7)
              ..lineTo(middle.dx + 12, middle.dy - 5),
            strokePaint(0xFF23384C, 4));
    } else if (widget.veil == 'spotlight') {
      final dark = Path()
        ..fillType = PathFillType.evenOdd
        ..addRect(Offset.zero & _room)
        ..addOval(Rect.fromCircle(center: _lampAt, radius: _light));
      canvas
        ..drawPath(dark, Paint()..color = const Color(0xD9000000))
        ..drawCircle(_lampAt, _light, strokePaint(0xFFFFFFFF, 3));
    }
  }
}
