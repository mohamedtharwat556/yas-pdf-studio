import 'dart:math' as math;

import 'package:flutter/painting.dart';

import 'ink.dart';

const cm = 72 / 2.54; // sheet points

/// A ruler or a protractor lying on the sheet: pushed about with a finger, turned by its knob, and drawn along.
///
/// Its own space has the origin at the middle of its drawing edge, which lies along x, with the body below it for the
/// ruler and above it for the protractor.
class Aid {
  final String kind;
  Offset at; // of the origin, on the sheet
  double turn = 0;

  Aid(this.kind, this.at);

  static const length = 15 * cm, deep = 2.3 * cm, radius = 5.5 * cm, spare = 0.5 * cm, button = 0.5 * cm;

  bool get isRuler => kind == 'ruler';
  double get half => isRuler ? length / 2 + spare : radius + spare;
  Offset get knob => isRuler ? Offset(half - 0.7 * cm, deep - 0.65 * cm) : Offset(half * 0.36, -half * 0.36);
  Offset get middle => isRuler ? const Offset(0, deep / 2) : Offset.zero;
  Offset get cross => Offset(-knob.dx, knob.dy);

  Offset toOwn(Offset sheet) {
    final p = sheet - at, c = math.cos(turn), s = math.sin(turn);
    return Offset(p.dx * c + p.dy * s, p.dy * c - p.dx * s);
  }

  Offset toSheet(Offset own) {
    final c = math.cos(turn), s = math.sin(turn);
    return at + Offset(own.dx * c - own.dy * s, own.dx * s + own.dy * c);
  }

  bool covers(Offset sheet) {
    final p = toOwn(sheet);
    return isRuler ? p.dx.abs() <= half && p.dy >= 0 && p.dy <= deep : p.dy <= 0 && p.distance <= half;
  }

  /// Whether a line begun here was meant to run along the edge. [reach] is in sheet points.
  bool near(Offset sheet, double reach) {
    final p = toOwn(sheet), away = isRuler ? -p.dy : p.dy;
    return p.dx.abs() <= half + reach && away >= -reach / 3 && away <= reach;
  }

  /// The nearest place to write along the edge with a pen this wide.
  Offset along(Offset sheet, double width) {
    final x = toOwn(sheet).dx.clamp(-half, half);
    return toSheet(Offset(x, isRuler ? -width / 2 : width / 2));
  }

  /// Turned to this angle, held still by the middle of its body, or clicked level and upright when close to it.
  void turnTo(double angle) {
    final held = toSheet(middle);
    const step = math.pi / 12;
    final clean = (angle / step).round() * step;
    turn = (angle - clean).abs() < 0.02 ? clean : angle;
    at += held - toSheet(middle);
  }

  int get degrees => (-turn * 180 / math.pi).round() % 360;

  void paint(Canvas canvas, double scale) {
    canvas
      ..save()
      ..translate(at.dx, at.dy)
      ..rotate(turn);
    final body = Path();
    if (isRuler) {
      body.addRRect(RRect.fromRectAndRadius(Rect.fromLTRB(-half, 0, half, deep), const Radius.circular(4)));
    } else {
      body
        ..addArc(Rect.fromCircle(center: Offset.zero, radius: half), math.pi, math.pi)
        ..close();
    }
    final line = Paint()
      ..color = const Color(0xFF0F4C81)
      ..strokeWidth = math.max(0.6, 1 / scale);
    canvas
      ..drawPath(body, Paint()..color = isRuler ? const Color(0xB3FFF8DC) : const Color(0x59FFF8DC)) // what is under them shows
      ..drawPath(
          body,
          Paint()
            ..color = const Color(0xFF8A7A3A)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.2);
    isRuler ? _paintRuler(canvas, line) : _paintProtractor(canvas, line);
    _button(canvas, knob, (sign) {
      canvas.drawArc(Rect.fromCircle(center: Offset.zero, radius: 6), -2.4, 4.2, false, sign);
      canvas.drawPath(Path()..moveTo(-0.5, -4.9)..lineTo(-4.4, -4.1)..lineTo(-3.9, -8), sign);
    });
    _button(canvas, cross, (sign) {
      canvas
        ..drawLine(const Offset(-4.5, -4.5), const Offset(4.5, 4.5), sign)
        ..drawLine(const Offset(4.5, -4.5), const Offset(-4.5, 4.5), sign);
    });
    _words(canvas, '$degrees°', isRuler ? const Offset(0, deep * 0.72) : const Offset(0, -radius * 0.3), 13, bold: true);
    canvas.restore();
  }

  void _paintRuler(Canvas canvas, Paint line) {
    for (var mm = 0; mm <= 150; mm++) {
      final x = -length / 2 + mm * cm / 10, tall = mm % 10 == 0 ? 0.55 : mm % 5 == 0 ? 0.4 : 0.25;
      canvas.drawLine(Offset(x, 0), Offset(x, tall * cm), line);
      if (mm % 10 == 0) _words(canvas, '${mm ~/ 10}', Offset(x, 0.8 * cm), 10);
    }
  }

  void _paintProtractor(Canvas canvas, Paint line) {
    for (var d = 0; d <= 180; d++) {
      final out = Offset.fromDirection(-d * math.pi / 180), tall = d % 10 == 0 ? 0.6 : d % 5 == 0 ? 0.42 : 0.28;
      canvas.drawLine(out * half, out * (half - tall * cm), line);
      if (d % 10 == 0 && d > 0 && d < 180) _words(canvas, '$d', out * (half - 0.95 * cm), 10);
    }
    canvas
      ..drawLine(Offset(-half, 0), Offset(half, 0), line)
      ..drawLine(Offset.zero, const Offset(0, -0.5 * cm), line)
      ..drawCircle(Offset.zero, 2, line);
  }

  void _button(Canvas canvas, Offset at, void Function(Paint sign) draw) {
    canvas
      ..drawCircle(at, button, Paint()..color = const Color(0xFF0F4C81))
      ..save()
      ..translate(at.dx, at.dy);
    draw(strokePaint(0xFFFFFFFF, 2));
    canvas.restore();
  }

  void _words(Canvas canvas, String text, Offset middle, double size, {bool bold = false}) {
    final words = TextPainter(
        text: TextSpan(
            text: text,
            style: TextStyle(
                color: const Color(0xFF0F4C81), fontSize: size, fontWeight: bold ? FontWeight.bold : FontWeight.normal)),
        textDirection: TextDirection.ltr)
      ..layout();
    words.paint(canvas, middle - words.size.center(Offset.zero));
    words.dispose();
  }
}
