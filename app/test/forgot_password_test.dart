import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:t1dpe/screens/auth/household_login_screen.dart';

/// The password screen's "Forgot password?" pop-up: tells the family to ask
/// their admin for a temporary password, and to write readings down meanwhile.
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

    expect(find.text('Forgot password?'), findsWidgets);
    await tester.tap(find.text('Forgot password?').first);
    await tester.pump(const Duration(milliseconds: 600));

    expect(find.textContaining('Contact your admin'), findsWidgets);
    expect(find.textContaining('glucose values'), findsWidgets);
    expect(find.text('Ask admin for a temporary password'), findsOneWidget);
  });
}
