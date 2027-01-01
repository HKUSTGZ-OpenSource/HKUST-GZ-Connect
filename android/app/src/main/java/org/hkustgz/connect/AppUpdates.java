package org.hkustgz.connect;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;

/** Check-and-notify only. Download and installation remain explicit user actions. */
final class AppUpdates implements AutoCloseable {
    interface Checker { UpdateClient.Release check() throws IOException; }
    private static final long DAY = 24 * 60 * 60 * 1000L, HOUR = 60 * 60 * 1000L;
    private final Activity owner;
    private final BooleanSupplier canPrompt;
    private final SharedPreferences preferences;
    private final String current;
    private final Checker checker;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Runnable automatic = this::automaticCheck;
    private final Runnable deferredReminder = this::maybeRemind;
    private AlertDialog settings, reminder;
    private View panel;
    private UpdateClient.Release latest;
    private boolean started, closed, checking, failed, pendingReminder;

    AppUpdates(Activity owner, BooleanSupplier canPrompt) {
        this(owner, canPrompt, UpdateClient::check);
    }

    AppUpdates(Activity owner, BooleanSupplier canPrompt, Checker checker) {
        this.owner = owner;
        this.canPrompt = canPrompt;
        this.checker = checker;
        preferences = owner.getSharedPreferences("app_updates", Activity.MODE_PRIVATE);
        String installed;
        try {
            installed = owner.getPackageManager().getPackageInfo(owner.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException unavailable) {
            installed = "";
        }
        current = installed;
        latest = UpdateClient.restore(preferences.getString("verified_release", ""));
        pendingReminder = latest != null;
    }

    void onStart() {
        if (closed) return;
        started = true;
        main.removeCallbacks(automatic);
        main.postDelayed(automatic, 1500);
    }

    void onStop() {
        started = false;
        main.removeCallbacks(automatic);
        main.removeCallbacks(deferredReminder);
        if (settings != null) settings.dismiss();
        if (reminder != null) reminder.dismiss();
    }

    @Override public void close() {
        onStop();
        closed = true;
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
    }

    private boolean enabled() {
        return preferences.getBoolean("reminders_enabled", true);
    }

    private void automaticCheck() {
        if (!started || closed || !enabled()) return;
        maybeRemind();
        long now = System.currentTimeMillis();
        if (ReleaseVersion.elapsed(now, preferences.getLong("last_check_ms", 0), DAY)
                && ReleaseVersion.elapsed(now, preferences.getLong("last_failure_ms", 0), HOUR))
            check(false);
    }

    void showSettings() {
        if (closed || owner.isFinishing() || owner.isDestroyed()) return;
        if (settings != null && settings.isShowing()) return;
        if (reminder != null) reminder.dismiss();
        panel = owner.getLayoutInflater().inflate(R.layout.updates, null, false);
        ((TextView) panel.findViewById(R.id.update_current))
                .setText(owner.getString(R.string.update_current, current));
        Switch toggle = panel.findViewById(R.id.update_reminders);
        toggle.setChecked(enabled());
        toggle.setOnCheckedChangeListener((button, checked) -> {
            preferences.edit().putBoolean("reminders_enabled", checked).apply();
            if (!checked) {
                pendingReminder = false;
                main.removeCallbacks(automatic);
                main.removeCallbacks(deferredReminder);
            } else {
                pendingReminder = latest != null;
                main.removeCallbacks(automatic);
                main.postDelayed(automatic, 1500);
            }
            render();
        });
        panel.findViewById(R.id.update_check).setOnClickListener(view -> check(true));
        panel.findViewById(R.id.update_open).setOnClickListener(view -> openRelease());
        panel.findViewById(R.id.update_skip).setOnClickListener(view -> {
            if (latest == null) return;
            preferences.edit().putString("skipped_version", latest.version.name).apply();
            pendingReminder = false;
            render();
        });
        AlertDialog shown = new AlertDialog.Builder(owner, R.style.GuideTheme)
                .setTitle(R.string.updates_title).setView(panel)
                .setPositiveButton(R.string.update_done, null).create();
        settings = shown;
        shown.setOnDismissListener(dialog -> {
            if (settings == shown) { settings = null; panel = null; }
        });
        shown.show();
        style(shown);
        render();
    }

    private void check(boolean manual) {
        if (checking || closed || ReleaseVersion.parse(current) == null) return;
        checking = true;
        failed = false;
        render();
        worker.execute(() -> {
            UpdateClient.Release result = null;
            try { result = checker.check(); }
            catch (IOException | SecurityException unavailable) { /* Background failures stay silent. */ }
            UpdateClient.Release completed = result;
            main.post(() -> {
                if (closed) return;
                checking = false;
                failed = completed == null;
                long now = System.currentTimeMillis();
                if (completed != null) {
                    latest = completed;
                    preferences.edit().putLong("last_check_ms", now)
                            .putString("verified_release", completed.snapshot)
                            .remove("last_failure_ms").apply();
                    pendingReminder = !manual;
                } else {
                    preferences.edit().putLong("last_failure_ms", now).apply();
                    pendingReminder = false;
                }
                if (started) {
                    render();
                    if (!manual) maybeRemind();
                }
            });
        });
    }

    private void render() {
        if (panel == null) return;
        boolean available = latest != null && latest.androidReady && latest.newerThan(current);
        String message;
        if (checking) message = owner.getString(R.string.update_checking);
        else if (failed) message = owner.getString(R.string.update_failed);
        else if (latest == null) message = owner.getString(R.string.update_hint);
        else if (!latest.newerThan(current)) message = owner.getString(R.string.update_current_ok);
        else if (!latest.androidReady) message = owner.getString(R.string.update_pending);
        else message = owner.getString(R.string.update_available, latest.version.name);
        ((TextView) panel.findViewById(R.id.update_status)).setText(message);
        panel.findViewById(R.id.update_check).setEnabled(!checking);
        panel.findViewById(R.id.update_open).setVisibility(available ? View.VISIBLE : View.GONE);
        View skip = panel.findViewById(R.id.update_skip);
        skip.setVisibility(available ? View.VISIBLE : View.GONE);
        boolean skipped = latest != null && latest.version.name
                .equals(preferences.getString("skipped_version", ""));
        skip.setEnabled(!skipped);
        ((TextView) skip).setText(skipped ? R.string.update_skipped : R.string.update_skip);
    }

    private void maybeRemind() {
        if (!pendingReminder || !started || closed || latest == null || !latest.androidReady
                || owner.isFinishing() || owner.isDestroyed()
                || !ReleaseVersion.shouldRemind(current, latest.version.name, enabled(),
                        preferences.getString("skipped_version", ""))) return;
        if (settings != null || reminder != null || !canPrompt.getAsBoolean()) {
            main.removeCallbacks(deferredReminder);
            main.postDelayed(deferredReminder, 1500);
            return;
        }
        long now = System.currentTimeMillis();
        if (latest.version.name.equals(preferences.getString("last_notified_version", ""))
                && !ReleaseVersion.elapsed(now, preferences.getLong("last_notified_ms", 0), DAY)) return;
        pendingReminder = false;
        final UpdateClient.Release offered = latest;
        preferences.edit().putString("last_notified_version", offered.version.name)
                .putLong("last_notified_ms", now).apply();
        AlertDialog shown = new AlertDialog.Builder(owner, R.style.GuideTheme)
                .setTitle(owner.getString(R.string.update_available, offered.version.name))
                .setMessage(R.string.update_reminder_body)
                .setPositiveButton(R.string.update_view, (dialog, which) -> openRelease(offered))
                .setNegativeButton(R.string.update_later, null)
                .setNeutralButton(R.string.update_skip, (dialog, which) -> preferences.edit()
                        .putString("skipped_version", offered.version.name).apply()).create();
        reminder = shown;
        shown.setOnDismissListener(dialog -> { if (reminder == shown) reminder = null; });
        shown.show();
        style(shown);
    }

    private void openRelease() {
        openRelease(latest);
    }

    private void openRelease(UpdateClient.Release offered) {
        if (offered == null || !offered.androidReady || !offered.newerThan(current)) return;
        try {
            owner.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(offered.url))
                    .addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            Toast.makeText(owner, R.string.update_browser_failed, Toast.LENGTH_LONG).show();
        }
    }

    private void style(AlertDialog dialog) {
        Window window = dialog.getWindow();
        if (window == null) return;
        float density = owner.getResources().getDisplayMetrics().density;
        GradientDrawable surface = new GradientDrawable();
        surface.setColor(owner.getColor(R.color.warm));
        surface.setCornerRadius(24 * density);
        window.setBackgroundDrawable(surface);
        window.setLayout(Math.round(Math.min(600,
                owner.getResources().getConfiguration().screenWidthDp - 28) * density),
                WindowManager.LayoutParams.WRAP_CONTENT);
    }
}
