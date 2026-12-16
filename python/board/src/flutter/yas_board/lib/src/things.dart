import 'dart:ui' as ui;

import 'package:flutter/painting.dart';
import 'package:flutter/services.dart';

import 'ink.dart';

/// Something put on the sheet rather than written on it: typed words, or a picture. See lesson/things.py.
class Thing {
  final String id, text, picture;
  final Rect box;
  final int argb;
  final double size;

  const Thing(this.id, this.box, {this.text = '', this.argb = 0xFF111111, this.size = 24, this.picture = ''});

  factory Thing.parse(List t) {
    double n(int i) => (t[i] as num).toDouble();
    return Thing(t[0] as String, Rect.fromLTWH(n(1), n(2), n(3), n(4)),
        text: t[5] as String, argb: (t[6] as num).toInt(), size: n(7), picture: t[8] as String);
  }

  Thing moved(Way way) =>
      Thing(id, way.rect(box), text: text, argb: argb, size: size * way.scale, picture: picture);

  void paint(Canvas canvas, ui.Image? Function(String) pictureOf) {
    if (text.isNotEmpty) {
      final words = layText(text, size, box.width, argb: argb);
      words.paint(canvas, box.topLeft);
      words.dispose();
      return;
    }
    final image = pictureOf(picture);
    if (image == null) {
      canvas.drawRect(box, Paint()..color = const Color(0xFFDDE4EC));
    } else {
      final whole = Rect.fromLTWH(0, 0, image.width.toDouble(), image.height.toDouble());
      canvas.drawImageRect(image, whole, box, Paint()..filterQuality = FilterQuality.medium);
    }
  }
}

final _rightToLeft = RegExp(r'[֐-ࣿיִ-ﻼ]'), _leftToRight = RegExp(r'[A-Za-zÀ-ɏͰ-ԯ]');

/// Words laid out no wider than [width]. They run the way their first letter does.
TextPainter layText(String text, double size, double width, {int argb = 0xFF111111, bool measure = false}) {
  final right = text.indexOf(_rightToLeft), left = text.indexOf(_leftToRight);
  return TextPainter(
    text: TextSpan(text: text, style: TextStyle(fontFamily: 'Cairo', fontSize: size, height: 1.5, color: Color(argb))),
    textDirection: right >= 0 && (left < 0 || right < left) ? TextDirection.rtl : TextDirection.ltr,
  )..layout(minWidth: measure ? 0 : width, maxWidth: width);
}

/// The size words take, with a little room to spare so that they break the same way at every size.
List<double> measureText(String text, double size, double width) {
  final words = layText(text, size, width, measure: true);
  final found = [words.width * 1.02 + 1, words.height];
  words.dispose();
  return found;
}

/// The words of a thing on their own as a PNG, for the exported file.
Future<Uint8List> textPicture(Thing thing, double scale) async {
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder)
    ..scale(scale)
    ..translate(-thing.box.left, -thing.box.top);
  thing.paint(canvas, (_) => null);
  final drawing = recorder.endRecording();
  final image = await drawing.toImage((thing.box.width * scale).ceil(), (thing.box.height * scale).ceil());
  final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
  drawing.dispose();
  image.dispose();
  return bytes!.buffer.asUint8List();
}
