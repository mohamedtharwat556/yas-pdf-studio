import 'package:flet/flet.dart';
import 'package:flutter/services.dart';

/// What the app asks of the board or phone itself. The work is done in DevicePlugin.java.
class DeviceService extends FletService {
  static const _channel = MethodChannel('yas_board/device');

  DeviceService({required super.control});

  @override
  void init() {
    super.init();
    control.addInvokeMethodListener(_invoke);
    _channel.setMethodCallHandler((call) async => control.triggerEvent('ended', call.arguments));
  }

  Future<dynamic> _invoke(String name, dynamic args) async {
    if (Platform.isAndroid) return _channel.invokeMethod(name, args);
    return switch (name) {
      'beep' => SystemSound.play(SystemSoundType.alert),
      'identity' => _machine(),
      'first_day' => -1,
      'pick' => null,
      'quit' => exit(0),
      _ => '',
    };
  }

  /// The number Windows gave itself when it was installed.
  Future<String> _machine() async {
    if (!Platform.isWindows) return 'other';
    final asked = await Process.run('reg', ['query', r'HKLM\SOFTWARE\Microsoft\Cryptography', '/v', 'MachineGuid']);
    final found = RegExp(r'MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)').firstMatch('${asked.stdout}');
    return 'win:${found?.group(1)?.toLowerCase() ?? 'unknown'}';
  }

  @override
  void dispose() {
    _channel.setMethodCallHandler(null);
    control.removeInvokeMethodListener(_invoke);
    super.dispose();
  }
}
