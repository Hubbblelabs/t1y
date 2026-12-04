import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:t1dpe/screens/auth/change_password_screen.dart';
import 'package:t1dpe/screens/auth/household_login_screen.dart';

void main() {
  testWidgets('Forgot password? opens the pop-up with the admin message', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: HouseholdLoginScreen(identifier: 'parent@example.com'),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('Forgot password?').first);
    await tester.pump(const Duration(milliseconds: 600));

    expect(find.textContaining('Contact your admin'), findsWidgets);
    expect(find.textContaining('note down your readings'), findsWidgets);
    expect(find.text('Request password'), findsOneWidget);
    expect(find.text('Close'), findsOneWidget);
  });

  testWidgets('Change password from Settings asks for the current password', (
    tester,
  ) async {
    await tester.pumpWidget(const MaterialApp(home: ChangePasswordScreen()));
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Change password'), findsWidgets);
    expect(find.text('Current password'), findsWidgets);
    expect(find.text('New password'), findsWidgets);
  });

  testWidgets(
    'the forced change after a temporary password does not ask for it again',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: ChangePasswordScreen(currentPassword: 'TempPass123'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Current password'), findsNothing);
      expect(find.text('New password'), findsWidgets);
    },
  );

  testWidgets(
    'reopening the app on a temporary password forces the change and cannot be dismissed',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(home: ChangePasswordScreen(mandatory: true)),
      );
      await tester.pump(const Duration(milliseconds: 300));

      // No saved password to reuse, so it asks for the current one...
      expect(find.text('Current password'), findsWidgets);
      expect(find.textContaining('temporary password'), findsWidgets);
      // ...and there is no back arrow to leave by.
      expect(find.byIcon(Icons.arrow_back), findsNothing);
    },
  );
}
