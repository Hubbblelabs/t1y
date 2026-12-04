import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

/// Crash and error reporting (Sentry project `t1dpe-app`).
///
/// Everything is triaged and tagged with `priority` and `category`:
///
///  * **P0 – the app or service is broken for people** (reported as issues):
///    - `app_crash`: any uncaught Dart/Flutter error (including widgets that
///      fail to draw) and native crashes/ANRs
///    - `api_down`: the server answered 502/503/504 — it, or its database, is down
///    - `internal_error`: any other 5xx, or a reply the app cannot read
///  * **P1 – a person hit an error the server raised on purpose** (a 4xx such
///    as a wrong password or bad input): a structured Sentry *log*, not an
///    issue, so everyday mistakes cannot use up the error quota.
///  * **Info** – every API call is kept as a breadcrumb, so any P0 shows the
///    calls that led up to it.
///
/// Every message follows `[where] what happened: exact error`:
///
///     [QuizTakeScreen] POST /api/progress → 500: Cannot read properties…
///     [GetStartedScreen] POST /api/auth/sign-in/email → 401: Invalid email or password
///
/// where `where` is the screen the person was on (see [ScreenTracker]), and the
/// endpoint's service (`progress`, `auth`…) is searchable as the `service` tag.
///
/// API failures carry the server's `X-Request-Id`, so one error can be followed
/// from the phone to the API project in Sentry.
///
/// P0 issues from the same endpoint are throttled (one per five minutes per
/// endpoint) so an outage that makes every request fail cannot burn the monthly
/// error allowance — the first one is always sent.
///
/// What it deliberately does NOT send: screenshots, view hierarchies, IP
/// addresses, request or response bodies, or tap breadcrumbs. This is a
/// children's health app; an event says *what broke and where*, never what a
/// family typed. The only identity attached is the account id and sign-in
/// email, so support can search Sentry by the email a family gives them; both
/// match what the API records for the same person.
///
/// Reporting must never be able to break the app: [run] falls back to starting
/// the app without monitoring if Sentry itself fails to initialise.
class Monitoring {
  Monitoring._();

  /// DSN of the `t1dpe-app` project. A DSN only lets a client *send* events;
  /// it is not a secret. A `SENTRY_DSN` line in `.env` overrides it.
  static const _defaultDsn =
      'https://ad0c5fdf65e4f98d14e5fe5052ab7901@o4512544073449472.ingest.us.sentry.io/4512544098746368';

  static String get dsn {
    final fromEnv = dotenv.isInitialized ? dotenv.maybeGet('SENTRY_DSN') : null;
    return (fromEnv != null && fromEnv.trim().isNotEmpty)
        ? fromEnv.trim()
        : _defaultDsn;
  }

  /// There is one deployed environment: any installed (release/profile) build
  /// reports as `production`; only a debug run from an IDE is `development`.
  static String get environment => kDebugMode ? 'development' : 'production';

  /// Starts Sentry and then [appRunner]. If Sentry fails to start, the app
  /// still starts — exactly once.
  static Future<void> run(FutureOr<void> Function() appRunner) async {
    var appStarted = false;
    Future<void> startApp() async {
      appStarted = true;
      await appRunner();
    }

    try {
      await SentryFlutter.init(configure, appRunner: startApp);
    } catch (error) {
      debugPrint('Monitoring: Sentry failed to start ($error)');
      if (!appStarted) await appRunner();
    }
  }

  @visibleForTesting
  static void configure(SentryFlutterOptions options) {
    options.dsn = dsn;
    options.environment = environment;

    // Privacy — see the class comment.
    options.sendDefaultPii = false;
    options.attachScreenshot = false;
    options.attachViewHierarchy = false;
    options.enableUserInteractionBreadcrumbs = false;
    options.beforeSend = scrubEvent;

    // Performance traces: everything while developing, a tenth in release.
    options.tracesSampleRate = kReleaseMode ? 0.1 : 1.0;
  }

  /// Last line of defence before an event leaves the phone.
  @visibleForTesting
  static SentryEvent? scrubEvent(SentryEvent event, Hint hint) {
    // Anything that reaches here without our own triage tags is an uncaught
    // error or crash — by definition P0.
    final tags = Map<String, String>.of(event.tags ?? const {});
    tags.putIfAbsent('priority', () => 'P0');
    tags.putIfAbsent('category', () => 'app_crash');
    tags.putIfAbsent('screen', () => screen);
    event.tags = tags;

    // Title the issue "[Screen] real error message" so the issue list says
    // where it happened. Grouping is by stack trace, so this does not split
    // issues.
    final first = event.exceptions?.isNotEmpty == true
        ? event.exceptions!.first
        : null;
    final value = first?.value;
    if (first != null && value != null && !value.startsWith('[')) {
      first.value = '[$screen] $value';
    }

    final user = event.user;
    if (user != null) {
      // Keep only the account id and email: no name or IP, whatever set them.
      event.user = SentryUser(id: user.id, email: user.email);
    }
    return event;
  }

  static String _screen = 'App start';

  /// The screen the person is on right now.
  static String get screen => _screen;

  /// Records the screen the person moved to: kept as a tag on every later
  /// event, and as a breadcrumb so a crash shows the path that led to it.
  static void setScreen(String name) {
    if (name == _screen) return;
    _screen = name;
    try {
      Sentry.configureScope((scope) => scope.setTag('screen', name));
      Sentry.addBreadcrumb(
        Breadcrumb(category: 'navigation', message: 'Opened $name'),
      );
      Sentry.logger.info(
        '[$name] opened',
        attributes: {
          'screen': SentryAttribute.string(name),
          ..._userAttributes(),
        },
      );
    } catch (_) {
      // Reporting is best-effort.
    }
  }

  /// `/api/quizzes/abc…` → `quizzes`; `/api/admin/participants/…` →
  /// `admin/participants`. Same rule as the API, so both projects agree.
  @visibleForTesting
  static String serviceFromPath(String path) {
    final parts = normalizePath(
      path,
    ).split('/').where((p) => p.isNotEmpty && p != ':id').toList();
    if (parts.isNotEmpty && parts.first == 'api') parts.removeAt(0);
    if (parts.isEmpty) return 'app';
    if (parts.first == 'admin' && parts.length > 1) return 'admin/${parts[1]}';
    return parts.first;
  }

  /// The one-line message for an API call: `[Screen] METHOD /route → status:
  /// exact server message`.
  @visibleForTesting
  static String describeApiCall({
    required String screen,
    required String method,
    required String path,
    required int statusCode,
    String? serverMessage,
  }) {
    final line = serverMessage
        ?.split('\n')
        .map((l) => l.trim())
        .firstWhere((l) => l.isNotEmpty, orElse: () => '');
    final call = '$method ${normalizePath(path)} → $statusCode';
    return (line == null || line.isEmpty)
        ? '[$screen] $call'
        : '[$screen] $call: $line';
  }

  static String? _userId;
  static String? _userEmail;

  /// Who the signed-in person is, as searchable log attributes.
  static Map<String, SentryAttribute> _userAttributes() => {
    if (_userId != null) 'userId': SentryAttribute.string(_userId!),
    if (_userEmail != null) 'userEmail': SentryAttribute.string(_userEmail!),
  };

  /// One info log when the app opens: proof that a phone is reporting, with
  /// its OS (the phone model and app version are added by the SDK).
  static void logAppStarted() {
    try {
      Sentry.logger.info(
        '[App] started',
        attributes: {
          'screen': SentryAttribute.string(screen),
          'os': SentryAttribute.string(Platform.operatingSystem),
          'osVersion': SentryAttribute.string(Platform.operatingSystemVersion),
          ..._userAttributes(),
        },
      );
    } catch (_) {
      // Reporting is best-effort.
    }
  }

  /// Attaches the signed-in account to later events (and logs), or detaches it
  /// (null) on sign-out. The id and email are what support searches by.
  static void setUser(String? id, {String? email}) {
    _userId = id;
    _userEmail = id == null ? null : email;
    try {
      Sentry.configureScope(
        (scope) => scope.setUser(
          id == null ? null : SentryUser(id: id, email: _userEmail),
        ),
      );
    } catch (_) {
      // Reporting is best-effort.
    }
  }

  /// How a failed API call is triaged, or null when it is not a server-side
  /// matter at all (status 0 is a phone with no signal — an everyday event).
  @visibleForTesting
  static ({String priority, String category})? classifyApiFailure(
    int statusCode,
    String code,
  ) {
    if (statusCode == 502 || statusCode == 503 || statusCode == 504) {
      return (priority: 'P0', category: 'api_down');
    }
    if (statusCode >= 500 || code == 'PARSE_ERROR') {
      return (priority: 'P0', category: 'internal_error');
    }
    if (statusCode >= 400 && statusCode < 500) {
      return (priority: 'P1', category: 'user_error');
    }
    return null;
  }

  /// Replaces ids in a request path with `:id` so `/api/quizzes/abc123…` and
  /// `/api/quizzes/def456…` group into one issue instead of thousands.
  @visibleForTesting
  static String normalizePath(String path) => path
      .split('/')
      .map(
        (segment) =>
            RegExp(
              r'^(\d+|[0-9a-fA-F-]{20,}|c[a-z0-9]{20,})$',
            ).hasMatch(segment)
            ? ':id'
            : segment,
      )
      .join('/');

  static const _p0Window = Duration(minutes: 5);
  static final Map<String, DateTime> _lastP0 = {};

  /// Clock and state hooks so the throttle can be tested.
  @visibleForTesting
  static DateTime Function() now = DateTime.now;
  @visibleForTesting
  static void resetThrottle() => _lastP0.clear();

  /// True the first time an endpoint fails, then not again for [_p0Window].
  @visibleForTesting
  static bool allowP0(String key) {
    final time = now();
    final previous = _lastP0[key];
    if (previous != null && time.difference(previous) < _p0Window) return false;
    _lastP0[key] = time;
    return true;
  }

  /// Records one finished API call: always as a breadcrumb (so a later crash
  /// shows what the app had just been doing), and, when it failed, triaged as
  /// P0 (issue) or P1 (log). Only the method, path (no query string) and status
  /// are used — never a body.
  static void recordApiCall({
    required String method,
    required String path,
    required int statusCode,
    String code = 'OK',
    Object? error,
    String? serverMessage,
    String? requestId,
  }) {
    try {
      final route = normalizePath(path);
      final service = serviceFromPath(path);
      final message = describeApiCall(
        screen: screen,
        method: method,
        path: path,
        statusCode: statusCode,
        serverMessage: serverMessage,
      );

      Sentry.addBreadcrumb(
        Breadcrumb(
          category: 'api',
          message: '$method $route → $statusCode',
          level: statusCode >= 500
              ? SentryLevel.error
              : statusCode >= 400
              ? SentryLevel.warning
              : SentryLevel.info,
          data: {
            'method': method,
            'route': route,
            'status': statusCode,
            'request_id': ?requestId,
          },
        ),
      );

      if (error == null) {
        if (statusCode < 400) {
          Sentry.logger.info(
            '[$screen] $method $route → $statusCode',
            attributes: {
              'screen': SentryAttribute.string(screen),
              'service': SentryAttribute.string(service),
              'method': SentryAttribute.string(method),
              'route': SentryAttribute.string(route),
              'status': SentryAttribute.int(statusCode),
              if (requestId != null)
                'request_id': SentryAttribute.string(requestId),
              ..._userAttributes(),
            },
          );
        }
        return;
      }
      final triage = classifyApiFailure(statusCode, code);
      if (triage == null) return;

      final attributes = <String, SentryAttribute>{
        'priority': SentryAttribute.string(triage.priority),
        'category': SentryAttribute.string(triage.category),
        'status': SentryAttribute.int(statusCode),
        'code': SentryAttribute.string(code),
        'method': SentryAttribute.string(method),
        'route': SentryAttribute.string(route),
        'service': SentryAttribute.string(service),
        'screen': SentryAttribute.string(screen),
        if (_userId != null) 'userId': SentryAttribute.string(_userId!),
        if (_userEmail != null)
          'userEmail': SentryAttribute.string(_userEmail!),
        if (requestId != null) 'request_id': SentryAttribute.string(requestId),
      };

      if (triage.priority == 'P1') {
        // Intentional error shown to a person: searchable, but not an issue.
        Sentry.logger.warn(message, attributes: attributes);
        return;
      }

      // P0: every occurrence is logged; the issue itself is throttled.
      Sentry.logger.error(message, attributes: attributes);
      if (!allowP0('${triage.category}:$method $route')) return;

      Sentry.captureException(
        ApiError(message),
        stackTrace: StackTrace.current,
        withScope: (scope) {
          scope.setTag('priority', triage.priority);
          scope.setTag('category', triage.category);
          scope.setTag('api.status', '$statusCode');
          scope.setTag('api.code', code);
          scope.setTag('api.method', method);
          scope.setTag('api.route', route);
          scope.setTag('service', service);
          scope.setTag('screen', screen);
          if (requestId != null) scope.setTag('api.request_id', requestId);
          // One issue per failing endpoint and category, not per stack.
          scope.fingerprint = [triage.category, method, route];
        },
      );
    } catch (_) {
      // Reporting is best-effort.
    }
  }
}

/// What the issue is titled in Sentry: the whole `[Screen] METHOD /route →
/// status: message` line, rather than the app's localised `ApiException` text.
class ApiError implements Exception {
  ApiError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Tells [Monitoring] which screen is showing, so every error, log and
/// breadcrumb can say where it happened.
///
/// The app's routes carry no names, so the screen is the widget the route
/// builds (`QuizTakeScreen`, `GetStartedScreen`…). Add it to the app's
/// `navigatorObservers`. Dialogs and bottom sheets are ignored — the screen
/// beneath them is still the screen.
class ScreenTracker extends NavigatorObserver {
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      _track(route);

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) =>
      _track(newRoute);

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      _track(previousRoute);

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      _track(previousRoute);

  void _track(Route<dynamic>? route) {
    if (route is! PageRoute) return;
    // The page widget exists only once the route has been built.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final name = screenNameOf(route);
      if (name != null) Monitoring.setScreen(name);
    });
  }

  static const _frameworkWrappers = {
    'Builder',
    'StatefulBuilder',
    'Semantics',
    'FocusScope',
    'Actions',
  };

  @visibleForTesting
  static String? screenNameOf(PageRoute<dynamic> route) {
    final named = route.settings.name;
    if (named != null && named != '/') return named;

    final context = route.subtreeContext;
    if (context == null || !context.mounted) return null;

    // Walk past the framework's own wrappers to the page the app wrote.
    Element? current;
    context.visitChildElements((element) => current = element);
    for (var depth = 0; depth < 8 && current != null; depth++) {
      final name = current!.widget.runtimeType.toString();
      if (!_frameworkWrappers.contains(name)) return name;
      Element? next;
      current!.visitChildElements((element) => next = element);
      current = next;
    }
    return null;
  }
}
