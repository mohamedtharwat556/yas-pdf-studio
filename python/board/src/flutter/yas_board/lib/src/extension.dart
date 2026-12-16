import 'package:flet/flet.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'device.dart';
import 'surface.dart';
import 'things.dart';

class Extension extends FletExtension {
  @override
  Widget? createWidget(Key? key, Control control) =>
      control.type == 'YasBoard' ? BoardControl(key: key, control: control) : null;

  @override
  FletService? createService(Control control) => control.type == 'YasDevice' ? DeviceService(control: control) : null;
}

/// Carries properties and events between the Python control and the surface.
class BoardControl extends StatefulWidget {
  final Control control;

  const BoardControl({super.key, required this.control});

  @override
  State<BoardControl> createState() => _BoardControlState();
}

class _BoardControlState extends State<BoardControl> {
  final _surface = GlobalKey<BoardSurfaceState>();

  @override
  void initState() {
    super.initState();
    widget.control.addInvokeMethodListener(_invoke);
    // The whole glass is the board: the clock and the system buttons come back with a swipe from the edge.
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  }

  @override
  void dispose() {
    widget.control.removeInvokeMethodListener(_invoke);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    super.dispose();
  }

  Future<dynamic> _invoke(String name, dynamic args) async {
    switch (name) {
      case 'snap':
        _surface.currentState?.snap(args['pointer'] as int, args['points'] as Uint8List, args['sharp'] as bool);
      case 'fit':
        _surface.currentState?.fit();
      case 'select':
        // What is to be picked out may have been sent only a moment ago.
        await WidgetsBinding.instance.endOfFrame;
        _surface.currentState?.choose(List<int>.from(args['strokes'] as List), List<String>.from(args['things'] as List));
      case 'seen':
        final r = _surface.currentState?.seen ?? Rect.zero;
        return [r.left, r.top, r.width, r.height];
      case 'measure_text':
        return measureText(args['text'] as String, (args['size'] as num).toDouble(), (args['width'] as num).toDouble());
      case 'text_picture':
        return textPicture(Thing.parse(args['thing'] as List), (args['scale'] as num).toDouble());
      default:
        throw Exception('Unknown YasBoard method: $name');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.control;
    final none = Uint8List(0);
    return LayoutControl(
      control: c,
      child: BoardSurface(
        key: _surface,
        sheet: SheetData(
          id: c.getString('sheet', '')!,
          size: Size(c.getDouble('sheet_width', 960)!, c.getDouble('sheet_height', 540)!),
          picture: c.get<Uint8List>('picture') ?? none,
          ink: c.get<Uint8List>('ink') ?? none,
          inkVersion: c.getInt('ink_version', 0)!,
          inkSeq: c.getInt('ink_seq', 0)!,
          askable: c.getBool('askable', false)!,
          marks: [for (final m in c.get<List>('marks') ?? const []) Mark.parse(m as List)],
          things: [for (final t in c.get<List>('things') ?? const []) Thing.parse(t as List)],
          pictures: {
            for (final MapEntry(:key, :value) in (c.get<Map>('pictures') ?? const {}).entries)
              key as String: value as Uint8List
          },
          found: [
            for (final r in c.get<List>('found') ?? const [])
              if (r case [final num x, final num y, final num w, final num h])
                Rect.fromLTWH(x.toDouble(), y.toDouble(), w.toDouble(), h.toDouble())
          ],
        ),
        tool: BoardTool(
          kind: ToolKind.values.byName(c.getString('tool', 'pen')!),
          argb: c.getInt('argb', 0xFF111111)!,
          backArgb: c.getInt('back_argb', 0xFF43A047)!,
          width: c.getDouble('stroke_width', 3)!,
          eraser: c.getDouble('eraser', 16)!,
          backSize: c.getDouble('back_size', 0)!,
          handSize: c.getDouble('hand_size', 0)!,
          handTouches: c.getInt('hand_touches', 0)!,
          learning: c.getBool('learning', false)!,
          shape: c.getString('shape', 'line')!,
        ),
        aids: List<String>.from(c.get<List>('aids') ?? const []),
        veil: c.getString('veil', '')!,
        onEvent: c.triggerEvent,
      ),
    );
  }
}
