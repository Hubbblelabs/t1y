import 'package:flutter/material.dart';

import '../../l10n/strings.dart';
import '../../services/api_client.dart';
import '../../services/household_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/auth_background.dart';
import '../../widgets/error_banner.dart';
import '../../widgets/bilingual.dart';
import '../../widgets/labeled_field.dart';
import '../../widgets/offline_auth_dialog.dart';
import '../../widgets/wave_header.dart';
import 'child_select_screen.dart';
import 'login_loading_screen.dart';

/// Password step of the household sign-in.
///
/// Submitting proves the password and asks which children the identifier
/// covers. One child (or a child ID, which always names exactly one) signs
/// straight in; more than one goes to the picker.
///
/// The password is passed onward to the picker rather than exchanged for a
/// ticket, because selecting a child is a fresh, independently-authenticated
/// sign-in — see api/app/api/household/select/route.ts.
class HouseholdLoginScreen extends StatefulWidget {
  final String identifier;

  const HouseholdLoginScreen({super.key, required this.identifier});

  @override
  State<HouseholdLoginScreen> createState() => _HouseholdLoginScreenState();
}

class _HouseholdLoginScreenState extends State<HouseholdLoginScreen> {
  final _passwordController = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _continue() async {
    FocusScope.of(context).unfocus();
    final password = _passwordController.text;
    if (password.isEmpty) return;

    if (!await ensureOnlineForAuth(context)) return;
    if (!mounted) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final lookup = await HouseholdService.instance.lookup(
        identifier: widget.identifier,
        password: password,
      );
      if (!mounted) return;

      if (lookup.children.length == 1) {
        // Nothing to choose between — go straight in. LoginLoadingScreen
        // handles the must-change-password branch and the pending-profile
        // flush, so single-child sign-in keeps using it rather than
        // duplicating that logic here.
        setState(() => _busy = false);
        final error = await Navigator.of(context).push<String>(
          MaterialPageRoute(
            builder: (_) => LoginLoadingScreen(
              identifier: widget.identifier,
              childId: lookup.children.first.childId,
              password: password,
            ),
          ),
        );
        if (!mounted) return;
        if (error != null) setState(() => _error = error);
        return;
      }

      setState(() => _busy = false);
      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => ChildSelectScreen(
            identifier: widget.identifier,
            password: password,
            lookup: lookup,
          ),
        ),
      );
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.bothMessage;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = S.bothText(() => S.couldNotLoad);
      });
    }
  }

  /// "Forgot password?" — there is no email reset, so the family asks their
  /// coordinator, who issues a temporary password from the admin dashboard.
  /// Sending the request files it in the coordinators' support inbox
  /// (`POST /api/password-help`); the answer is the same whether or not the
  /// identifier matches an account.
  Future<void> _forgotPassword() async {
    var busy = false;
    var sent = false;
    String? error;

    await showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          insetPadding: const EdgeInsets.symmetric(horizontal: 24),
          titlePadding: const EdgeInsets.fromLTRB(24, 22, 24, 8),
          contentPadding: const EdgeInsets.fromLTRB(24, 0, 24, 8),
          actionsPadding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
          title: Bilingual.s(
            () => S.forgotPassword,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w700,
              color: AppTheme.ink,
            ),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Bilingual.s(
                  () => sent ? S.passwordRequestSent : S.forgotPasswordBody,
                  style: const TextStyle(
                    fontSize: 14,
                    height: 1.4,
                    color: AppTheme.inkSoft,
                  ),
                ),
                if (error != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    error!,
                    style: const TextStyle(fontSize: 13, color: Colors.red),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(S.close),
            ),
            if (!sent)
              FilledButton(
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 42),
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                ),
                onPressed: busy
                    ? null
                    : () async {
                        if (!await ensureOnlineForAuth(dialogContext)) return;
                        setDialogState(() {
                          busy = true;
                          error = null;
                        });
                        try {
                          await ApiClient.instance.post(
                            '/api/password-help',
                            body: {'identifier': widget.identifier},
                          );
                          setDialogState(() {
                            busy = false;
                            sent = true;
                          });
                        } on ApiException catch (e) {
                          setDialogState(() {
                            busy = false;
                            error = e.bothMessage;
                          });
                        } catch (_) {
                          setDialogState(() {
                            busy = false;
                            error = S.bothText(() => S.couldNotReach);
                          });
                        }
                      },
                child: busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : Text(
                        S.bothText(() => S.requestPassword),
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuthBackground(
        child: SafeArea(
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                WaveHeader(
                  title: S.both(() => S.welcomeBack).en,
                  titleTa: S.both(() => S.welcomeBack).ta,
                  showBack: true,
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 32, 24, 32),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_error != null) ...[
                        ErrorBanner(message: _error!),
                        const SizedBox(height: 16),
                      ],
                      Row(
                        children: [
                          Icon(
                            Icons.person_outline,
                            size: 16,
                            color: AppTheme.deep.withValues(alpha: 0.75),
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              widget.identifier,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w600,
                                color: AppTheme.deep.withValues(alpha: 0.75),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 20),
                      LabeledField(
                        icon: Icons.lock_outline,
                        label: S.both(() => S.password).en,
                        labelTa: S.both(() => S.password).ta,
                        hint: S.both(() => S.password).en,
                        controller: _passwordController,
                        obscureText: true,
                        autofillHints: const [AutofillHints.password],
                        autofocus: true,
                        onSubmitted: (_) => _continue(),
                      ),
                      Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: _busy ? null : _forgotPassword,
                          child: Bilingual.s(
                            () => S.forgotPassword,
                            alignment: CrossAxisAlignment.end,
                            textAlign: TextAlign.end,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: AppTheme.deep.withValues(alpha: 0.85),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 20),
                      FilledButton(
                        onPressed: _busy ? null : _continue,
                        child: _busy
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : Bilingual.s(
                                () => S.continueLabel,
                                alignment: CrossAxisAlignment.center,
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                  color: Colors.white,
                                ),
                              ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
