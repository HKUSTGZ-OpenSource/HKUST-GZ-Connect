package org.hkustgz.connect;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Instrumentation;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.view.View;
import android.widget.Switch;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.lang.reflect.Field;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/** Android's actual JSON parser and production metadata validation, with offline public fixtures. */
final class UpdatesDeviceCheck {
    private static final String API = "https://api.github.com/repos/HKUSTGZ-OpenSource/HKUST-GZ-Connect";
    private static final String WEB = "https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect";

    private static void check(boolean valid) {
        if (!valid) throw new AssertionError("Android update metadata contract");
    }

    private static JSONObject repository() throws Exception {
        return new JSONObject().put("id", 1279507615L).put("name", "HKUST-GZ-Connect")
                .put("owner", new JSONObject().put("login", "HKUSTGZ-OpenSource"))
                .put("full_name", "HKUSTGZ-OpenSource/HKUST-GZ-Connect")
                .put("private", false).put("archived", false).put("disabled", false)
                .put("visibility", "public").put("url", API).put("html_url", WEB)
                .put("releases_url", API + "/releases{/id}");
    }

    private static JSONObject release() throws Exception {
        String name = "hkustgzconnect-2.2.2-android.apk";
        JSONObject asset = new JSONObject().put("name", name).put("size", 1234567)
                .put("state", "uploaded")
                .put("browser_download_url", WEB + "/releases/download/v2.2.2/" + name);
        return new JSONObject().put("id", 100).put("tag_name", "v2.2.2")
                .put("name", "2.2.0 · 2026 Final")
                .put("draft", false).put("prerelease", false)
                .put("url", API + "/releases/100").put("html_url", WEB + "/releases/tag/v2.2.2")
                .put("assets", new JSONArray().put(asset));
    }

    private static void rejected(JSONObject repo, JSONObject release) throws Exception {
        try {
            UpdateClient.release(repo, release);
            throw new AssertionError("Untrusted release was accepted");
        } catch (IOException expected) { }
    }

    static void run() throws Exception {
        UpdateClient.Release valid = UpdateClient.release(repository(), release());
        check(valid.version.name.equals("2.2.2") && valid.androidReady);
        check(valid.newerThan("2.2.1") && !valid.newerThan("2.2.2") && !valid.newerThan("2.2.10"));
        check(valid.url.equals(WEB + "/releases/tag/v2.2.2"));
        UpdateClient.Release restored = UpdateClient.restore(valid.snapshot);
        check(restored != null && restored.androidReady && restored.version.name.equals("2.2.2"));
        check(UpdateClient.restore("not-json") == null);
        // Android's serializer escapes '/' as '\/'; mutate the parsed field, not its encoding.
        JSONObject tampered = new JSONObject(valid.snapshot);
        tampered.getJSONObject("release").put("html_url", "https://example.invalid/update");
        check(!valid.snapshot.equals(tampered.toString()));
        check(UpdateClient.restore(tampered.toString()) == null);
        rejected(repository().put("id", 123), release());
        rejected(repository().put("private", true), release());
        rejected(repository().put("url", "https://example.invalid/repo"), release());
        rejected(repository(), release().put("draft", true));
        rejected(repository(), release().put("draft", "false"));
        rejected(repository(), release().put("prerelease", true));
        rejected(repository(), release().put("html_url", "https://example.invalid/update"));
        rejected(repository(), release().put("url", API + "/releases/101"));
        rejected(repository(), release().put("tag_name", "v2.2.2-preview"));
        check(!UpdateClient.release(repository(), release().put("assets", new JSONArray())).androidReady);
        JSONObject missing = release();
        missing.getJSONArray("assets").getJSONObject(0).put("state", "new");
        check(!UpdateClient.release(repository(), missing).androidReady);
        JSONObject external = release();
        external.getJSONArray("assets").getJSONObject(0)
                .put("browser_download_url", "https://example.invalid/update.apk");
        check(!UpdateClient.release(repository(), external).androidReady);
        JSONObject empty = release();
        empty.getJSONArray("assets").getJSONObject(0).put("size", 0);
        check(!UpdateClient.release(repository(), empty).androidReady);
    }

    static void interfaceCheck(Instrumentation runner, MainActivity activity) throws Exception {
        SharedPreferences preferences = activity.getSharedPreferences("app_updates", Activity.MODE_PRIVATE);
        UpdateClient.Release offered = UpdateClient.release(repository(),
                new JSONObject(release().toString().replace("2.2.2", "9.0.0")));
        AtomicInteger calls = new AtomicInteger();
        AtomicBoolean idle = new AtomicBoolean(false);
        AppUpdates[] ui = new AppUpdates[1];
        try {
            runner.runOnMainSync(() -> {
                preferences.edit().clear().putBoolean("reminders_enabled", false).commit();
                ui[0] = new AppUpdates(activity, idle::get, () -> { calls.incrementAndGet(); return offered; });
                ui[0].onStart();
                ui[0].showSettings();
                AlertDialog dialog = dialog(ui[0], "settings");
                check(!((Switch) dialog.findViewById(R.id.update_reminders)).isChecked());
                dialog.findViewById(R.id.update_check).performClick();
            });
            await(runner, () -> {
                AlertDialog dialog = dialog(ui[0], "settings");
                return dialog != null && ((TextView) dialog.findViewById(R.id.update_status))
                        .getText().toString().contains("9.0.0");
            });
            runner.runOnMainSync(() -> {
                AlertDialog dialog = dialog(ui[0], "settings");
                check(calls.get() == 1 && dialog.findViewById(R.id.update_open).getVisibility() == View.VISIBLE);
                dialog.findViewById(R.id.update_skip).performClick();
                check("9.0.0".equals(preferences.getString("skipped_version", "")));
                // A skipped version and disabled reminders still permit a manual retry.
                dialog.findViewById(R.id.update_check).performClick();
            });
            await(runner, () -> calls.get() == 2 && dialog(ui[0], "settings")
                    .findViewById(R.id.update_check).isEnabled());
            runner.runOnMainSync(() -> {
                ui[0].close();
                preferences.edit().putBoolean("reminders_enabled", true).remove("skipped_version").commit();
                // Recreate the owner from persisted validated metadata; no fetch is due.
                ui[0] = new AppUpdates(activity, idle::get, () -> { calls.incrementAndGet(); return offered; });
                ui[0].onStart();
            });
            SystemClock.sleep(1700);
            runner.runOnMainSync(() -> { check(dialog(ui[0], "reminder") == null); idle.set(true); });
            await(runner, () -> dialog(ui[0], "reminder") != null);
            runner.runOnMainSync(() -> {
                check(calls.get() == 2);
                dialog(ui[0], "reminder").getButton(AlertDialog.BUTTON_NEUTRAL).performClick();
            });
            // Standard AlertDialog buttons post their listener to the main handler.
            runner.waitForIdleSync();
            runner.runOnMainSync(() -> {
                check("9.0.0".equals(preferences.getString("skipped_version", "")));
            });
        } finally {
            runner.runOnMainSync(() -> {
                if (ui[0] != null) ui[0].close();
                preferences.edit().clear().putBoolean("reminders_enabled", false).commit();
            });
        }
    }

    private static AlertDialog dialog(AppUpdates owner, String name) {
        try {
            Field field = AppUpdates.class.getDeclaredField(name);
            field.setAccessible(true);
            return (AlertDialog) field.get(owner);
        } catch (ReflectiveOperationException failure) {
            throw new AssertionError(failure);
        }
    }

    private static void await(Instrumentation runner, java.util.function.BooleanSupplier condition) {
        long until = SystemClock.uptimeMillis() + 5000;
        AtomicBoolean complete = new AtomicBoolean();
        while (SystemClock.uptimeMillis() < until) {
            runner.runOnMainSync(() -> complete.set(condition.getAsBoolean()));
            if (complete.get()) return;
            SystemClock.sleep(20);
        }
        throw new AssertionError("Android update interface timeout");
    }
}
