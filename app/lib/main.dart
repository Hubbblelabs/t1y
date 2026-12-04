import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';

import 'providers/app_state.dart';
import 'screens/auth/get_started_screen.dart';
import 'screens/home/home_shell.dart';
import 'screens/health/guardian_notice.dart';
import 'services/auth_service.dart';
import 'models/health_config.dart';
import 'observability/monitoring.dart';
import 'services/content_service.dart';
import 'services/health_config_service.dart';
import 'services/profile_service.dart';
import 'services/progress_service.dart';
import 'theme/app_theme.dart';
import 'l10n/strings.dart';
import 'widgets/app_loader.dart';
import 'widgets/locale_transition.dart';
import 'widgets/offline_banner.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Loads .env (bundled as an asset — see pubspec.yaml). Missing in a
  // checkout that hasn't copied .env.example to .env yet; ApiConfig falls
  // back to a default in that case rather than crashing.
  await dotenv.load(fileName: '.env').catchError((_) {});

  // Everything below runs inside Sentry's error handlers, so an uncaught
  // error anywhere in the app — Dart, Flutter or native — is reported with
  // its stack trace. Monitoring.run starts the app even if Sentry cannot.
  await Monitoring.run(_startApp);
}

/// The app proper — everything `main` used to do after loading `.env`.
Future<void> _startApp() async {
  Monitoring.logAppStarted();
  // The Android system navigation bar defaults to an opaque white strip
  // that isn't part of any screen's own background — left unstyled it
  // shows as a plain white bar at the bottom regardless of what the app
  // draws. Make both system bars transparent so the app's own background
  // (whatever screen is behind it) shows through instead.
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.dark,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
  );

  // Restore the saved language before the first frame. Without this the app
  // always started in English and silently discarded the participant's
  // choice on every cold start.
  await AppState.instance.load();

  // If a widget ever throws while it is being drawn, Flutter's default is a
  // blank or grey box in a release build — which reads as the app having
  // frozen. Show a plain message instead, so a fault on one screen is
  // recognisable as a fault rather than a dead phone.
  ErrorWidget.builder = (details) => const _DrawingFailed();

  runApp(const T1dpeApp());
}

/// The app's one navigator, reachable from places with no `BuildContext` of
/// their own — switching child, for instance, replaces every route.
final rootNavigatorKey = GlobalKey<NavigatorState>();

/// What replaces a widget that failed to draw.
class _DrawingFailed extends StatelessWidget {
  const _DrawingFailed();

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.ltr,
      child: ColoredBox(
        color: Color(0xFFF7F8FA),
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text(
              S.screenFailed,
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 15, color: Color(0xFF445566)),
            ),
          ),
        ),
      ),
    );
  }
}

class T1dpeApp extends StatefulWidget {
  const T1dpeApp({super.key});

  @override
  State<T1dpeApp> createState() => _T1dpeAppState();
}

class _T1dpeAppState extends State<T1dpeApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _backgroundSync();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _backgroundSync();
  }

  /// Pulls fresh content when the local copy is over a day old, and pushes
  /// any progress events queued while offline. Both no-op when there is
  /// nothing to do, so running this on every resume is cheap.
  Future<void> _backgroundSync() async {
    if (!await AuthService.instance.isSignedIn) return;
    // Every time the app opens it starts in the language saved on this
    // family's account; the switch in the header changes (and saves) it.
    await ProfileService.instance.adoptServerLocale().catchError((_) {});
    await ProgressService.instance.flush();
    await ContentService.instance.syncIfStale();
    // Re-read the health-data configuration and re-set the insulin and
    // exercise reminders from it, on every open.
    unawaited(announceGuardianEntries());
    await HealthConfigService.instance.syncReminders().catchError(
      (_) => HealthConfig.defaults,
    );
  }

  @override
  Widget build(BuildContext context) {
    // Listens to AppState so a language switch re-applies the Tamil text
    // scale below immediately, not just on the next cold start.
    return AnimatedBuilder(
      animation: AppState.instance,
      builder: (context, _) => MaterialApp(
        title: 'T1D Prajana Yandra',
        navigatorKey: rootNavigatorKey,
        navigatorObservers: [ScreenTracker()],
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        // The app has no considered dark-mode design — AppTheme.dark() is a
        // stub with a near-black scaffold background, which was flashing
        // briefly on screen transitions for anyone with system dark mode on
        // (the new route's dark Scaffold canvas painting before its own
        // light gradient content did). Lock to light until dark mode is
        // actually designed.
        themeMode: ThemeMode.light,
        builder: (context, child) {
          // Text size is identical in English and Tamil: no per-language
          // scaling, so Android matches iOS. Only the device's own
          // accessibility setting applies.
          return MediaQuery(
            data: MediaQuery.of(context),
            child: Stack(
              children: [
                LocaleTransition(child: child!),
                const OfflineBanner(),
              ],
            ),
          );
        },
        home: const _StartupGate(),
      ),
    );
  }
}

/// Routes to Home if a bearer token is already stored, otherwise the
/// Get Started splash.
class _StartupGate extends StatefulWidget {
  const _StartupGate();

  @override
  State<_StartupGate> createState() => _StartupGateState();
}

class _StartupGateState extends State<_StartupGate> {
  /// Asked once. It used to be asked again on every rebuild — and a language
  /// switch rebuilds everything — which flashed the loader and threw the
  /// Home shell away, so switching language on any other tab landed back on
  /// Home.
  late final Future<bool> _signedIn = AuthService.instance.isSignedIn;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<bool>(
      future: _signedIn,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Scaffold(body: Center(child: AppLoader()));
        }
        // This route's page is this gate, not the screen it swaps in — say which.
        final signedIn = snapshot.data == true;
        Monitoring.setScreen(signedIn ? 'HomeShell' : 'GetStartedScreen');
        return signedIn ? const HomeShell() : const GetStartedScreen();
      },
    );
  }
}
