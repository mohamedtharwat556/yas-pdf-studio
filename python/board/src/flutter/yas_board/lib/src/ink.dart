import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui';

/// One stroke, in sheet points. The binary form is described in lesson/ink.py.
class InkStroke {
  final int id;
  final int argb;
  final double width;
  final bool sharp;
  final Float32List points;

  InkStroke(this.id, this.argb, this.width, this.points, {this.sharp = false});

  int get length => points.length ~/ 2;
  Offset at(int i) => Offset(points[i * 2], points[i * 2 + 1]);

  late final Path path = strokePath(points, sharp: sharp);
  late final Rect bounds = path.getBounds().inflate(width / 2);

  Paint get paint => strokePaint(argb, width);

  InkStroke moved(Way way) {
    final to = Float32List(points.length);
    for (var i = 0; i < length; i++) {
      final p = way.point(at(i));
      to[i * 2] = p.dx;
      to[i * 2 + 1] = p.dy;
    }
    return InkStroke(id, argb, width * way.scale, to, sharp: sharp);
  }

  /// Whether a tap this far off still meant this stroke.
  bool near(Offset p, double reach) {
    reach += width / 2;
    if (!bounds.inflate(reach).contains(p)) return false;
    for (var i = 0; i < length; i++) {
      final a = at(i), d = at(math.min(i + 1, length - 1)) - a, size = d.distanceSquared;
      final t = size == 0 ? 0.0 : (((p - a).dx * d.dx + (p - a).dy * d.dy) / size).clamp(0.0, 1.0);
      if ((p - a - d * t).distance <= reach) return true;
    }
    return false;
  }
}

/// How a selection is dragged: made [scale] times larger, then shifted.
class Way {
  final Offset by;
  final double scale;

  const Way(this.by, [this.scale = 1]);

  static const none = Way(Offset.zero);

  bool get still => by == Offset.zero && scale == 1;
  Offset point(Offset p) => p * scale + by;
  Rect rect(Rect r) => Rect.fromPoints(point(r.topLeft), point(r.bottomRight));
}

Paint strokePaint(int argb, double width) => Paint()
  ..color = Color(argb)
  ..strokeWidth = width
  ..style = PaintingStyle.stroke
  ..strokeCap = StrokeCap.round
  ..strokeJoin = StrokeJoin.round;

/// A curve through the middle of each pair of points, or straight lines when [sharp]. The exported PDF draws the
/// same one: see _path in lesson/pdf.py.
Path strokePath(Float32List p, {bool sharp = false}) {
  final path = Path()..moveTo(p[0], p[1]);
  if (p.length == 2) return path..lineTo(p[0] + 0.05, p[1]);
  for (var i = 2; i < p.length - 2; i += 2) {
    if (sharp) {
      path.lineTo(p[i], p[i + 1]);
    } else {
      path.quadraticBezierTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
    }
  }
  return path..lineTo(p[p.length - 2], p[p.length - 1]);
}

List<InkStroke> unpackInk(Uint8List bytes) {
  final data = ByteData.sublistView(bytes);
  final strokes = <InkStroke>[];
  for (var at = 0; at < bytes.length;) {
    final count = data.getUint32(at + 16, Endian.little);
    final points = Float32List(count * 2);
    for (var i = 0; i < points.length; i++) {
      points[i] = data.getFloat32(at + 20 + i * 4, Endian.little);
    }
    strokes.add(InkStroke(
      data.getUint32(at, Endian.little),
      data.getUint32(at + 4, Endian.little),
      data.getFloat32(at + 8, Endian.little),
      points,
      sharp: data.getUint32(at + 12, Endian.little) & 1 == 1,
    ));
    at += 20 + count * 8;
  }
  return strokes;
}

Uint8List packInk(Iterable<InkStroke> strokes) {
  final out = BytesBuilder(copy: false);
  for (final s in strokes) {
    final data = ByteData(20 + s.points.length * 4)
      ..setUint32(0, s.id, Endian.little)
      ..setUint32(4, s.argb, Endian.little)
      ..setFloat32(8, s.width, Endian.little)
      ..setUint32(12, s.sharp ? 1 : 0, Endian.little)
      ..setUint32(16, s.length, Endian.little);
    for (var i = 0; i < s.points.length; i++) {
      data.setFloat32(20 + i * 4, s.points[i], Endian.little);
    }
    out.add(data.buffer.asUint8List());
  }
  return out.takeBytes();
}

/// What is left of a stroke after a circle is wiped out of it: null if it was not touched.
List<Float32List>? cutStroke(InkStroke s, Offset centre, double radius) {
  final reach = radius + s.width / 2;
  if (!s.bounds.inflate(radius).contains(centre)) return null;
  if (s.length == 1) return (s.at(0) - centre).distance <= reach ? [] : null;
  final pieces = <Float32List>[];
  var run = <double>[];
  var touched = false;
  void close() {
    if (run.length > 2) pieces.add(Float32List.fromList(run));
    run = [];
  }

  for (var i = 0; i + 1 < s.length; i++) {
    final a = s.at(i), b = s.at(i + 1), d = b - a, f = a - centre;
    if (run.isEmpty) run.addAll([a.dx, a.dy]);
    final qa = d.distanceSquared, qb = 2 * (f.dx * d.dx + f.dy * d.dy), qc = f.distanceSquared - reach * reach;
    final disc = qb * qb - 4 * qa * qc;
    var from = 1.0, to = 0.0; // the wiped part of this segment, as fractions of it
    if (qa == 0) {
      if (qc <= 0) {
        from = 0;
        to = 1;
      }
    } else if (disc > 0) {
      final root = math.sqrt(disc);
      from = math.max(0, (-qb - root) / (2 * qa));
      to = math.min(1, (-qb + root) / (2 * qa));
    }
    if (from >= to) {
      run.addAll([b.dx, b.dy]);
      continue;
    }
    touched = true;
    if (from > 0) run.addAll([a.dx + d.dx * from, a.dy + d.dy * from]);
    close();
    if (to < 1) run.addAll([a.dx + d.dx * to, a.dy + d.dy * to, b.dx, b.dy]);
  }
  close();
  return touched ? pieces : null;
}
