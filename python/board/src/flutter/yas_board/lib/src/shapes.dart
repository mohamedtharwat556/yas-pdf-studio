import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui';

const _corners = {'triangle': 3, 'pentagon': 5, 'hexagon': 6};

/// A shape dragged out from [a] to [b], as the points of one stroke, and whether they are joined by straight lines.
(Float32List, bool) shapePoints(String shape, Offset a, Offset b) {
  Float32List pack(Iterable<Offset> points) => Float32List.fromList([for (final p in points) ...[p.dx, p.dy]]);

  if (shape == 'line' || shape == 'arrow') {
    b = _levelled(a, b);
    if (shape == 'line') return (pack([a, b]), true);
    final way = b - a, head = math.min(28.0, way.distance * 0.4);
    Offset barb(double turn) => b - Offset.fromDirection(way.direction + turn, head);
    return (pack([a, b, barb(0.45), b, barb(-0.45)]), true);
  }
  // Nearly as high as wide was meant to be just as high as wide.
  var d = b - a;
  final w = d.dx.abs(), h = d.dy.abs();
  if ((w - h).abs() < math.max(w, h) * 0.08) {
    final side = (w + h) / 2;
    d = Offset(side * d.dx.sign, side * d.dy.sign);
  }
  final box = Rect.fromPoints(a, a + d), middle = box.center;
  if (shape == 'rectangle') {
    return (pack([box.topLeft, box.topRight, box.bottomRight, box.bottomLeft, box.topLeft]), true);
  }
  if (shape == 'ellipse') {
    return (
      pack([
        for (var i = 0; i <= 72; i++)
          middle + Offset(math.cos(i * math.pi / 36) * box.width / 2, math.sin(i * math.pi / 36) * box.height / 2)
      ]),
      false
    );
  }
  // A regular polygon standing on its base, stretched to fill the box.
  final n = _corners[shape]!, start = -math.pi / 2 + (n.isEven ? math.pi / n : 0);
  final corners = [for (var i = 0; i <= n; i++) Offset.fromDirection(start + i * 2 * math.pi / n)];
  final xs = corners.map((c) => c.dx), ys = corners.map((c) => c.dy);
  final left = xs.reduce(math.min), right = xs.reduce(math.max), top = ys.reduce(math.min), bottom = ys.reduce(math.max);
  return (
    pack([
      for (final c in corners)
        Offset(box.left + (c.dx - left) / (right - left) * box.width, box.top + (c.dy - top) / (bottom - top) * box.height)
    ]),
    true
  );
}

/// A line within four degrees of level, upright or half way between was meant to be exactly that.
Offset _levelled(Offset a, Offset b) {
  final way = b - a, eighth = (way.direction / (math.pi / 4)).round() * math.pi / 4;
  if ((way.direction - eighth).abs() > 4 * math.pi / 180) return b;
  final along = Offset.fromDirection(eighth);
  return a + along * (way.dx * along.dx + way.dy * along.dy);
}
