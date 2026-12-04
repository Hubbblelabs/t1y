import 'package:flutter/material.dart';

import '../../l10n/strings.dart';

import '../../services/api_client.dart';
import '../../services/auth_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/auth_background.dart';
import '../../widgets/error_banner.dart';
import '../../widgets/labeled_field.dart';
import '../../widgets/offline_auth_dialog.dart';
import '../../widgets/wave_header.dart';
import '../home/home_shell.dart';

/// Change-password screen, in two modes:
///
///  * **Forced** (pass [currentPassword]): the first-login step for an account
///    on a temporary (dummy) password — set by an admin activating a
///    participant, bulk-importing, or resetting a forgotten password (see
///    `mustChangePassword` on the backend `User` model). Not dismissible: no
///    back button, and success is the only way out, straight into [HomeShell].
///  * **Voluntary** (omit [currentPassword]): reached from Settings. Asks for
///    the current password, can be backed out of, and pops when done.
class ChangePasswordScreen extends StatefulWidget {
  final String? currentPassword;

  /// The server says this family still has a temporary password, but we are not
  /// at sign-in (the app was reopened), so the current password is asked for
  /// and the screen cannot be dismissed.
  final bool mandatory;

  const ChangePasswordScreen({
    super.key,
    this.currentPassword,
    this.mandatory = false,
  });

  bool get voluntary => currentPassword == null;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _currentController = TextEditingController();
  final _newController = TextEditingController();
  final _confirmController = TextEditingController();
  String? _error;
  bool _submitting = false;

  static const _minLength = 8;
  static const _maxLength = 128;

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final currentPassword = widget.currentPassword ?? _currentController.text;
    final newPassword = _newController.text;
    final confirm = _confirmController.text;

    if (currentPassword.isEmpty) {
      setState(() => _error = S.bothText(() => S.currentPasswordLabel));
      return;
    }

    if (newPassword.length < _minLength ||
        !RegExp(r'[A-Za-z]').hasMatch(newPassword) ||
        !RegExp(r'[0-9]').hasMatch(newPassword)) {
      setState(() => _error = S.passwordRule);
      return;
    }
    if (newPassword.length > _maxLength) {
      setState(() => _error = S.bothText(() => S.passwordTooLong(_maxLength)));
      return;
    }
    if (newPassword != confirm) {
      setState(() => _error = S.bothText(() => S.passwordsDontMatch));
      return;
    }
    if (newPassword == currentPassword) {
      setState(() => _error = S.bothText(() => S.passwordSameAsOld));
      return;
    }

    if (!await ensureOnlineForAuth(context)) return;
    if (!mounted) return;

    setState(() {
      _error = null;
      _submitting = true;
    });

    try {
      await AuthService.instance.changePassword(
        currentPassword: currentPassword,
        newPassword: newPassword,
      );
      if (!mounted) return;
      if (widget.voluntary) {
        Navigator.of(context).pop(true);
        return;
      }
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const HomeShell()),
        (_) => false,
      );
    } on ApiException catch (e) {
      setState(() => _error = e.bothMessage);
    } catch (_) {
      setState(() => _error = S.bothText(() => S.couldNotReach));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  void dispose() {
    _currentController.dispose();
    _newController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      // Mandatory — no way back to a screen that thinks sign-in already
      // finished while the account still carries a shared/dummy password.
      canPop: widget.voluntary && !widget.mandatory,
      child: Scaffold(
        body: AuthBackground(
          child: SafeArea(
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  WaveHeader(
                    title: widget.voluntary
                        ? S.both(() => S.changePassword).en
                        : S.both(() => S.welcomeToApp).en,
                    titleTa: widget.voluntary
                        ? S.both(() => S.changePassword).ta
                        : S.both(() => S.welcomeToApp).ta,
                    subtitle: (widget.voluntary && !widget.mandatory)
                        ? S.both(() => S.changePasswordSubtitle).en
                        : S.both(() => S.setOwnPassword).en,
                    subtitleTa: (widget.voluntary && !widget.mandatory)
                        ? S.both(() => S.changePasswordSubtitle).ta
                        : S.both(() => S.setOwnPassword).ta,
                    showBack: widget.voluntary && !widget.mandatory,
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(24, 32, 24, 32),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (!widget.voluntary || widget.mandatory)
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppTheme.primary.withValues(alpha: 0.08),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(
                                  Icons.info_outline,
                                  size: 18,
                                  color: AppTheme.primary,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    "You signed in with a temporary password given by your care "
                                    "coordinator. For your account's safety, set a new password "
                                    "only you know before continuing.",
                                    style: TextStyle(
                                      fontSize: 13,
                                      height: 1.4,
                                      color: AppTheme.deep.withValues(
                                        alpha: 0.85,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        if (!widget.voluntary || widget.mandatory)
                          const SizedBox(height: 20),
                        if (_error != null) ...[
                          ErrorBanner(message: _error!),
                          const SizedBox(height: 16),
                        ],
                        if (widget.voluntary) ...[
                          LabeledField(
                            icon: Icons.lock_outline,
                            label: S.both(() => S.currentPasswordLabel).en,
                            labelTa: S.both(() => S.currentPasswordLabel).ta,
                            hint: S.bothText(() => S.currentPasswordLabel),
                            controller: _currentController,
                            obscureText: true,
                            autofocus: true,
                          ),
                          const SizedBox(height: 20),
                        ],
                        LabeledField(
                          icon: Icons.lock_outline,
                          label: S.both(() => S.newPassword).en,
                          labelTa: S.both(() => S.newPassword).ta,
                          hint: S
                              .bothText(() => S.setNewPasswordHint)
                              .replaceAll('\n', ' / '),
                          controller: _newController,
                          obscureText: true,
                          autofocus: !widget.voluntary,
                        ),
                        const SizedBox(height: 20),
                        LabeledField(
                          icon: Icons.lock_outline,
                          label: S.both(() => S.confirmNewPassword).en,
                          labelTa: S.both(() => S.confirmNewPassword).ta,
                          hint: S
                              .bothText(() => S.retypeNewPassword)
                              .replaceAll('\n', ' / '),
                          controller: _confirmController,
                          obscureText: true,
                          onSubmitted: (_) => _submit(),
                        ),
                        const SizedBox(height: 32),
                        FilledButton(
                          onPressed: _submitting ? null : _submit,
                          child: _submitting
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.5,
                                    color: Colors.white,
                                  ),
                                )
                              : Text(
                                  S
                                      .bothText(
                                        () => widget.voluntary
                                            ? S.changePassword
                                            : S.changePasswordContinue,
                                      )
                                      .replaceAll('\n', ' / '),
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
      ),
    );
  }
}
