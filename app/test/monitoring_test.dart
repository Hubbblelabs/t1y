import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

import 'package:t1dpe/observability/monitoring.dart';

/// Pins what crash reporting may send. A children's health app: loosening any
/// of this is a privacy decision, not a refactor.
void main() {
  group('triage of failed API calls', () {
    test('502/503/504 mean the API is down (P0)', () {
      for (final status in [502, 503, 504]) {
        final t = Monitoring.classifyApiFailure(status, 'UNKNOWN')!;
        expect((t.priority, t.category), ('P0', 'api_down'));
      }
    });

    test(
      'any other 5xx, or an unreadable reply, is an internal error (P0)',
      () {
        for (final (status, code) in [
          (500, 'INTERNAL_ERROR'),
          (501, 'X'),
          (200, 'PARSE_ERROR'),
        ]) {
          final t = Monitoring.classifyApiFailure(status, code)!;
          expect((t.priority, t.category), ('P0', 'internal_error'));
        }
      },
    );

    test('deliberate 4xx errors are P1 user errors', () {
      for (final status in [400, 401, 403, 404, 409, 429]) {
        final t = Monitoring.classifyApiFailure(status, 'X')!;
        expect((t.priority, t.category), ('P1', 'user_error'));
      }
    });

    test('a dead connection is not a server matter', () {
      expect(Monitoring.classifyApiFailure(0, 'NETWORK'), isNull);
      expect(Monitoring.classifyApiFailure(0, 'TIMEOUT'), isNull);
    });
  });

  group('P0 flood protection', () {
    test(
      'the first failure of an endpoint is sent, repeats are held, then it resumes',
      () {
        var clock = DateTime(2026, 12, 4, 10);
        Monitoring.now = () => clock;
        Monitoring.resetThrottle();
        addTearDown(() => Monitoring.now = DateTime.now);

        expect(Monitoring.allowP0('api_down:GET /api/a'), isTrue);
        expect(Monitoring.allowP0('api_down:GET /api/a'), isFalse);
        expect(
          Monitoring.allowP0('api_down:GET /api/b'),
          isTrue,
        ); // different endpoint

        clock = clock.add(const Duration(minutes: 6));
        expect(Monitoring.allowP0('api_down:GET /api/a'), isTrue);
      },
    );
  });

  group('path normalisation', () {
    test('ids collapse so one broken endpoint is one issue', () {
      expect(
        Monitoring.normalizePath('/api/quizzes/cmuj9cic6000m04l5bqb8l61r'),
        '/api/quizzes/:id',
      );
      expect(
        Monitoring.normalizePath('/api/reminders/42'),
        '/api/reminders/:id',
      );
      expect(
        Monitoring.normalizePath(
          '/api/support/3f2504e0-4f89-11d3-9a0c-0305e82c3301/messages',
        ),
        '/api/support/:id/messages',
      );
    });

    test('plain words are left alone', () {
      expect(Monitoring.normalizePath('/api/users/me'), '/api/users/me');
      expect(
        Monitoring.normalizePath('/api/quizzes/bundle'),
        '/api/quizzes/bundle',
      );
    });
  });

  group('event scrubbing and triage', () {
    test('an uncaught error is tagged P0 app_crash', () {
      final scrubbed = Monitoring.scrubEvent(SentryEvent(), Hint())!;
      expect(scrubbed.tags!['priority'], 'P0');
      expect(scrubbed.tags!['category'], 'app_crash');
    });

    test('our own triage tags are not overwritten', () {
      final event = SentryEvent(
        tags: {'priority': 'P0', 'category': 'api_down'},
      );
      final scrubbed = Monitoring.scrubEvent(event, Hint())!;
      expect(scrubbed.tags!['category'], 'api_down');
    });

    test('keeps only the account id and email — no name, username or IP', () {
      final event = SentryEvent(
        user: SentryUser(
          id: 'abc',
          email: 'parent@example.com',
          username: 'Aditi',
          ipAddress: '1.2.3.4',
        ),
      );
      final scrubbed = Monitoring.scrubEvent(event, Hint())!;
      expect(scrubbed.user!.id, 'abc');
      expect(scrubbed.user!.email, 'parent@example.com');
      expect(scrubbed.user!.username, isNull);
      expect(scrubbed.user!.ipAddress, isNull);
    });

    test('an event with no user stays anonymous', () {
      expect(Monitoring.scrubEvent(SentryEvent(), Hint())!.user, isNull);
    });
  });

  group('configuration', () {
    test(
      'sends no screenshots, hierarchies, default PII or tap breadcrumbs',
      () {
        final options = SentryFlutterOptions();
        Monitoring.configure(options);
        expect(options.sendDefaultPii, isFalse);
        expect(options.attachScreenshot, isFalse);
        expect(options.attachViewHierarchy, isFalse);
        expect(options.enableUserInteractionBreadcrumbs, isFalse);
        expect(options.beforeSend, isNotNull);
      },
    );

    test('points at a real project DSN even without any .env', () {
      expect(Monitoring.dsn, startsWith('https://'));
      expect(Monitoring.dsn, contains('.ingest.'));
    });
  });

  group('messages read "[where] what happened: exact error"', () {
    test('a server error names the screen, endpoint and the server message', () {
      expect(
        Monitoring.describeApiCall(
          screen: 'QuizTakeScreen',
          method: 'POST',
          path: '/api/progress',
          statusCode: 500,
          serverMessage: 'Cannot read properties of undefined',
        ),
        '[QuizTakeScreen] POST /api/progress → 500: Cannot read properties of undefined',
      );
    });

    test('a refusal carries the message the person saw', () {
      expect(
        Monitoring.describeApiCall(
          screen: 'GetStartedScreen',
          method: 'POST',
          path: '/api/auth/sign-in/email',
          statusCode: 401,
          serverMessage: 'Invalid email or password',
        ),
        '[GetStartedScreen] POST /api/auth/sign-in/email → 401: Invalid email or password',
      );
    });

    test(
      'ids are collapsed, a long message keeps its first line, no message is fine',
      () {
        expect(
          Monitoring.describeApiCall(
            screen: 'HomeShell',
            method: 'GET',
            path: '/api/quizzes/cmuj9cic6000m04l5bqb8l61r',
            statusCode: 503,
            serverMessage: 'Unavailable\nstack trace line',
          ),
          '[HomeShell] GET /api/quizzes/:id → 503: Unavailable',
        );
        expect(
          Monitoring.describeApiCall(
            screen: 'HomeShell',
            method: 'GET',
            path: '/api/users/me',
            statusCode: 500,
          ),
          '[HomeShell] GET /api/users/me → 500',
        );
      },
    );

    test('the service is the first path segment, as on the API', () {
      expect(
        Monitoring.serviceFromPath('/api/quizzes/abc12345678901234567'),
        'quizzes',
      );
      expect(Monitoring.serviceFromPath('/api/auth/sign-in/email'), 'auth');
      expect(
        Monitoring.serviceFromPath('/api/admin/participants/42'),
        'admin/participants',
      );
    });

    test('an uncaught error is titled with the screen it happened on', () {
      Monitoring.setScreen('QuizTakeScreen');
      final event = SentryEvent(
        exceptions: [
          SentryException(type: 'StateError', value: 'Bad state: no element'),
        ],
      );
      final scrubbed = Monitoring.scrubEvent(event, Hint())!;
      expect(
        scrubbed.exceptions!.first.value,
        '[QuizTakeScreen] Bad state: no element',
      );
      expect(scrubbed.tags!['screen'], 'QuizTakeScreen');
    });
  });

  group('screen tracking', () {
    testWidgets(
      'names the screen from the widget a route shows, and follows back',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            navigatorObservers: [ScreenTracker()],
            home: const _Home(),
          ),
        );
        await tester.pump();

        await tester.tap(find.text('go'));
        await tester.pumpAndSettle();
        expect(Monitoring.screen, '_Quiz');

        await tester.tap(find.text('back'));
        await tester.pumpAndSettle();
        expect(Monitoring.screen, '_Home');
      },
    );
  });
}

class _Home extends StatelessWidget {
  const _Home();
  @override
  Widget build(BuildContext context) => Scaffold(
    body: TextButton(
      onPressed: () => Navigator.of(
        context,
      ).push(MaterialPageRoute<void>(builder: (_) => const _Quiz())),
      child: const Text('go'),
    ),
  );
}

class _Quiz extends StatelessWidget {
  const _Quiz();
  @override
  Widget build(BuildContext context) => Scaffold(
    body: TextButton(
      onPressed: () => Navigator.of(context).pop(),
      child: const Text('back'),
    ),
  );
}
