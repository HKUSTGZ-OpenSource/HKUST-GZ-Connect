package org.hkustgz.connect;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.accessibility.AccessibilityManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.Button;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity implements CampusConnection.Listener {
    private static final int VPN = 10, EXPORT = 11, NOTIFICATIONS = 12;
    private ScrollView page;
    private TextView phase;
    private TextView detail;
    private Button action;
    private GuideDocument guide;
    private AlertDialog dialog;
    private boolean awaitingConsent;
    private boolean exporting;
    private final ExecutorService exports = Executors.newSingleThreadExecutor();

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) awaitingConsent = saved.getBoolean("awaitingConsent");
        setContentView(R.layout.activity_main);
        page = findViewById(R.id.page);
        phase = findViewById(R.id.phase);
        detail = findViewById(R.id.detail);
        action = findViewById(R.id.connection);
        fitWindow();
        findViewById(R.id.help).setOnClickListener(v -> showGuide());
        action.setOnClickListener(v -> {
            if (CampusConnection.snapshot().phase == CampusConnection.Phase.IDLE) askConsent();
            else CampusConnection.disconnect(this);
        });
        new ServiceCatalog(this, this::askConsent);
    }

    private void fitWindow() {
        int width = getResources().getConfiguration().screenWidthDp;
        float density = getResources().getDisplayMetrics().density;
        int pad = Math.max(0, Math.round((width - 640) * density / 2));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            page.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left + pad, safe.top, safe.right + pad, safe.bottom);
                return insets;
            });
        } else {
            page.setPadding(pad, 0, pad, 0);
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("awaitingConsent", awaitingConsent);
        super.onSaveInstanceState(state);
    }

    @Override protected void onStart() {
        super.onStart();
        CampusConnection.observe(this);
    }

    @Override protected void onStop() {
        CampusConnection.remove(this);
        if (dialog != null) {
            dialog.dismiss();
            dialog = null;
        }
        super.onStop();
    }

    @Override protected void onDestroy() {
        exports.shutdownNow();
        super.onDestroy();
    }

    @Override public void onChanged(CampusConnection.Snapshot snapshot) {
        int title, explanation, command;
        switch (snapshot.phase) {
            case IDLE:
                title = R.string.idle;
                explanation = failureMessage(snapshot.failure);
                command = R.string.connect;
                break;
            case CONNECTED:
                title = R.string.connected;
                explanation = R.string.active_detail;
                command = R.string.disconnect;
                break;
            case STOPPING:
                title = R.string.stopping;
                explanation = R.string.stop_detail;
                command = R.string.stopping;
                break;
            default:
                title = snapshot.phase == CampusConnection.Phase.STARTING ? R.string.starting
                        : snapshot.phase == CampusConnection.Phase.AUTHENTICATING
                        ? R.string.authenticating : R.string.preparing;
                explanation = R.string.wait_detail;
                command = R.string.cancel;
        }
        updateTitle(title, snapshot.phase == CampusConnection.Phase.CONNECTED);
        String message = getString(explanation);
        if (snapshot.cleanupUnconfirmed && snapshot.phase == CampusConnection.Phase.IDLE) {
            message = (snapshot.failure == CampusConnection.Failure.NONE ? "" : message + "\n")
                    + getString(R.string.cleanup_warning);
        }
        if (!message.contentEquals(detail.getText())) detail.setText(message);
        if (!getString(command).contentEquals(action.getText())) action.setText(command);
        action.setEnabled(!awaitingConsent && snapshot.phase != CampusConnection.Phase.STOPPING);
    }

    private void updateTitle(int title, boolean connected) {
        findViewById(R.id.network).setActivated(connected);
        String next = getString(title);
        if (next.contentEquals(phase.getText())) return;
        boolean changed = phase.length() != 0;
        phase.animate().cancel();
        phase.setTranslationY(0);
        phase.setAlpha(1);
        phase.setText(next);
        if (!changed || !phase.isShown() || !ValueAnimator.areAnimatorsEnabled()
                || getSystemService(AccessibilityManager.class).isTouchExplorationEnabled()) return;
        phase.setAlpha(0.84f);
        phase.setTranslationY(3f * getResources().getDisplayMetrics().density);
        phase.animate().alpha(1f).translationY(0f).setDuration(140)
                .setInterpolator(new DecelerateInterpolator()).start();
    }

    private int failureMessage(CampusConnection.Failure failure) {
        switch (failure) {
            case NONE: return R.string.idle_detail;
            case INVALID_INPUT: return R.string.invalid_input;
            case PERMISSION: return R.string.consent_denied;
            case NETWORK: return R.string.network_error;
            case PRIVATE_DNS: return R.string.private_dns_error;
            case ROUTE_CONFLICT: return R.string.route_error;
            case AUTH_REJECTED: return R.string.rejected;
            case AUTH_UNKNOWN: return R.string.unknown;
            case AUTH_UNSUPPORTED: return R.string.unsupported;
            case GATEWAY: return R.string.gateway_error;
            case TUNNEL: return R.string.tunnel_error;
            default: return R.string.engine_error;
        }
    }

    private void askConsent() {
        page.fullScroll(View.FOCUS_UP);
        if (awaitingConsent || CampusConnection.snapshot().phase != CampusConnection.Phase.IDLE
                || (dialog != null && dialog.isShowing())) return;
        dialog = new AlertDialog.Builder(this).setTitle(R.string.consent_title)
                .setMessage(R.string.consent_body).setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.continue_action, (d, which) -> prepareVpn()).show();
    }

    private void prepareVpn() {
        try {
            Intent consent = VpnService.prepare(this);
            if (consent == null) {
                showLogin();
                return;
            }
            awaitingConsent = true;
            action.setEnabled(false);
            startActivityForResult(consent, VPN);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            declined();
        }
    }

    private void showLogin() {
        if (!isFinishing() && !isDestroyed()
                && CampusConnection.snapshot().phase == CampusConnection.Phase.IDLE) {
            dialog = CampusLogin.show(this);
        }
    }

    private void declined() {
        awaitingConsent = false;
        onChanged(CampusConnection.snapshot());
        detail.setText(R.string.consent_denied);
        toast(R.string.consent_denied);
    }

    private GuideDocument document() throws IOException {
        if (guide == null) guide = GuideDocument.read(this);
        return guide;
    }

    private void showGuide() {
        Runnable notify = null;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            notify = () -> requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
        }
        try {
            dialog = GuidePanel.show(this, document(), this::chooseFile, notify);
        } catch (IOException unavailable) {
            toast(R.string.guide_unavailable);
        }
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        super.onRequestPermissionsResult(request, names, grants);
        if (request == NOTIFICATIONS && (grants.length == 0 || grants[0] != PackageManager.PERMISSION_GRANTED))
            toast(R.string.notification_denied);
    }

    private void chooseFile() {
        if (exporting) return;
        try {
            startActivityForResult(GuideDocument.destination(), EXPORT);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            toast(R.string.export_failed);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == VPN && awaitingConsent) {
            awaitingConsent = false;
            onChanged(CampusConnection.snapshot());
            if (result == RESULT_OK) showLogin();
            else declined();
        } else if (request == EXPORT && result == RESULT_OK && !exporting) {
            Uri location = data == null ? null : data.getData();
            if (location == null || !"content".equals(location.getScheme())) toast(R.string.export_failed);
            else exportGuide(location);
        }
    }

    private void exportGuide(Uri location) {
        GuideDocument source;
        try {
            // Android may recreate the activity while its document picker is open.
            source = document();
        } catch (IOException unavailable) {
            toast(R.string.guide_unavailable);
            return;
        }
        exporting = true;
        exports.execute(() -> {
            boolean saved;
            try {
                source.save(getContentResolver(), location);
                saved = true;
            } catch (IOException | RuntimeException unavailable) {
                saved = false;
            }
            int result = saved ? R.string.exported : R.string.export_failed;
            runOnUiThread(() -> {
                exporting = false;
                if (!isDestroyed() && !isFinishing()) toast(result);
            });
        });
    }

    private void toast(int message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
}
