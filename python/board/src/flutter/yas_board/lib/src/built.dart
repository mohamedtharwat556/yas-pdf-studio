import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui';

import 'ink.dart';

/// The shapes that are built on lines already drawn: the pen goes down on one, and draws the new line out of it.
const builds = {'parallel', 'perpendicular', 'bisector', 'midpoint'};

typedef Side = (Offset, Offset);

/// The straight lines in a stroke: the sides of a clean shape, or the whole of a line drawn by hand that is nearly straight.
/// Short ones are the heads of arrows and the marks inside angles, which nothing is built on.
Iterable<Side> sidesOf(InkStroke s, {double least = 30}) sync* {
  if (s.length < 2) return;
  if (s.sharp) {
    for (var i = 0; i + 1 < s.length; i++) {
      if ((s.at(i + 1) - s.at(i)).distance >= least) yield (s.at(i), s.at(i + 1));
    }
    return;
  }
  final a = s.at(0), b = s.at(s.length - 1), size = (b - a).distance;
  if (size < least) return;
  for (var i = 1; i < s.length - 1; i++) {
    if (_gap(s.at(i), (a, b)) > math.max(2.5, size * 0.045)) return;
  }
  yield (a, b);
}

double _dot(Offset a, Offset b) => a.dx * b.dx + a.dy * b.dy;
double _cross(Offset a, Offset b) => a.dx * b.dy - a.dy * b.dx;
Offset _unit(Offset way) => way / way.distance;

/// Where [p] falls on the line through [side], not only between its ends.
Offset _foot(Offset p, Side side) {
  final along = _unit(side.$2 - side.$1);
  return side.$1 + along * _dot(p - side.$1, along);
}

double _gap(Offset p, Side side) {
  final (a, b) = side;
  final size = (b - a).distance, t = _dot(p - a, b - a) / size;
  return (p - (a + (b - a) / size * t.clamp(0, size))).distance;
}

/// A line being built, from where the pen came down to wherever it is now.
abstract class Build {
  /// The lines it stands on, shown while it is being drawn.
  List<Side> get on;

  /// The points of the new stroke with the pen at [pen], or null when it is too near to say.
  Float32List? to(Offset pen);

  /// Joined by straight lines or not.
  bool get sharp => true;

  /// What [shape] starts from when the pen comes down at [p]: null if there is no line within [reach].
  static Build? begin(String shape, Iterable<InkStroke> strokes, Offset p, double reach) {
    final near = [
      for (final s in strokes)
        if (s.bounds.inflate(reach).contains(p))
          for (final side in sidesOf(s))
            if (_gap(p, side) <= reach) side
    ]..sort((a, b) => _gap(p, a).compareTo(_gap(p, b)));
    if (near.isEmpty) return null;
    if (shape == 'bisector') {
      final corners = _Bisector.cornersOf(near, p, reach);
      return corners.isEmpty ? null : _Bisector(corners);
    }
    return switch (shape) {
      'parallel' => _Parallel(near.first, p),
      'perpendicular' => _Perpendicular(near.first, p, reach),
      _ => _Midpoint(near.first),
    };
  }
}

Float32List _pack(Iterable<Offset> points) => Float32List.fromList([for (final p in points) ...[p.dx, p.dy]]);

/// A copy of the line, carried by the pen.
class _Parallel extends Build {
  final Side side;
  final Offset from;

  _Parallel(this.side, Offset p) : from = _foot(p, side);

  @override
  List<Side> get on => [side];

  @override
  Float32List? to(Offset pen) {
    var by = pen - from;
    final way = side.$2 - side.$1, along = _unit(way) * _dot(by, _unit(way));
    if ((by - along).distance < 4) return null;
    // Nearly straight across was meant to be straight across.
    if (along.distance < way.distance * 0.08) by -= along;
    return _pack([side.$1 + by, side.$2 + by]);
  }
}

/// Up from the line to the pen, with the mark of the right angle at its foot.
class _Perpendicular extends Build {
  final Side side;
  final Offset from;

  _Perpendicular(this.side, Offset p, double reach) : from = _notable(_foot(p, side), side, reach);

  /// The middle of a line and its ends are where the pen most often meant to be.
  static Offset _notable(Offset p, Side side, double reach) {
    for (final spot in [side.$1, side.$2, (side.$1 + side.$2) / 2]) {
      if ((spot - p).distance <= reach) return spot;
    }
    return p;
  }

  @override
  List<Side> get on => [side];

  @override
  Float32List? to(Offset pen) {
    final way = _unit(side.$2 - side.$1);
    var foot = _foot(pen, side);
    final high = (pen - foot).distance;
    if (high < 8) return null;
    final up = (pen - foot) / high;
    // Drawn nearly straight up it stands where it began. Otherwise it comes down from the pen.
    if ((foot - from).distance < high * 0.15) foot = from;
    final top = foot + up * high, mark = math.min(14.0, high * 0.3);
    // The mark goes towards the longer part of the line, so that it lies on it.
    final (a, b) = side;
    final beside = way * (_dot(b - foot, way) >= _dot(a - foot, -way) ? mark : -mark);
    return _pack([top, foot, foot + up * mark, foot + up * mark + beside, foot + beside]);
  }
}

/// Out of a corner, half way between its two sides.
class _Bisector extends Build {
  final List<(Offset, Offset, Side, Side)> corners; // where, which way, and the sides it is between

  _Bisector(this.corners) : on = [corners.first.$3, corners.first.$4];

  @override
  List<Side> on;

  static List<(Offset, Offset, Side, Side)> cornersOf(List<Side> near, Offset p, double reach) {
    final found = <(Offset, Offset, Side, Side)>[];
    for (final (i, one) in near.indexed) {
      for (final two in near.skip(i + 1)) {
        final u = _unit(one.$2 - one.$1), v = _unit(two.$2 - two.$1), turn = _cross(u, v);
        if (turn.abs() < 0.05) continue;
        final at = one.$1 + u * (_cross(two.$1 - one.$1, v) / turn);
        if ((at - p).distance > reach * 1.5) continue;
        // Two lines that cross have four corners between them, and the pen goes into one.
        for (final a in _arms(one, at, reach)) {
          for (final b in _arms(two, at, reach)) {
            found.add((at, _unit(a + b), (at, at + a * 60), (at, at + b * 60)));
          }
        }
      }
    }
    return found;
  }

  static Iterable<Offset> _arms(Side side, Offset at, double reach) sync* {
    for (final end in [side.$1, side.$2]) {
      if ((end - at).distance > math.min(reach, 20)) yield _unit(end - at);
    }
  }

  @override
  Float32List? to(Offset pen) {
    double towards((Offset, Offset, Side, Side) c) => _dot(pen - c.$1, c.$2);
    double off((Offset, Offset, Side, Side) c) => (pen - c.$1 - c.$2 * towards(c)).distance;
    final ahead = [for (final c in corners) if (towards(c) > 8) c];
    if (ahead.isEmpty) return null;
    final best = ahead.reduce((a, b) => off(a) / towards(a) <= off(b) / towards(b) ? a : b);
    on = [best.$3, best.$4];
    return _pack([best.$1, best.$1 + best.$2 * towards(best)]);
  }
}

/// A dot on the middle of the line. A touch is enough.
class _Midpoint extends Build {
  final Side side;

  _Midpoint(this.side);

  @override
  List<Side> get on => [side];

  @override
  bool get sharp => false;

  @override
  Float32List? to(Offset pen) {
    final middle = (side.$1 + side.$2) / 2;
    return _pack([for (var i = 0; i <= 16; i++) middle + Offset.fromDirection(i * math.pi / 8, 2.5)]);
  }
}
